import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Actor, SystemActor } from '@/db/with-actor';
import { AGENT_READ_TOOLS } from '@/modules/hda/pref';
import { hostileStubResponse, setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { rateKey } from '@/modules/hdc/api';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { createSolutionFromTicket } from '@/modules/hdk/api/from-ticket';
import { saveSolutionDraft, solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { aiAuthoringEnabled } from '@/modules/hdk/api/ai-authoring';
import { qualityReport, requestQuality, resolveFinding } from '@/modules/hdk/api/quality';
import { qualityNodeHash } from '@/modules/hdk/api/quality-hash';
import { runQualityJob } from '@/modules/hdk/api/quality-jobs';
import type { GlossaryTerm } from '@/modules/hdk/glossary-match';
import { seedAgentToken } from './helpers/agent';
import { staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { member, type Member } from './helpers/kb-flow';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха K5, поток В, задача 9 (KB-10, SK1 шаг 3; критерий 18.14 "Замечания Теза привязаны к блокам"; решения 11-16 плана
// K5, решение 0242). Отчёт проверки качества и замечания: каждое показанное замечание привязано к блоку версии,
// замечание к чужому блоку отброшено и посчитано, блок изменён после проверки: "stale" и "Применить" недоступно.
// Принять или отклонить замечание может только человек (уровень 2 в пространстве статьи), решение пишется в журнал той
// же транзакцией. Клиент, посетитель и AI-сотрудник не видят ни одной строки.

const SYSTEM: SystemActor = { type: 'system', job: 'kb.quality' };
const PUBLIC = { type: 'public' } as const;
const p = (id: string, text: string) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text }] });
const step = (id: string, text: string) => ({ type: 'step' as const, attrs: { id }, content: [p(`${id}p`, text)] });
const DOC = {
  version: 1 as const,
  blocks: [
    p('qpar000001', 'Остаток не списывается при проведении документа'),
    step('qstp000001', 'Откройте раздел Склад'),
    step('qstp000002', 'Выберите документ в списке'),
    step('qstp000003', 'Проведите документ кнопкой Провести'),
    p('qpar000002', 'Проверьте остаток после проведения'),
  ],
};
const BODY_IDS = ['qpar000001', 'qstp000001p', 'qstp000002p', 'qstp000003p', 'qpar000002'];

let f: Fixture;
let jobs: MemoryJobQueue;
let stub: StubAiClient;
let author: Member;

const rows = (actor: Actor, query: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(query, params)).then((r) => r.rows);
const audit = (action: string) => pools.root.query(`select actor_id, object_id, diff from hdc_audit_log where action = $1 order by created_on`, [action]).then((r) => r.rows);
const reports = () => pools.root.query(`select * from hdk_quality_reports order by created_on`).then((r) => r.rows);
const findingRows = () => pools.root.query(`select * from hdk_quality_findings order by order_no`).then((r) => r.rows);

