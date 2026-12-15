import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Actor } from '@/db/with-actor';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { saveSolutionDraft, solutionEditorState } from '@/modules/hdk/api/editor';
import { linkReport, listBrokenLinks, requestLinkCheck, runLinkJob, runNightlyLinks } from '@/modules/hdk/api/link-checks';
import { archiveSolution, publishSolution } from '@/modules/hdk/api/publish';
import { createStubLinkProbe, setLinkProbeForTests, type StubLinkProbe } from '@/modules/hdk/links';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { staffCtx } from './helpers/auth';
import { setLogSinkForTests } from '@/lib/log';
import { asActor, pools } from './helpers/db';
import { member, revisionOf } from './helpers/kb-flow';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Проверка ссылок статей (веха K5, поток Г, задача 12; UX-W-19, UX-W-07, K-T6; решение 18 плана K5, ответ владельца 0245).
// Внутренние ссылки сверяются по базе: статья действует и её копия видна читателям этой статьи. Внешние запрашиваются
// только на домены kb.allowed_domains (здесь пробой-заглушкой: сети в тестах нет), домен вне списка не запрашивается.
// Две неудачи подряд дают broken. Итог предупреждает в готовности и публикацию не закрывает. Строки пишет система,
// читает сотрудник с уровнем 1 в пространстве статьи; клиенту и посетителю ни одной строки.

let f: Fixture;
let jobs: MemoryJobQueue;
let probe: StubLinkProbe;
let moduleId: string;
const SYSTEM: Actor = { type: 'system', job: 'kb.links' };

type Node = Record<string, unknown>;
const text = (value: string, marks?: object[]): Node => ({ type: 'text', text: value, ...(marks ? { marks } : {}) });
const link = (href: string) => ({ type: 'link', attrs: { href } });
const p = (id: string, ...content: Node[]): Node => ({ type: 'paragraph', attrs: { id }, content });
const step = (id: string, value: string): Node => ({ type: 'step', attrs: { id }, content: [p(`${id}p`, text(value))] });
const doc = (...blocks: Node[]) => ({ version: 1 as const, blocks: [p('pwhat00001', text('Остаток не списывается при проведении')), step('step000001', 'Откройте раздел Склад'), ...blocks] });

