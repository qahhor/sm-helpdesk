import { afterEach, beforeEach, expect, test } from 'vitest';
import { setLogSinkForTests } from '@/lib/log';
import { handleMcpRequest } from '@/modules/hda/api/agent';
import type { AgentTool } from '@/modules/hda/pref';
import { createMcpClient } from '../helpers/mcp-client';
import { collectGaps, listGaps } from '@/modules/hdk/api/gaps';
import { logSearch } from '@/modules/hdk/api/search-log';
import { seedAgentToken } from './helpers/agent';
import { staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { seedEverything } from './isolation/seed-everything';

// Инструменты базы знаний для AI-сотрудника (веха K8, часть 2а, поток Б; ТЗ KB-56; план K8-2, решения 10-14; решение
// 0259): list_kb_gaps отдаёт пробелы без примеров запросов клиентов, draft_article создаёт черновик статьи трёх видов
// только во "Внутреннем". Публикации у агента нет ни в коде, ни в базе.

beforeEach(() => setLogSinkForTests(() => undefined));
afterEach(() => setLogSinkForTests(null));

type Result = { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> };
type Gap = { id: string; untrusted_text: { topic: string }; module: string | null; source: string; count: number; status: string; article_number: number | null };

const INTERNAL_SPACE = '019ac000-0000-7000-8000-000000000003';

async function setup(tools: AgentTool[] = ['list_kb_gaps', 'draft_article']) {
  const f = await seedEverything();
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]') on conflict (code) do update set value = excluded.value`);
  const token = await seedAgentToken({ tools });
  const client = createMcpClient({ token: token.value, ip: '10.0.3.12', send: (request) => handleMcpRequest(request) });
  const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool(name, args)) as Result;
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args);
    if (result.isError) throw new Error(`${name}: ${result.content[0]!.text}`);
    return result.structuredContent!;
  };
  const errorOf = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args);
    return result.isError ? (JSON.parse(result.content[0]!.text) as { error: string }).error : null;
  };
  return { f, token, client, ok, errorOf };
}

async function gap(values: { topic: string; status?: string; examples?: string[]; articleId?: string | null; source?: string; agentVisible?: boolean }) {
  const r = await pools.root.query(
    `insert into hdk_gaps (topic, topic_key, source, locale, count, last_seen_on, status, examples, article_id, agent_visible)
     values ($1, $1, $5, 'ru', 3, now(), $2, $3, $4, $6) returning gap_id`,
    [values.topic, values.status ?? 'open', values.examples ?? [], values.articleId ?? null, values.source ?? 'search', values.agentVisible ?? true],
  );
  return r.rows[0].gap_id as string;
}

/** Отказ правом, политикой или ни одной строки: запись не прошла. */
async function blocked(run: Promise<{ rowCount: number | null }>): Promise<boolean> {
  try {
    return (await run).rowCount === 0;
  } catch {
    return true;
  }
}

test('list_kb_gaps: open and planned gaps without client examples; an article of a closed space is not revealed', async () => {
  const { f, token, ok } = await setup();
  const internal = (await pools.root.query(`select article_id, number from hdk_articles where audience = 'internal' limit 1`)).rows[0];
  const secret = (await pools.root.query(`insert into hdk_spaces (code, max_audience) values ('secret', 'clients') returning space_id`)).rows[0].space_id as string;
  const hidden = (await pools.root.query(`select article_id from hdk_articles where audience = 'clients' limit 1`)).rows[0].article_id as string;
  await pools.root.query(`update hdk_articles set space_id = $2 where article_id = $1`, [hidden, secret]);
  await gap({ topic: 'остатки склада не сходятся', examples: ['Пример клиента: остатки ООО Ромашка на складе 5 не сходятся'] });
  await gap({ topic: 'как настроить прайс-лист', status: 'planned', articleId: internal.article_id });
  await gap({ topic: 'закрытая тема', status: 'planned', articleId: hidden });
  await gap({ topic: 'тема не нужна', status: 'closed' });
  // Темы из обращений и поиска клиентов агенту не уходят (ТЗ 14.3, решение 0259): организация у них неизвестна.
  await gap({ topic: 'ООО Ромашка: Иванова не видит остатки', source: 'ticket', agentVisible: false });
  await gap({ topic: 'поиск клиента без результата', agentVisible: false });
  // Статья темы без опубликованной копии: номера нет.
  const draft = (await pools.root.query(`insert into hdk_articles (audience, original_locale) values ('internal', 'ru') returning article_id`)).rows[0].article_id;
  await gap({ topic: 'черновик по теме', status: 'planned', articleId: draft });

  const out = await ok('list_kb_gaps');
  const items = out.items as Gap[];
  const byTopic = new Map(items.map((item) => [item.untrusted_text.topic, item]));
  expect([...byTopic.keys()].sort()).toEqual(['закрытая тема', 'как настроить прайс-лист', 'остатки склада не сходятся', 'отчёт не открывается', 'черновик по теме']);
  expect(byTopic.get('черновик по теме')!.article_number).toBeNull();
  expect(byTopic.get('как настроить прайс-лист')).toMatchObject({ status: 'planned', article_number: Number(internal.number), source: 'search', count: 3 });
  expect(byTopic.get('закрытая тема')!.article_number).toBeNull();
  // Примеров запросов клиентов в ответе нет ни полем, ни текстом.
  expect(JSON.stringify(out)).not.toContain('Ромашка');
  expect(JSON.stringify(out)).not.toContain('examples');
  expect(out.notice).toEqual(expect.any(String));

  // Фильтр состояния.
  const planned = (await ok('list_kb_gaps', { status: 'planned' })).items as Gap[];
  expect(planned.map((item) => item.status)).toEqual(['planned', 'planned', 'planned']);

  // Токен запуска по обращению и другой актор представления не видят.
  const run = await seedAgentToken({ userId: token.userId, parentTokenId: token.tokenId, ticketId: f.tickets.aOrg.ticketId });
  expect((await asActor(pools.app, run.actor, (c) => c.query(`select 1 from hda_agent_gaps`))).rows).toEqual([]);
  expect((await asActor(pools.app, f.l1.actor, (c) => c.query(`select 1 from hda_agent_gaps`))).rows).toEqual([]);
});