beforeEach(async () => {
  f = await seedTwoOrgs();
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  stub = new StubAiClient();
  setAiClientForTests(stub);
  await pools.root.query(`delete from hdc_settings where code like 'ai.%' or code in ('kb.allowed_domains', 'kb.ai_authoring_enabled', 'kb.current_product_version')`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('ai.enabled', 'true'::jsonb), ('kb.allowed_domains', '["smartup.uz"]'::jsonb), ('kb.ai_authoring_enabled', 'true'::jsonb)`);
  author = await member('agent_l1');
});
afterEach(() => {
  setJobQueueForTests(null);
  setAiClientForTests();
});

/** Черновик статьи автора в "Для клиентов" с пятью блоками. */
async function article(who: Member = author) {
  const created = await createDraftArticle(staffCtx(who), { locale: 'ru', title: 'Остаток не списывается', audience: 'clients', spaceCode: 'clients', type: 'instruction', summary: 'Ответ в одном предложении.', doc: DOC });
  return created;
}

async function current(number: number, who: Member = author) {
  const state = await solutionEditorState(staffCtx(who), { number });
  return state!;
}

/** Запрос проверки автором и выполнение задачи kb.quality, как фоновый процесс. */
async function check(number: number, opts: { glossary?: readonly GlossaryTerm[] } = {}) {
  const state = await current(number);
  const result = await requestQuality(staffCtx(author), { number, locale: 'ru', versionId: state.current.versionId, revision: state.current.revision });
  if (!('reportId' in result)) throw new Error(`проверка не запущена: ${result.status}`);
  const job = jobs.sent.findLast((sent) => sent.name === 'kb.quality');
  await runQualityJob(SYSTEM, job!.data, undefined, opts.glossary ? { glossary: async () => opts.glossary! } : undefined);
  return { reportId: result.reportId, versionId: state.current.versionId };
}

const view = async (number: number, versionId: string, who: Member = author) => (await qualityReport(staffCtx(who), { number, locale: 'ru', versionId }))!;

test('замечания привязаны к блокам версии, отчёт ссылается на вызов kb_quality, в журнале вызовов нет текста', async () => {
  const a = await article();
  expect(await aiAuthoringEnabled()).toBe(true);
  const { reportId, versionId } = await check(a.number);
  expect(jobs.sent.find((sent) => sent.name === 'kb.quality')?.data).toEqual({ versionId, reportId });
  // В модель ушли только блоки статьи: заголовок, "Коротко" и пять абзацев с идентификаторами.
  const [call] = stub.calls;
  expect([...call!.data.matchAll(/<block id="([^"]+)"/g)].map((m) => m[1])).toEqual(BODY_IDS);
  const report = await view(a.number, versionId);
  expect(report.state).toBe('ready');
  expect(report.droppedCount).toBe(0);
  expect(report.findings.map((finding) => finding.blockId)).toEqual(['qstp000001p', 'qstp000002p', 'qstp000003p']);
  for (const finding of report.findings) {
    expect(BODY_IDS).toContain(finding.blockId);
    expect(finding).toMatchObject({ source: 'model', status: 'open', canApply: true });
  }
  const [row] = await reports();
  expect(row).toMatchObject({ report_id: reportId, version_id: versionId, state: 'ready', dropped_count: 0, created_by: author.userId });
  const run = (await pools.root.query(`select * from hda_runs where run_id = $1`, [row.ai_run_id])).rows[0];
  expect(run).toMatchObject({ purpose: 'kb_quality', ref_id: a.articleId, outcome: 'ok' });
  expect(JSON.stringify(run)).not.toContain('Склад');
});

test('враждебная заглушка: 30 замечаний к чужим блокам дают пустой отчёт и dropped_count = 30', async () => {
  stub.respond = hostileStubResponse;
  const a = await article();
  const { versionId } = await check(a.number);
  const report = await view(a.number, versionId);
  expect(report).toMatchObject({ state: 'ready', droppedCount: 30, findings: [] });
  expect(await findingRows()).toEqual([]);
});

test('сломанная модель: повтор оставляет отчёт ждать, после последней попытки failed без замечаний', async () => {
  const a = await article();
  const state = await current(a.number);
  const started = await requestQuality(staffCtx(author), { number: a.number, locale: 'ru', versionId: state.current.versionId, revision: state.current.revision });
  expect(started).toHaveProperty('reportId');
  const data = jobs.sent.findLast((sent) => sent.name === 'kb.quality')!.data;
  stub.broken = 'not_json';
  await expect(runQualityJob(SYSTEM, data, { retryCount: 0, retryLimit: 2 })).rejects.toThrow();
  expect((await reports())[0].state).toBe('pending');
  await expect(runQualityJob(SYSTEM, data, { retryCount: 2, retryLimit: 2 })).rejects.toThrow();
  expect((await reports())[0]).toMatchObject({ state: 'failed', ai_run_id: null });
  expect(await findingRows()).toEqual([]);
  // Повтор после итога ничего не меняет и модель не вызывает.
  const calls = stub.calls.length;
  stub.broken = null;
  await runQualityJob(SYSTEM, data);
  expect(stub.calls.length).toBe(calls);
});

test('блок изменён после проверки: stale, "Применить" отвечает conflict, отклонить можно; удалённый блок скрыт', async () => {
  const a = await article();
  const { versionId } = await check(a.number);
  const before = await view(a.number, versionId);
  const third = before.findings.find((finding) => finding.blockId === 'qstp000003p')!;
  const state = await current(a.number);
  const edited = { ...DOC, blocks: [DOC.blocks[0]!, DOC.blocks[1]!, step('qstp000003', 'Нажмите кнопку Провести в документе'), DOC.blocks[4]!] };
  const saved = await saveSolutionDraft(staffCtx(author), { number: a.number, locale: 'ru', versionId, revision: state.current.revision, title: state.current.title, doc: edited });
  expect(saved.status).toBe('saved');
  const after = await view(a.number, versionId);
  // Блок qstp000002 удалён: его замечание скрыто.
  expect(after.findings.map((finding) => finding.blockId)).toEqual(['qstp000001p', 'qstp000003p']);
  expect(after.findings[1]).toMatchObject({ status: 'stale', canApply: false });
  await expect(resolveFinding(staffCtx(author), { findingId: third.findingId, decision: 'applied', blockHash: third.blockHash })).rejects.toMatchObject({ code: 'conflict' });
  expect(await resolveFinding(staffCtx(author), { findingId: third.findingId, decision: 'rejected', blockHash: third.blockHash })).toEqual({ status: 'rejected' });
});

test('применение и отклонение: новый текст блока от сервера, состояние и журнал той же транзакцией', async () => {
  const a = await article();
  const { versionId } = await check(a.number);
  const [first, second] = (await view(a.number, versionId)).findings;
  // Хеш блока в редакторе не тот, что видела модель: правка ещё не сохранена, применять нельзя.
  await expect(resolveFinding(staffCtx(author), { findingId: first!.findingId, decision: 'prepare', blockHash: '00000000000000' })).rejects.toMatchObject({ code: 'conflict' });
  // Шаг 1 (решение 0244, U-I1): сервер проверяет предложение и отдаёт текст, решение ещё не записано.
  const prepared = await resolveFinding(staffCtx(author), { findingId: first!.findingId, decision: 'prepare', blockHash: first!.blockHash });
  expect(prepared).toEqual({ status: 'prepared', text: first!.suggestion });
  expect((await findingRows()).map((row) => row.status)).toEqual(['open', 'open', 'open']);
  expect(await audit('kb.quality_finding_resolved')).toEqual([]);
  // Шаг 2: редактор вставил текст; решение записывается с хешем блока после вставки. Хеш прежнего блока не подходит:
  // так "applied" не записать, пока текст не вставлен.
  await expect(resolveFinding(staffCtx(author), { findingId: first!.findingId, decision: 'applied', blockHash: first!.blockHash })).rejects.toMatchObject({ code: 'conflict' });
  const insertedHash = qualityNodeHash(p('qstp000001p', first!.suggestion!));
  await expect(resolveFinding(staffCtx(author), { findingId: first!.findingId, decision: 'applied', blockHash: insertedHash })).rejects.toMatchObject({ code: 'conflict' });
  expect((await findingRows())[0]?.status).toBe('open');
  expect(await audit('kb.quality_finding_resolved')).toEqual([]);
  const state = await current(a.number);
  const inserted = { ...DOC, blocks: [DOC.blocks[0]!, { ...DOC.blocks[1]!, content: [p('qstp000001p', first!.suggestion!)] }, ...DOC.blocks.slice(2)] };
  expect((await saveSolutionDraft(staffCtx(author), { number: a.number, locale: 'ru', versionId, revision: state.current.revision, title: state.current.title, doc: inserted })).status).toBe('saved');
  expect(await resolveFinding(staffCtx(author), { findingId: first!.findingId, decision: 'applied', blockHash: insertedHash })).toEqual({ status: 'applied' });
  expect(await resolveFinding(staffCtx(author), { findingId: second!.findingId, decision: 'rejected', blockHash: second!.blockHash })).toEqual({ status: 'rejected' });
  // Решение принимается один раз.
  await expect(resolveFinding(staffCtx(author), { findingId: first!.findingId, decision: 'rejected', blockHash: first!.blockHash })).rejects.toMatchObject({ code: 'conflict' });
  const entries = await audit('kb.quality_finding_resolved');
  expect(entries.map((entry) => [entry.actor_id, entry.object_id, entry.diff.decision, entry.diff.findingId])).toEqual([
    [author.userId, a.articleId, 'applied', first!.findingId],
    [author.userId, a.articleId, 'rejected', second!.findingId],
  ]);
  const saved = await findingRows();
  expect(saved.map((row) => [row.status, row.resolved_by])).toEqual([
    ['applied', author.userId],
    ['rejected', author.userId],
    ['open', null],
  ]);
  const shown = await view(a.number, versionId);
  expect(shown.findings.map((finding) => finding.status)).toEqual(['applied', 'rejected', 'open']);
  expect(shown.openCount).toBe(1);
});

test('U-I1: автосохранение успело сохранить вставленный текст до записи решения: "applied" записывается', async () => {
  const a = await article();
  const { versionId } = await check(a.number);
  const [first] = (await view(a.number, versionId)).findings;
  expect(await resolveFinding(staffCtx(author), { findingId: first!.findingId, decision: 'prepare', blockHash: first!.blockHash })).toMatchObject({ status: 'prepared' });
  const state = await current(a.number);
  const inserted = { ...DOC, blocks: [DOC.blocks[0]!, { ...DOC.blocks[1]!, content: [p('qstp000001p', first!.suggestion!)] }, ...DOC.blocks.slice(2)] };
  const saved = await saveSolutionDraft(staffCtx(author), { number: a.number, locale: 'ru', versionId, revision: state.current.revision, title: state.current.title, doc: inserted });
  expect(saved.status).toBe('saved');
  expect(await resolveFinding(staffCtx(author), { findingId: first!.findingId, decision: 'applied', blockHash: qualityNodeHash(p('qstp000001p', first!.suggestion!)) })).toEqual({ status: 'applied' });
});

test('уровень 1 читает отчёт, но не решает и не запускает; сотрудник без уровня не видит', async () => {
  const a = await article();
  const { versionId } = await check(a.number);
  const reader = await member('product', 1);
  const report = await view(a.number, versionId, reader);
  expect(report.findings).toHaveLength(3);
  expect(report.canResolve).toBe(false);
  const finding = report.findings[0]!;
  await expect(resolveFinding(staffCtx(reader), { findingId: finding.findingId, decision: 'rejected', blockHash: finding.blockHash })).rejects.toMatchObject({ code: 'forbidden' });
  const state = await current(a.number, reader);
  await expect(requestQuality(staffCtx(reader), { number: a.number, locale: 'ru', versionId, revision: state.current.revision })).rejects.toMatchObject({ code: 'forbidden' });
  // Прямо в базу: уровень 1 не меняет состояние замечания.
  await expect(rows(reader.actor, `update hdk_quality_findings set status = 'rejected', resolved_by = $2 where finding_id = $1`, [finding.findingId, reader.userId])).resolves.toEqual([]);
  expect((await findingRows()).every((row) => row.status === 'open')).toBe(true);
  const blind = await member('agent_l1', 0, ['clients']);
  expect(await rows(blind.actor, `select 1 from hdk_quality_reports`)).toEqual([]);
  expect(await rows(blind.actor, `select 1 from hdk_quality_findings`)).toEqual([]);
});

test('клиент, посетитель и AI-сотрудник: ноль строк отчётов и замечаний, записи нет', async () => {
  const a = await article();
  const { reportId } = await check(a.number);
  const token = await seedAgentToken({ tools: [...AGENT_READ_TOOLS] });
  for (const actor of [f.aUser.actor, f.aAdmin.actor, f.bAdmin.actor, PUBLIC, token.actor] as Actor[]) {
    expect(await rows(actor, `select * from hdk_quality_reports`), actor.type).toEqual([]);
    expect(await rows(actor, `select * from hdk_quality_findings`), actor.type).toEqual([]);
    await expect(rows(actor, `insert into hdk_quality_findings (report_id, article_id, block_id, block_hash, source, kind, text, order_no) values ($1, $2, 'title', '00000000000000', 'model', 'clarity', 'x', 0)`, [reportId, a.articleId]), actor.type).rejects.toMatchObject({ code: '42501' });
  }
});

test('база: сотрудник меняет только состояние своего решения, система не принимает и не отклоняет, отчёт не подделать', async () => {
  const a = await article();
  const { reportId, versionId } = await check(a.number);
  const [finding] = await findingRows();
  await expect(rows(author.actor, `update hdk_quality_findings set text = 'Другое' where finding_id = $1`, [finding.finding_id])).rejects.toMatchObject({ code: '42501' });
  await expect(rows(author.actor, `update hdk_quality_findings set status = 'applied', resolved_by = $2 where finding_id = $1`, [finding.finding_id, f.l1.userId])).rejects.toMatchObject({ code: '42501' });
  await expect(rows(SYSTEM, `update hdk_quality_findings set status = 'applied' where finding_id = $1`, [finding.finding_id])).rejects.toMatchObject({ code: '42501' });
  await rows(author.actor, `update hdk_quality_findings set status = 'rejected', resolved_by = $2 where finding_id = $1`, [finding.finding_id, author.userId]);
  await expect(rows(author.actor, `update hdk_quality_findings set status = 'open', resolved_by = null, resolved_on = null where finding_id = $1`, [finding.finding_id])).rejects.toMatchObject({ code: '42501' });
  // Отчёт с итогом сотрудник не вставляет и не меняет; итог ставится один раз.
  await expect(rows(author.actor, `insert into hdk_quality_reports (article_id, version_id, locale, state, finished_on) values ($1, $2, 'ru', 'ready', now())`, [a.articleId, versionId])).rejects.toMatchObject({ code: '42501' });
  expect(await rows(author.actor, `update hdk_quality_reports set dropped_count = 0 where report_id = $1 returning 1`, [reportId])).toEqual([]);
  await expect(rows(SYSTEM, `update hdk_quality_reports set state = 'failed' where report_id = $1`, [reportId])).rejects.toMatchObject({ code: '42501' });
});

test('одна ждущая проверка на версию; 11-я проверка за час: limited; выключенная настройка: refused', async () => {
  const a = await article();
  const state = await current(a.number);
  const input = { number: a.number, locale: 'ru', versionId: state.current.versionId, revision: state.current.revision };
  expect(await requestQuality(staffCtx(author), input)).toHaveProperty('reportId');
  expect(await requestQuality(staffCtx(author), input)).toEqual({ status: 'pending' });
  expect(jobs.sent.filter((sent) => sent.name === 'kb.quality')).toHaveLength(1);
  // Ещё девять проверок той же версии подряд: каждая после итога предыдущей.
  for (let i = 0; i < 9; i += 1) {
    await rows(SYSTEM, `update hdk_quality_reports set state = 'failed', finished_on = now() where state = 'pending'`);
    expect(await requestQuality(staffCtx(author), input)).toHaveProperty('reportId');
  }
  await rows(SYSTEM, `update hdk_quality_reports set state = 'failed', finished_on = now() where state = 'pending'`);
  expect(await requestQuality(staffCtx(author), input)).toEqual({ status: 'limited' });
  expect(await reports()).toHaveLength(10);
  // Версия строки устарела: конфликт, а не проверка чужого текста.
  const other = await member('agent_l1');
  await expect(requestQuality(staffCtx(other), { ...input, revision: '2000-01-01 00:00:00+00' })).rejects.toMatchObject({ code: 'conflict' });
  await pools.root.query(`update hdc_settings set value = 'false'::jsonb where code = 'kb.ai_authoring_enabled'`);
  expect(await aiAuthoringEnabled()).toBe(false);
  expect(await requestQuality(staffCtx(other), input)).toEqual({ status: 'refused' });
  expect(stub.calls).toEqual([]);
});

test('решение 16: в источниках неопубликованной статьи организация без AI-обработки: refused, модель не вызвана', async () => {
  const a = await article();
  await pools.root.query(`insert into hdk_article_sources (org_id, article_id, ticket_id) values ($1, $2, $3)`, [f.orgA.orgId, a.articleId, f.tickets.aOrg.ticketId]);
  await pools.root.query(`update hdu_organizations set is_ai_enabled = false where org_id = $1`, [f.orgA.orgId]);
  const state = await current(a.number);
  const input = { number: a.number, locale: 'ru', versionId: state.current.versionId, revision: state.current.revision };
  expect(await requestQuality(staffCtx(author), input)).toEqual({ status: 'refused' });
  expect(await reports()).toEqual([]);
  expect(jobs.sent.filter((sent) => sent.name === 'kb.quality')).toEqual([]);
  // Обработку выключили, пока задача ждала: задача тоже отказывает и модель не вызывает.
  const b = await article();
  await pools.root.query(`insert into hdk_article_sources (org_id, article_id, ticket_id) values ($1, $2, $3)`, [f.orgB.orgId, b.articleId, f.tickets.bOrg.ticketId]);
  const stateB = await current(b.number);
  expect(await requestQuality(staffCtx(author), { number: b.number, locale: 'ru', versionId: stateB.current.versionId, revision: stateB.current.revision })).toHaveProperty('reportId');
  await pools.root.query(`update hdu_organizations set is_ai_enabled = false where org_id = $1`, [f.orgB.orgId]);
  await runQualityJob(SYSTEM, jobs.sent.findLast((sent) => sent.name === 'kb.quality')!.data);
  expect((await reports())[0].state).toBe('refused');
  expect(stub.calls).toEqual([]);
});

test('замечания "термин" по глоссарию пишет код; пункт готовности: не запускалась, открытые замечания, все решены', async () => {
  const a = await article();
  const quality = async () => (await current(a.number)).review.readiness.extra?.find((item) => item.key === 'quality');
  expect(await quality()).toEqual({ key: 'quality', ok: false, blocking: false });
  const terms: GlossaryTerm[] = [{ termId: 't-warehouse', terms: { ru: 'Хранилище' }, allowed: {}, forbidden: { ru: ['Склад'] }, note: null }];
  const { versionId } = await check(a.number, { glossary: terms });
  const report = await view(a.number, versionId);
  const term = report.findings.find((finding) => finding.source === 'code')!;
  expect(term).toMatchObject({ blockId: 'qstp000001p', kind: 'term', text: '«Склад» → «Хранилище»', suggestion: 'Откройте раздел Хранилище', canApply: true });
  // Глоссарий в модель не уходит: термины проверяет код.
  expect(stub.calls[0]!.data).not.toContain('Хранилище');
  expect(await quality()).toEqual({ key: 'quality', ok: false, blocking: false });
  for (const finding of report.findings) await resolveFinding(staffCtx(author), { findingId: finding.findingId, decision: 'rejected', blockHash: finding.blockHash });
  expect(await quality()).toEqual({ key: 'quality', ok: true, blocking: false });
});

test('глоссарий статей из таблицы потока Б даёт замечание "термин", текущая версия Smartup из настройки уходит атрибутом', async () => {
  await pools.root.query(
    `insert into hdk_glossary_terms (terms, allowed, forbidden) values ('{"ru": "Хранилище", "en": "Storage"}'::jsonb, '{}'::jsonb, '{"ru": ["Склад"]}'::jsonb)`,
  );
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.current_product_version', '{"version": "5.20"}'::jsonb) on conflict (code) do update set value = excluded.value`);
  const a = await article();
  // Без подставленного списка задача читает глоссарий статей сама.
  const { versionId } = await check(a.number);
  const term = (await view(a.number, versionId)).findings.find((finding) => finding.source === 'code');
  expect(term).toMatchObject({ blockId: 'qstp000001p', kind: 'term', text: '«Склад» → «Хранилище»', suggestion: 'Откройте раздел Хранилище' });
  const data = stub.calls[0]!.data;
  expect(data.split('\n')[0]).toBe('<quality_article type="instruction" locale="ru" product_version="" current_version="5.20">');
  // Глоссарий в модель не уходит.
  expect(data).not.toContain('Хранилище');
  expect(data).not.toContain('Storage');
  await pools.root.query(`delete from hdc_settings where code = 'kb.current_product_version'`);
});