beforeEach(async () => {
  f = await seedTwoOrgs();
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  probe = createStubLinkProbe();
  setLinkProbeForTests(probe);
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('links-${Date.now()}-${Math.random()}', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
});
afterEach(() => {
  setJobQueueForTests(null);
  setLinkProbeForTests(null);
});

/** Опубликованная статья пространства с текстом-заготовкой (и блоками extra). */
async function publishedArticle(spaceCode: 'clients' | 'internal' | 'help', title: string, ...extra: Node[]) {
  const author = staffCtx(f.l1);
  const created = await createDraftArticle(author, { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience: spaceCode === 'internal' ? 'internal' : 'clients', moduleId, spaceCode, doc: doc(...extra) });
  const outcome = await publishSolution(staffCtx(f.care), { number: created.number, locale: 'ru', versionId: created.versionId, revision: await revisionOf(created.versionId), confirmFindings: false });
  expect(outcome.status).toBe('published');
  return created;
}

const rows = (versionId: string) =>
  pools.root.query(`select block_id, url, kind, state, http_status, location_host, fail_count from hdk_link_checks where version_id = $1 order by url`, [versionId]).then((r) => r.rows);

test('внешние ссылки: домен вне списка не запрашивается, 404 и переадресация записаны, две неудачи подряд дают broken', async () => {
  const created = await createDraftArticle(staffCtx(f.l1), {
    summary: 'Ответ в одном предложении.',
    locale: 'ru',
    title: 'Ссылки',
    audience: 'clients',
    moduleId,
    doc: doc(
      p('plink00001', text('документация', [link('https://docs.smartup.uz/ok')]), text(' и https://docs.smartup.uz/gone, а также https://other.example/page')),
      p('plink00002', text('Старый адрес https://academy.smartup.uz/old и сайт https://down.smartup.uz/x')),
    ),
  });
  probe.set('https://docs.smartup.uz/gone', { state: 'broken', httpStatus: 404, locationHost: null });
  probe.set('https://academy.smartup.uz/old', { state: 'redirect', httpStatus: 301, locationHost: '10.0.0.5' });
  probe.set('https://down.smartup.uz/x', { state: 'unreachable', httpStatus: null, locationHost: null });

  expect(await runLinkJob(SYSTEM, { versionId: created.versionId })).toEqual({ checked: 5, broken: 1 });
  // Домен вне списка до пробы не дошёл: запроса не было.
  expect(probe.calls.sort()).toEqual(['https://academy.smartup.uz/old', 'https://docs.smartup.uz/gone', 'https://docs.smartup.uz/ok', 'https://down.smartup.uz/x']);
  expect(await rows(created.versionId)).toEqual([
    { block_id: 'plink00002', url: 'https://academy.smartup.uz/old', kind: 'external', state: 'redirect', http_status: 301, location_host: '10.0.0.5', fail_count: 0 },
    { block_id: 'plink00001', url: 'https://docs.smartup.uz/gone', kind: 'external', state: 'broken', http_status: 404, location_host: null, fail_count: 1 },
    { block_id: 'plink00001', url: 'https://docs.smartup.uz/ok', kind: 'external', state: 'ok', http_status: 200, location_host: null, fail_count: 0 },
    { block_id: 'plink00002', url: 'https://down.smartup.uz/x', kind: 'external', state: 'unreachable', http_status: null, location_host: null, fail_count: 1 },
    { block_id: 'plink00001', url: 'https://other.example/page', kind: 'external', state: 'skipped', http_status: null, location_host: null, fail_count: 0 },
  ]);
  // Вторая неудача подряд: broken. Сайт ожил: счётчик обнулён.
  expect(await runLinkJob(SYSTEM, { versionId: created.versionId })).toEqual({ checked: 5, broken: 2 });
  expect((await rows(created.versionId)).find((r) => r.url === 'https://down.smartup.uz/x')).toMatchObject({ state: 'broken', fail_count: 2 });
  probe.set('https://down.smartup.uz/x', { state: 'ok', httpStatus: 200, locationHost: null });
  await runLinkJob(SYSTEM, { versionId: created.versionId });
  expect((await rows(created.versionId)).find((r) => r.url === 'https://down.smartup.uz/x')).toMatchObject({ state: 'ok', fail_count: 0 });
  expect(probe.calls.filter((url) => url.startsWith('https://other.example'))).toEqual([]);
});

test('внутренние ссылки: действующая видимая статья ok, архивная и более закрытая broken; ссылка, убранная из версии, удаляется', async () => {
  const open = await publishedArticle('clients', 'Открытая');
  const gone = await publishedArticle('clients', 'Снятая');
  const inner = await publishedArticle('internal', 'Внутренняя');
  await archiveSolution(staffCtx(f.care), { number: gone.number });
  const blocks = [
    { type: 'articleLink', attrs: { id: 'alnk000001', articleNumber: open.number } },
    { type: 'articleLink', attrs: { id: 'alnk000002', articleNumber: gone.number } },
    { type: 'articleLink', attrs: { id: 'alnk000003', articleNumber: inner.number } },
    p('plink00001', text('в кабинете', [link(`/ru/help/a/${open.number}`)]), text(' и в открытой справке', [link(`/kb/a/${open.number}`)])),
  ];
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Ссылки на статьи', audience: 'clients', moduleId, doc: doc(...blocks) });
  expect(await runLinkJob(SYSTEM, { versionId: created.versionId })).toEqual({ checked: 5, broken: 3 });
  const found = new Map((await rows(created.versionId)).map((r) => [`${r.block_id} ${r.url}`, r.state]));
  expect(Object.fromEntries(found)).toEqual({
    [`alnk000001 article:${open.number}`]: 'ok',
    [`alnk000002 article:${gone.number}`]: 'broken',
    // Читатель статьи для клиентов внутреннюю статью не увидит.
    [`alnk000003 article:${inner.number}`]: 'broken',
    [`plink00001 /ru/help/a/${open.number}`]: 'ok',
    // Открытая справка показывает только статьи для всех: статья для клиентов там не откроется.
    [`plink00001 /kb/a/${open.number}`]: 'broken',
  });
  expect(probe.calls).toEqual([]);

  // Ссылки убраны из черновика: строки прежних ссылок версии удаляются при следующей проверке.
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  const saved = await saveSolutionDraft(staffCtx(f.l1), { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, title: 'Ссылки на статьи', doc: doc(blocks[0]!) });
  if (saved.status !== 'saved') throw new Error('не сохранено');
  await runLinkJob(SYSTEM, { versionId: created.versionId });
  expect((await rows(created.versionId)).map((r) => r.url)).toEqual([`article:${open.number}`]);
});

test('готовность: нерабочая ссылка предупреждает и публикацию не закрывает; кнопка ставит задачу автору, не ниже уровня 2', async () => {
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Ссылки', audience: 'clients', moduleId, doc: doc(p('plink00001', text('см. https://docs.smartup.uz/gone'))) });
  const item = async () => (await solutionEditorState(staffCtx(f.l1), { number: created.number }))!.review.readiness.extra?.find((e) => e.key === 'links');
  // Ещё не проверялась: предупреждения нет.
  expect(await item()).toEqual({ key: 'links', ok: true, blocking: false });

  const reader = await member('product', 1, ['clients']);
  await expect(requestLinkCheck(staffCtx(reader), { number: created.number, locale: 'ru', versionId: created.versionId })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(requestLinkCheck(staffCtx(f.l1), { number: created.number, locale: 'ru', versionId: '0190a000-0000-7000-8000-000000000001' })).rejects.toMatchObject({ code: 'not_found' });
  await expect(requestLinkCheck(staffCtx(f.l1), { number: created.number, locale: 'ru' })).rejects.toMatchObject({ code: 'invalid_input' });
  await requestLinkCheck(staffCtx(f.l1), { number: created.number, locale: 'ru', versionId: created.versionId });
  expect(jobs.sent).toEqual([{ name: 'kb.links', data: { versionId: created.versionId }, opts: undefined }]);

  probe.set('https://docs.smartup.uz/gone', { state: 'broken', httpStatus: 410, locationHost: null });
  await runLinkJob(SYSTEM, jobs.sent[0]!.data);
  expect(await item()).toEqual({ key: 'links', ok: false, blocking: false });
  // Внутренняя ссылка на статью, которой читатель не увидит, видна в готовности сразу, без задачи.
  const inner = await publishedArticle('internal', 'Внутренняя');
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  const saved = await saveSolutionDraft(staffCtx(f.l1), {
    number: created.number,
    locale: 'ru',
    versionId: state!.current.versionId,
    revision: state!.current.revision,
    title: 'Ссылки',
    doc: doc({ type: 'articleLink', attrs: { id: 'alnk000001', articleNumber: inner.number } }),
  });
  if (saved.status !== 'saved') throw new Error('не сохранено');
  expect(saved.review.readiness.extra?.find((e) => e.key === 'links')).toEqual({ key: 'links', ok: false, blocking: false });
  expect(saved.review.readiness.ready).toBe(true);

  // Отчёт видит сотрудник с уровнем 1, сотрудник без доступа к пространству не видит строк.
  await runLinkJob(SYSTEM, { versionId: created.versionId });
  expect(await linkReport(staffCtx(reader), { number: created.number, locale: 'ru', versionId: created.versionId })).toEqual([
    expect.objectContaining({ blockId: 'alnk000001', url: `article:${inner.number}`, kind: 'internal', state: 'broken', httpStatus: null, checkedOn: expect.any(Date) }),
  ]);
  const blind = await member('care', 0, ['clients']);
  await expect(linkReport(staffCtx(blind), { number: created.number, locale: 'ru', versionId: created.versionId })).rejects.toMatchObject({ code: 'not_found' });
  expect((await asActor(pools.app, blind.actor, (c) => c.query(`select count(*)::int as n from hdk_link_checks`))).rows[0].n).toBe(0);
});

test('не больше 50 ссылок на версию; ночной обход проверяет опубликованные копии в пределе за ночь и пишет список нерабочих', async () => {
  const many = Array.from({ length: 30 }, (_, i) => p(`pmany${String(i).padStart(5, '0')}`, text(`https://docs.smartup.uz/a${i} и https://docs.smartup.uz/b${i}`)));
  const big = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Много ссылок', audience: 'clients', moduleId, doc: doc(...many) });
  expect(await runLinkJob(SYSTEM, { versionId: big.versionId })).toEqual({ checked: 50, broken: 0 });
  expect(probe.calls).toHaveLength(50);
  expect(await rows(big.versionId)).toHaveLength(50);

  // Две опубликованные статьи со ссылками; черновик в обход не входит.
  const one = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Первая', audience: 'clients', moduleId, doc: doc(p('plink00001', text('https://docs.smartup.uz/one-ok https://docs.smartup.uz/one-gone'))) });
  const two = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Вторая', audience: 'clients', moduleId, doc: doc(p('plink00001', text('https://docs.smartup.uz/two'))) });
  for (const d of [one, two]) expect((await publishSolution(staffCtx(f.care), { number: d.number, locale: 'ru', versionId: d.versionId, revision: await revisionOf(d.versionId), confirmFindings: false })).status).toBe('published');
  probe.calls.length = 0;
  probe.set('https://docs.smartup.uz/one-gone', { state: 'broken', httpStatus: 404, locationHost: null });
  // Предел ночи 2 ссылки: вторая копия ждёт следующей ночи.
  expect(await runNightlyLinks(SYSTEM, new Date(), { maxLinks: 2 })).toEqual({ checked: 2, broken: 1 });
  expect(probe.calls.sort()).toEqual(['https://docs.smartup.uz/one-gone', 'https://docs.smartup.uz/one-ok']);
  // Следующая ночь начинает с копии, которую дольше не проверяли.
  probe.calls.length = 0;
  expect(await runNightlyLinks(SYSTEM, new Date(), { maxLinks: 1 })).toEqual({ checked: 1, broken: 0 });
  expect(probe.calls).toEqual(['https://docs.smartup.uz/two']);
  expect(await rows(big.versionId)).toHaveLength(50);

  const broken = await listBrokenLinks(staffCtx(f.l1), {});
  expect(broken).toEqual([expect.objectContaining({ number: one.number, title: 'Первая', locale: 'ru', url: 'https://docs.smartup.uz/one-gone', state: 'broken', httpStatus: 404 })]);
  // Пространство вне видимости: пусто.
  const blind = await member('care', 0, ['clients', 'internal', 'help']);
  expect(await listBrokenLinks(staffCtx(blind), {})).toEqual([]);
  // Клиент и посетитель не видят ни одной строки, писать не могут.
  for (const actor of [f.aUser.actor, { type: 'public' } as Actor]) expect((await asActor(pools.app, actor, (c) => c.query(`select count(*)::int as n from hdk_link_checks`))).rows[0].n).toBe(0);
  await expect(asActor(pools.app, f.l1.actor, (c) => c.query(`update hdk_link_checks set state = 'ok'`).then((r) => r.rowCount))).resolves.toBe(0);
});

test('ночной обход ссылок в расписании фонового процесса', async () => {
  const { SCHEDULES } = await import('@/worker/main');
  expect(SCHEDULES).toContainEqual({ name: 'kb.links', cron: '25 2 * * *', tz: 'Asia/Tashkent' });
});

test('I3: ночной обход не упирается в копии без ссылок: при пределе в две копии копия со ссылкой проверена второй ночью', async () => {
  for (const title of ['Без ссылок 1', 'Без ссылок 2', 'Без ссылок 3']) await publishedArticle('clients', title);
  await publishedArticle('clients', 'Со ссылкой', p('plink00001', text('см. https://docs.smartup.uz/late')));
  probe.calls.length = 0;
  expect(await runNightlyLinks(SYSTEM, new Date(), { maxVersions: 2 })).toEqual({ checked: 0, broken: 0 });
  expect(await runNightlyLinks(SYSTEM, new Date(), { maxVersions: 2 })).toEqual({ checked: 1, broken: 0 });
  expect(probe.calls).toEqual(['https://docs.smartup.uz/late']);
});

test('I4: адрес длиннее предела строки и узел переадресации длиннее 253 знаков не роняют проверку и ночной обход', async () => {
  const long = `https://docs.smartup.uz/${'a'.repeat(2100)}`;
  const cyrillic = `https://docs.smartup.uz/${'я'.repeat(1500)}`;
  const first = await publishedArticle('clients', 'Длинный адрес', p('plong00001', text(`см. ${long}`)), p('plong00002', text(`и ${cyrillic}`)));
  await publishedArticle('clients', 'Переадресация', p('plink00001', text('см. https://docs.smartup.uz/moved')));
  probe.set('https://docs.smartup.uz/moved', { state: 'redirect', httpStatus: 301, locationHost: `${'x'.repeat(296)}.uz` });
  probe.calls.length = 0;
  expect(await runNightlyLinks(SYSTEM, new Date())).toEqual({ checked: 3, broken: 0 });
  // Слишком длинный адрес не запрашивается и пишется усечённым; переадресация записана без узла.
  expect(probe.calls).toEqual(['https://docs.smartup.uz/moved']);
  const saved = await rows(first.versionId);
  expect(saved.map((row) => [row.block_id, row.state, row.http_status])).toEqual([
    ['plong00001', 'skipped', null],
    ['plong00002', 'skipped', null],
  ]);
  for (const row of saved) expect(Buffer.byteLength(row.url as string)).toBeLessThanOrEqual(2048);
  const moved = (await pools.root.query(`select state, http_status, location_host from hdk_link_checks where url = 'https://docs.smartup.uz/moved'`)).rows;
  expect(moved).toEqual([{ state: 'redirect', http_status: 301, location_host: null }]);
});

test('I4: сбой одной копии ночью пишется в журнал, обход идёт дальше', async () => {
  const bad = await publishedArticle('clients', 'Сломанная копия', p('plink00001', text('см. https://docs.smartup.uz/first')));
  await publishedArticle('clients', 'Вторая', p('plink00001', text('см. https://docs.smartup.uz/second')));
  // Проба первой копии бросает (например, сбой базы при записи итогов).
  setLinkProbeForTests({
    probe: async (url) => {
      probe.calls.push(url.href);
      if (url.href.endsWith('/first')) throw new Error('сбой копии');
      return { state: 'ok', httpStatus: 200, locationHost: null };
    },
  });
  probe.calls.length = 0;
  expect(await runNightlyLinks(SYSTEM, new Date())).toEqual({ checked: 1, broken: 0 });
  expect(probe.calls).toEqual(['https://docs.smartup.uz/first', 'https://docs.smartup.uz/second']);
  expect(await rows(bad.versionId)).toEqual([]);
});

test('I5: без KB_LINK_CHECK=external внешняя ссылка разрешённого домена не проверяется: skipped без кода ответа', async () => {
  setLinkProbeForTests(null);
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Ссылки', audience: 'clients', moduleId, doc: doc(p('plink00001', text('см. https://docs.smartup.uz/maybe-dead'))) });
  expect(await runLinkJob(SYSTEM, { versionId: created.versionId })).toEqual({ checked: 1, broken: 0 });
  expect(await rows(created.versionId)).toEqual([{ block_id: 'plink00001', url: 'https://docs.smartup.uz/maybe-dead', kind: 'external', state: 'skipped', http_status: null, location_host: null, fail_count: 0 }]);
});

test('M5: адрес с портом, отличным от 443, не запрашивается', async () => {
  const created = await createDraftArticle(staffCtx(f.l1), {
    summary: 'Ответ в одном предложении.',
    locale: 'ru',
    title: 'Порты',
    audience: 'clients',
    moduleId,
    doc: doc(p('plink00001', text('https://docs.smartup.uz:8443/a https://docs.smartup.uz:443/b https://docs.smartup.uz:22/c'))),
  });
  await runLinkJob(SYSTEM, { versionId: created.versionId });
  expect(probe.calls).toEqual(['https://docs.smartup.uz/b']);
  expect((await rows(created.versionId)).map((row) => [row.url, row.state])).toEqual([
    ['https://docs.smartup.uz:22/c', 'skipped'],
    ['https://docs.smartup.uz:443/b', 'ok'],
    ['https://docs.smartup.uz:8443/a', 'skipped'],
  ]);
});

test('M6: "Проверить ссылки" не чаще 20 раз в час у сотрудника и не для прежней версии', async () => {
  const a = await publishedArticle('clients', 'Опубликованная', p('plink00001', text('см. https://docs.smartup.uz/a')));
  const published = a.versionId;
  const state = await solutionEditorState(staffCtx(f.l1), { number: a.number });
  const saved = await saveSolutionDraft(staffCtx(f.l1), { number: a.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, title: 'Новая версия', doc: doc() });
  if (saved.status !== 'saved') throw new Error('не сохранено');
  const draftId = saved.versionId;
  // Новая версия опубликована: прежняя стала superseded.
  expect((await publishSolution(staffCtx(f.care), { number: a.number, locale: 'ru', versionId: draftId, revision: await revisionOf(draftId), confirmFindings: false })).status).toBe('published');
  await expect(requestLinkCheck(staffCtx(f.l1), { number: a.number, locale: 'ru', versionId: published })).rejects.toMatchObject({ code: 'not_found' });
  await pools.root.query(`delete from hdc_rate_limits`);
  for (let i = 0; i < 20; i += 1) await requestLinkCheck(staffCtx(f.l1), { number: a.number, locale: 'ru', versionId: draftId });
  await expect(requestLinkCheck(staffCtx(f.l1), { number: a.number, locale: 'ru', versionId: draftId })).rejects.toMatchObject({ code: 'rate_limited' });
  expect(jobs.sent.filter((sent) => sent.name === 'kb.links')).toHaveLength(20);
});

// HDK1 М8 (решение 0513): предел ночи считает только запросы внешних ссылок; общий срок задачи обрывает обход раньше
// срока очереди, необойдённые копии ждут следующей ночи.
test('HDK1 М8: внутренние ссылки не тратят предел ночи, срок обрывает обход', async () => {
  const open = await publishedArticle('clients', 'Цель ссылки');
  await publishedArticle('clients', 'Смешанные ссылки',
    { type: 'articleLink', attrs: { id: 'alnk000001', articleNumber: open.number } },
    { type: 'articleLink', attrs: { id: 'alnk000002', articleNumber: open.number } },
    p('plink00001', text('см. https://docs.smartup.uz/mixed')));
  probe.calls.length = 0;
  // Предел одна ссылка: копия с двумя внутренними и одной внешней помещается.
  expect(await runNightlyLinks(SYSTEM, new Date(), { maxLinks: 1 })).toMatchObject({ checked: 3 });
  expect(probe.calls).toEqual(['https://docs.smartup.uz/mixed']);

  await publishedArticle('clients', 'После срока', p('plink00001', text('см. https://docs.smartup.uz/late-deadline')));
  probe.calls.length = 0;
  const events: [string, string][] = [];
  setLogSinkForTests((level, event) => events.push([level, event]));
  try {
    expect(await runNightlyLinks(SYSTEM, new Date(), { deadlineMs: 0 })).toEqual({ checked: 0, broken: 0 });
  } finally {
    setLogSinkForTests(null);
  }
  expect(probe.calls).toEqual([]);
  expect(events).toContainEqual(['warn', 'kb.links_deadline']);
});