test('a token without the new tools gets tool_not_allowed and does not list them', async () => {
  const { client, errorOf } = await setup(['search_solutions', 'draft_solution']);
  expect(await errorOf('list_kb_gaps')).toBe('tool_not_allowed');
  expect(await errorOf('draft_article', { type: 'faq', title: 'Вопрос', body: 'Ответ' })).toBe('tool_not_allowed');
  const listed = (await client.listTools()).map((tool) => tool.name);
  expect(listed).not.toContain('list_kb_gaps');
  expect(listed).not.toContain('draft_article');
  expect(listed).toContain('draft_solution');
});

test('draft_article: an internal untrusted draft of an allowed type, audited as agent.tool_called', async () => {
  const { token, ok, client } = await setup();
  const listed = (await client.listTools()).map((tool) => tool.name);
  expect(listed).toEqual(['list_kb_gaps', 'draft_article']);
  for (const type of ['solution', 'instruction', 'faq'] as const) {
    const out = await ok('draft_article', { type, title: `Черновик ${type}`, body: 'Откройте настройки склада.\nПроверьте период.' });
    const number = (out.draft as { number: number }).number;
    const [row] = (await pools.root.query(`select type, audience, space_id, is_agent_draft, is_untrusted, owner_id from hdk_articles where number = $1`, [number])).rows;
    expect(row).toEqual({ type, audience: 'internal', space_id: INTERNAL_SPACE, is_agent_draft: true, is_untrusted: true, owner_id: null });
    expect((await pools.root.query(`select 1 from hdk_published p join hdk_articles a using (article_id) where a.number = $1`, [number])).rowCount).toBe(0);
  }
  const audit = (await pools.root.query(`select diff from hdc_audit_log where action = 'agent.tool_called' and actor_id = $1`, [token.userId])).rows;
  expect(audit.filter((row) => row.diff.tool === 'draft_article')).toHaveLength(3);
});

test('K-I13: draft_article: other types are rejected by the schema and by the database; the agent cannot publish', async () => {
  const { token, errorOf, ok } = await setup();
  const before = (await pools.root.query(`select count(*)::int as n from hdk_articles`)).rows[0].n;
  for (const type of ['regulation', 'release_note', 'ai_fragment']) expect(await errorOf('draft_article', { type, title: 'Регламент', body: 'Текст' }), type).toBe('invalid_arguments');
  expect((await pools.root.query(`select count(*)::int as n from hdk_articles`)).rows[0].n).toBe(before);

  // Напрямую под hub_app с переменными агента: вид regulation и пространство "Для клиентов" отклоняет политика.
  const insert = (type: string, space: string) =>
    asActor(pools.app, token.actor, (c) =>
      c.query(`insert into hdk_articles (number, audience, original_locale, is_agent_draft, is_untrusted, type, space_id) values (nextval('hdk_articles_number_sq'), 'internal', 'ru', true, true, $1, $2)`, [
        type,
        space,
      ]),
    );
  await expect(insert('regulation', INTERNAL_SPACE)).rejects.toThrow();
  const clientsSpace = (await pools.root.query(`select space_id from hdk_spaces where code = 'clients'`)).rows[0].space_id as string;
  await expect(insert('solution', clientsSpace)).rejects.toThrow();

  // Публикации нет: перевод своего черновика агент не публикует, копию публикации не пишет.
  const number = ((await ok('draft_article', { type: 'faq', title: 'Вопрос', body: 'Ответ' })).draft as { number: number }).number;
  const [draft] = (await pools.root.query(`select a.article_id, v.version_id from hdk_articles a join hdk_article_versions v using (article_id) where a.number = $1`, [number])).rows;
  expect(await blocked(asActor(pools.app, token.actor, (c) => c.query(`update hdk_article_translations set published_version_id = $2 where article_id = $1`, [draft.article_id, draft.version_id])))).toBe(true);
  expect(await blocked(asActor(pools.app, token.actor, (c) => c.query(`update hdk_article_versions set state = 'published' where version_id = $1`, [draft.version_id])))).toBe(true);
  expect(
    await blocked(
      asActor(pools.app, token.actor, (c) =>
        c.query(
          `insert into hdk_published (article_id, article_number, locale, version_id, audience, title, doc, body_text, slug, original_locale)
           values ($1, $2, 'ru', $3, 'internal', 'Вопрос', '{"version":1,"blocks":[]}', 'Ответ', 'vopros', 'ru')`,
          [draft.article_id, number, draft.version_id],
        ),
      ),
    ),
  ).toBe(true);
  expect((await pools.root.query(`select published_version_id from hdk_article_translations where article_id = $1`, [draft.article_id])).rows).toEqual([{ published_version_id: null }]);
});

