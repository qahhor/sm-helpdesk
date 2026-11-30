import { afterEach, beforeEach, expect, test } from 'vitest';
import { setLogSinkForTests } from '@/lib/log';
import { handleMcpRequest } from '@/modules/hda/api/agent';
import { AGENT_READ_TOOLS } from '@/modules/hda/pref';
import { createMcpClient } from '../helpers/mcp-client';
import { seedAgentToken } from './helpers/agent';
import { asActor, pools } from './helpers/db';
import { seedEverything } from './isolation/seed-everything';

// AI-сотрудник и пространства базы знаний (независимая проверка K0, находка B1; решение 0199). С вехи K2 (задача 3,
// решение 0200, п. 2; решение 0211) правило "уровень agent_l2 не ниже 1" заменил признак пространства ai_visible:
// миграция 0162 поставила его там же, где правило открывало пространство. Агент видит опубликованные статьи только
// открытых ему пространств; в трёх пространствах по умолчанию это все статьи, как до вехи K0; закрытое пространство
// агенту не видно ни поиском и чтением решения, ни связанными представлениями (кандидаты, известные проблемы).

beforeEach(() => setLogSinkForTests(() => undefined));
afterEach(() => setLogSinkForTests(null));

type Result = { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> };

async function setup() {
  const f = await seedEverything();
  const token = await seedAgentToken({ tools: AGENT_READ_TOOLS.filter((tool) => tool !== 'signature_spikes') });
  const client = createMcpClient({ token: token.value, ip: '10.0.3.12', send: (request) => handleMcpRequest(request) });
  const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool(name, args)) as Result;
  const items = async (args: Record<string, unknown> = {}) => {
    const result = await call('search_solutions', args);
    if (result.isError) throw new Error(result.content[0]!.text);
    return (result.structuredContent!.items as { number: number; audience: string }[]).map((item) => `${item.number}:${item.audience}`).sort();
  };
  const getError = async (number: number) => {
    const result = await call('get_solution', { number });
    return result.isError ? (JSON.parse(result.content[0]!.text) as { error: string }).error : null;
  };
  const view = async (query: string, params: unknown[] = []) => (await asActor(pools.app, token.actor, (c) => c.query(query, params))).rows;
  return { f, token, items, getError, view };
}

/** Опубликованные копии, как их видел агент до K0 (представление 0110 без условия на пространство). */
const allPublished = async () =>
  (await pools.root.query(`select article_number, audience from hdk_published`)).rows.map((r) => `${Number(r.article_number)}:${r.audience}`).sort();

test('default spaces: the agent sees every published solution, as before K0', async () => {
  const { items, view } = await setup();
  const before = await allPublished();
  expect(before).toHaveLength(2);
  expect(await items()).toEqual(before);
  expect((await view(`select number from hda_agent_solutions`)).length).toBe(2);
});

test('article in a space closed to the AI staff is found by neither search_solutions, get_solution nor the related views', async () => {
  const { items, getError, view } = await setup();
  const secret = (await pools.root.query(`insert into hdk_spaces (code, max_audience) values ('secret', 'clients') returning space_id`)).rows[0].space_id as string;
  await pools.root.query(`insert into hdk_space_members (space_id, role, level) values ($1, 'agent_l2', 0)`, [secret]);
  const moved = (await pools.root.query(`select article_id, number from hdk_articles where audience = 'clients'`)).rows[0];
  const number = Number(moved.number);
  await pools.root.query(`update hdk_articles set space_id = $2 where article_id = $1`, [moved.article_id, secret]);
  // Кандидат, из которого сделано решение, и известная проблема с этим обходным решением.
  await pools.root.query(`update hda_solution_candidates set article_id = $1`, [moved.article_id]);
  await pools.root.query(`update hdp_problems set workaround_solution_id = $1 where internal_title = 'Накладные ACME не проводятся'`, [moved.article_id]);

  expect(await items()).not.toContain(`${number}:clients`);
  expect(await items({ text: 'Решение' })).toHaveLength(1);
  expect(await getError(number)).toBe('not_found');
  expect(await view(`select 1 from hda_agent_solutions where article_id = $1`, [moved.article_id])).toEqual([]);
  expect(await view(`select article_id from hda_agent_candidates`)).toEqual([{ article_id: null }]);
  expect(await view(`select 1 from hda_agent_problems where workaround_solution_id = $1`, [moved.article_id])).toEqual([]);
  expect(await view(`select 1 from hda_agent_problems where internal_title = 'Накладные ACME не проводятся'`)).toHaveLength(1);

  // Уровень второй линии пространство агенту больше не открывает (ai_visible новой строки false); открывает признак.
  await pools.root.query(`update hdk_space_members set level = 4 where space_id = $1 and role = 'agent_l2'`, [secret]);
  expect(await getError(number)).toBe('not_found');
  await pools.root.query(`update hdk_spaces set ai_visible = true where space_id = $1`, [secret]);
  expect(await getError(number)).toBeNull();
  expect(await items()).toEqual(await allPublished());
  expect(await view(`select article_id from hda_agent_candidates`)).toEqual([{ article_id: moved.article_id }]);
});