test('C1: решение из обращения, черновик модели не пришёл: название организации и имена людей обращения в модель не уходят', async () => {
  // Тема обращения с названием организации и именем клиента; в переписке пишет клиент, исполнитель сотрудник.
  const { ticketId, number } = f.tickets.aOrg;
  await pools.root.query(`update hdt_tickets set status = 'resolved', title = $2 where ticket_id = $1`, [ticketId, `${f.orgA.name}: Алишер не может распечатать чек`]);
  await pools.root.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $3, 'client', 'Чек не печатается', false), ($1, $2, $4, 'staff', 'Проверим', false)`, [
    f.orgA.orgId,
    ticketId,
    f.aUser.userId,
    f.l1.userId,
  ]);
  let serial = 0;
  const created = await createSolutionFromTicket(staffCtx(author), { number }, () => ({ what: 'Что видит пользователь', why: 'Почему так происходит', do: 'Что сделать' }), () => `c1q${String(++serial).padStart(7, '0')}`);
  expect(created.created).toBe(true);
  // Задача kb.draft не выполнялась (предел, сбой или автор начал писать): заголовок равен теме обращения.
  const state = await current(created.number);
  expect(state.current.title).toBe(`${f.orgA.name}: Алишер не может распечатать чек`);
  // Автор дописал имя сотрудника и организацию в текст.
  const doc = { version: 1 as const, blocks: [p('c1par00001', `Азиз проверил у ACME: чек не печатается, пишет Алишер`)] };
  const saved = await saveSolutionDraft(staffCtx(author), { number: created.number, locale: 'ru', versionId: state.current.versionId, revision: state.current.revision, title: state.current.title, doc });
  expect(saved.status).toBe('saved');
  await check(created.number);
  const data = stub.calls[0]!.data;
  expect(data).not.toMatch(/ACME|Алишер|Азиз/u);
  expect(data).toContain('<title>Организация: Клиент не может распечатать чек</title>');
  expect(data).toContain('Сотрудник проверил у Организация: чек не печатается, пишет Клиент');
});

/** Время запроса отчёта на час назад: триггер служебных колонок не даёт менять created_on, поэтому без триггеров. */
async function backdate(reportId: string) {
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query(`set local session_replication_role = replica`);
    await client.query(`update hdk_quality_reports set created_on = now() - interval '1 hour' where report_id = $1`, [reportId]);
    await client.query('commit');
  } finally {
    client.release();
  }
}

test('I2: ждущий отчёт старше 15 минут не держит проверку версии: прежний failed, новый запрос ставит задачу', async () => {
  const a = await article();
  const state = await current(a.number);
  const input = { number: a.number, locale: 'ru', versionId: state.current.versionId, revision: state.current.revision };
  const first = await requestQuality(staffCtx(author), input);
  expect(first).toHaveProperty('reportId');
  // Свежий ждущий отчёт держит проверку.
  expect(await requestQuality(staffCtx(author), input)).toEqual({ status: 'pending' });
  // Задача потеряна (pg-boss недоступен, срок истёк, процесс перезапущен): отчёт ждёт час.
  await backdate((first as { reportId: string }).reportId);
  const second = await requestQuality(staffCtx(author), input);
  expect(second).toHaveProperty('reportId');
  expect((second as { reportId: string }).reportId).not.toBe((first as { reportId: string }).reportId);
  expect((await reports()).map((row) => row.state)).toEqual(['failed', 'pending']);
  expect(jobs.sent.filter((sent) => sent.name === 'kb.quality')).toHaveLength(2);
});

test('I2: постановка задачи не удалась (enqueue пишет ошибку в журнал и не бросает): через 15 минут проверку можно запустить снова', async () => {
  const a = await article();
  const state = await current(a.number);
  const input = { number: a.number, locale: 'ru', versionId: state.current.versionId, revision: state.current.revision };
  setJobQueueForTests({ send: async () => Promise.reject(new Error('pg-boss недоступен')) });
  const lost = await requestQuality(staffCtx(author), input);
  expect(lost).toHaveProperty('reportId');
  setJobQueueForTests(jobs);
  expect(await requestQuality(staffCtx(author), input)).toEqual({ status: 'pending' });
  await backdate((lost as { reportId: string }).reportId);
  expect(await requestQuality(staffCtx(author), input)).toHaveProperty('reportId');
  expect((await reports()).map((row) => row.state)).toEqual(['failed', 'pending']);
});

test('I2: сбой после ответа модели (глоссарий) на последней попытке ставит failed, на прежней оставляет ждать', async () => {
  const a = await article();
  const state = await current(a.number);
  expect(await requestQuality(staffCtx(author), { number: a.number, locale: 'ru', versionId: state.current.versionId, revision: state.current.revision })).toHaveProperty('reportId');
  const data = jobs.sent.findLast((sent) => sent.name === 'kb.quality')!.data;
  const broken = { glossary: async () => Promise.reject(new Error('глоссарий недоступен')) };
  await expect(runQualityJob(SYSTEM, data, { retryCount: 0, retryLimit: 2 }, broken)).rejects.toThrow('глоссарий');
  expect((await reports())[0].state).toBe('pending');
  await expect(runQualityJob(SYSTEM, data, { retryCount: 2, retryLimit: 2 }, broken)).rejects.toThrow('глоссарий');
  expect((await reports())[0]).toMatchObject({ state: 'failed', ai_run_id: null });
});

test('M9: два одновременных запроса одной версии тратят одну попытку предела', async () => {
  const a = await article();
  const state = await current(a.number);
  const input = { number: a.number, locale: 'ru', versionId: state.current.versionId, revision: state.current.revision };
  await pools.root.query(`delete from hdc_rate_limits where code = $1`, [rateKey('kb-quality:user', author.userId)]);
  const results = await Promise.all([requestQuality(staffCtx(author), input), requestQuality(staffCtx(author), input)]);
  expect(results.filter((result) => 'reportId' in result)).toHaveLength(1);
  expect(results.filter((result) => 'status' in result && result.status === 'pending')).toHaveLength(1);
  const hits = (await pools.root.query(`select hits from hdc_rate_limits where code = $1`, [rateKey('kb-quality:user', author.userId)])).rows;
  expect(hits).toEqual([{ hits: 1 }]);
});

test('M4: черновик опубликованной статьи с новым источником организации без AI-обработки: refused; опубликованная версия проверяется', async () => {
  const care = await member('care');
  const a = await article();
  const published = await publishSolution(staffCtx(care), { number: a.number, locale: 'ru', versionId: a.versionId, revision: (await current(a.number)).current.revision, confirmFindings: false });
  expect(published.status).toBe('published');
  // После публикации к статье добавлено обращение организации, у которой потом выключили AI-обработку.
  await pools.root.query(`insert into hdk_article_sources (org_id, article_id, ticket_id) values ($1, $2, $3)`, [f.orgA.orgId, a.articleId, f.tickets.aOrg.ticketId]);
  await pools.root.query(`update hdu_organizations set is_ai_enabled = false where org_id = $1`, [f.orgA.orgId]);
  // Опубликованный текст прошёл проверку FR-SOL-04: его проверка идёт.
  const state = await current(a.number);
  expect(state.current.versionId).toBe(a.versionId);
  expect(await requestQuality(staffCtx(author), { number: a.number, locale: 'ru', versionId: a.versionId, revision: state.current.revision })).toHaveProperty('reportId');
  // Новый черновик (в него автор мог перенести текст обращения): отказ, модель не вызывается.
  const saved = await saveSolutionDraft(staffCtx(author), { number: a.number, locale: 'ru', versionId: a.versionId, revision: state.current.revision, title: 'Остаток не списывается', doc: DOC });
  if (saved.status !== 'saved') throw new Error('не сохранено');
  const draft = await current(a.number);
  expect(draft.current.versionId).not.toBe(a.versionId);
  expect(await requestQuality(staffCtx(author), { number: a.number, locale: 'ru', versionId: draft.current.versionId, revision: draft.current.revision })).toEqual({ status: 'refused' });
});