test('draft_article with gap_ref: the draft becomes the article of an open gap, the gap stays open; otherwise nothing is written', async () => {
  const { f, ok, errorOf } = await setup();
  const open = await gap({ topic: 'как выгрузить остатки' });
  const planned = await gap({ topic: 'уже запланировано', status: 'planned' });
  const out = await ok('draft_article', { type: 'instruction', title: 'Как выгрузить остатки', body: 'Откройте отчёт остатков.', gap_ref: open });
  const number = (out.draft as { number: number }).number;
  const [row] = (await pools.root.query(`select g.status, a.number from hdk_gaps g join hdk_articles a on a.article_id = g.article_id where g.gap_id = $1`, [open])).rows;
  expect(row).toEqual({ status: 'open', number: String(number) });

  const before = (await pools.root.query(`select count(*)::int as n from hdk_articles`)).rows[0].n;
  // Тема со статьёй, запланированная или неизвестная: not_found, черновик не создаётся.
  for (const ref of [open, planned, '019ac000-0000-7000-8000-0000000000ff'])
    expect(await errorOf('draft_article', { type: 'faq', title: 'Вопрос', body: 'Ответ', gap_ref: ref }), ref).toBe('not_found');
  expect((await pools.root.query(`select count(*)::int as n from hdk_articles`)).rows[0].n).toBe(before);

  expect((await pools.root.query(`select status, article_id from hdk_gaps where gap_id = $1`, [planned])).rows[0]).toEqual({ status: 'planned', article_id: null });
  // Сотрудник видит номер черновика агента у открытой темы и решает сам.
  const staffRows = await listGaps(staffCtx(f.adminStaff), { status: 'open' });
  expect(staffRows.find((r) => r.gapId === open)).toMatchObject({ status: 'open', articleNumber: number });
});

test('nightly collection marks a topic visible to the AI staff only when all its hits are visitor searches', async () => {
  const { f, ok } = await setup();
  await pools.root.query(`delete from hdk_gaps`);
  await pools.root.query(`update hdu_organizations set is_ai_enabled = false where org_id = $1`, [f.orgB.orgId]);
  const zero = { locale: 'ru' as const, resultsCount: 0 };
  await logSearch({ ...zero, text: 'печать ценников на полку', actorKind: 'public', zone: 'site' });
  await logSearch({ ...zero, text: 'печать ценников на полку', actorKind: 'public', zone: 'site' });
  // Тот же вопрос задал и клиент: тема смешанная, агенту не видна.
  await logSearch({ ...zero, text: 'выгрузка остатков склада', actorKind: 'public', zone: 'site' });
  await logSearch({ ...zero, text: 'выгрузка остатков склада', actorKind: 'client', zone: 'portal' });
  await logSearch({ ...zero, text: 'кассовая смена Ромашка', actorKind: 'client', zone: 'portal' });
  await collectGaps({ type: 'system', job: 'test' });
  const topics = ((await ok('list_kb_gaps')).items as Gap[]).map((item) => item.untrusted_text.topic);
  expect(topics).toEqual(['печать ценников на полку']);
  // Сотрудник видит все темы, признак не меняет.
  expect((await pools.root.query(`select count(*)::int as n from hdk_gaps where agent_visible`)).rows[0].n).toBe(1);
  expect((await pools.root.query(`select count(*)::int as n from hdk_gaps where not agent_visible`)).rows[0].n).toBeGreaterThanOrEqual(2);
  await expect(asActor(pools.app, f.adminStaff.actor, (c) => c.query(`update hdk_gaps set agent_visible = true`))).rejects.toThrow();
});
