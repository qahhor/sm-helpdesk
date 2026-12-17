import { afterEach, beforeEach, expect, test } from 'vitest';
import { setLogSinkForTests } from '@/lib/log';
import { handleMcpRequest } from '@/modules/hda/api/agent';
import { AGENT_READ_TOOLS } from '@/modules/hda/pref';
import { saveSpace, saveSpaceSettings, spaceDetail } from '@/modules/hdk/api/spaces';
import { createMcpClient } from '../helpers/mcp-client';
import { seedAgentToken } from './helpers/agent';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { seedEverything } from './isolation/seed-everything';

// Веха K2, задача 3 (KB-43, ТЗ 18.5; решения 5, 15 и 16 плана K2, решение 0200, п. 2; решение 0211): правило
// согласования, "открыто AI-сотруднику" и срок актуальности пространства. Меняет управляющий (уровень 5) со свежим
// входом, каждое изменение пишет журнал той же транзакцией. AI-сотрудник видит статьи только пространств с ai_visible.

beforeEach(() => setLogSinkForTests(() => undefined));
afterEach(() => setLogSinkForTests(null));

const audit = (action: string) => pools.root.query(`select actor_id, object_id, diff from hdc_audit_log where action = $1 order by created_on`, [action]).then((r) => r.rows);
const space = (code: string) =>
  pools.root.query(`select space_id, approval_policy, ai_visible, review_period_days from hdk_spaces where code = $1`, [code]).then((r) => r.rows[0] as { space_id: string; approval_policy: unknown; ai_visible: boolean; review_period_days: number | null });

// План HDK2, К22: одиночные savePolicy, setAiVisible и setReviewPeriod сняты, экран сохраняет форму правила целиком.
// Помощники теста меняют одну настройку формы, остальные берут текущими.
type Ctx = Parameters<typeof saveSpaceSettings>[0];
async function current(code: string) {
  const row = await space(code);
  const policy = row.approval_policy as { steps: number; self_publish: boolean; final_roles?: string[]; notify_email?: boolean };
  return {
    policy: { steps: policy.steps, selfPublish: policy.self_publish, finalRoles: policy.final_roles ?? [], notifyEmail: policy.notify_email === true },
    aiVisible: row.ai_visible,
    reviewPeriodDays: row.review_period_days,
  };
}
const savePolicy = async (ctx: Ctx, { code, ...policy }: { code: string } & Record<string, unknown>) => saveSpaceSettings(ctx, { ...(await current(code)), code, policy });
const setAiVisible = async (ctx: Ctx, { code, visible }: { code: string; visible: unknown }) => saveSpaceSettings(ctx, { ...(await current(code)), code, aiVisible: visible });
const setReviewPeriod = async (ctx: Ctx, { code, days }: { code: string; days: unknown }) => saveSpaceSettings(ctx, { ...(await current(code)), code, reviewPeriodDays: days });

async function agent() {
  const token = await seedAgentToken({ tools: AGENT_READ_TOOLS.filter((tool) => tool !== 'signature_spikes') });
  const client = createMcpClient({ token: token.value, ip: '10.0.3.12', send: (request) => handleMcpRequest(request) });
  const items = async () => {
    const result = (await client.callTool('search_solutions', {})) as { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> };
    if (result.isError) throw new Error(result.content[0]!.text);
    return (result.structuredContent!.items as { number: number; audience: string }[]).map((item) => `${item.number}:${item.audience}`).sort();
  };
  const spaces = async () => (await asActor(pools.app, token.actor, (c) => c.query(`select app.agent_kb_spaces() as ids`))).rows[0].ids as string[];
  return { items, spaces };
}

const allPublished = async () =>
  (await pools.root.query(`select article_number, audience from hdk_published`)).rows.map((r) => `${Number(r.article_number)}:${r.audience}`).sort();

test('manager changes the approval policy with a fresh sign-in and an audit row', async () => {
  const admin = await staffWithRole('admin');
  const ctx = staffCtx(admin);
  await savePolicy(ctx, { code: 'clients', steps: 2, selfPublish: false, finalRoles: ['care', 'admin'], notifyEmail: true });
  expect((await space('clients')).approval_policy).toEqual({ steps: 2, self_publish: false, final_roles: ['care', 'admin'], notify_email: true });
  // Пустой список ролей снимает условие последнего шага; письма выключены.
  await savePolicy(ctx, { code: 'clients', steps: 1, selfPublish: true, finalRoles: [], notifyEmail: false });
  expect((await space('clients')).approval_policy).toEqual({ steps: 1, self_publish: true });
  expect((await audit('kb.policy_changed')).map((r) => [r.actor_id, r.diff])).toEqual([
    [admin.userId, { code: 'clients', from: { steps: 1, self_publish: true }, to: { steps: 2, self_publish: false, final_roles: ['care', 'admin'], notify_email: true } }],
    [admin.userId, { code: 'clients', from: { steps: 2, self_publish: false, final_roles: ['care', 'admin'], notify_email: true }, to: { steps: 1, self_publish: true } }],
  ]);
  expect((await spaceDetail(ctx, { code: 'clients' }))!.approvalPolicy).toEqual({ steps: 1, selfPublish: true, finalRoles: [], notifyEmail: false });

  // Без свежего входа, без уровня 5, с неверным правилом: отказ, правило и журнал прежние.
  const stale = { ...ctx, freshAuthAt: new Date(Date.now() - 901e3) };
  await expect(savePolicy(stale, { code: 'clients', steps: 3, selfPublish: false, finalRoles: [], notifyEmail: false })).rejects.toMatchObject({ code: 'stale_session' });
  const care = await staffWithRole('care');
  await expect(savePolicy(staffCtx(care), { code: 'clients', steps: 3, selfPublish: false, finalRoles: [], notifyEmail: false })).rejects.toMatchObject({ code: 'forbidden' });
  for (const bad of [{ steps: 4 }, { steps: 0 }, { finalRoles: ['agent_bot'] }, { finalRoles: ['care', 'care'] }])
    await expect(savePolicy(ctx, { code: 'clients', steps: 1, selfPublish: true, finalRoles: [], notifyEmail: false, ...bad }), JSON.stringify(bad)).rejects.toMatchObject({ code: 'invalid_input' });
  expect((await space('clients')).approval_policy).toEqual({ steps: 1, self_publish: true });
  expect(await audit('kb.policy_changed')).toHaveLength(2);

  // Управляющий пространства по личному уровню 5, не администратор портала, тоже меняет правило.
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 5)`, [(await space('clients')).space_id, care.userId]);
  await savePolicy(staffCtx(care), { code: 'clients', steps: 2, selfPublish: false, finalRoles: [], notifyEmail: false });
  expect((await space('clients')).approval_policy).toEqual({ steps: 2, self_publish: false });
  // Управляющий одного пространства правило другого не меняет.
  await expect(savePolicy(staffCtx(care), { code: 'internal', steps: 2, selfPublish: false, finalRoles: [], notifyEmail: false })).rejects.toMatchObject({ code: 'forbidden' });
});

test('Help keeps the default policy of plan K2: two steps, Customer Care approves', async () => {
  expect((await space('help')).approval_policy).toEqual({ steps: 2, self_publish: false, final_roles: ['care'] });
});

test('review period of a space: 30..730 days or empty, manager with a fresh sign-in, audit row', async () => {
  const admin = await staffWithRole('admin');
  const ctx = staffCtx(admin);
  for (const code of ['help', 'clients', 'internal']) expect((await space(code)).review_period_days).toBe(180);
  await setReviewPeriod(ctx, { code: 'internal', days: 90 });
  await setReviewPeriod(ctx, { code: 'internal', days: null });
  expect((await space('internal')).review_period_days).toBeNull();
  expect((await audit('kb.review_period_changed')).map((r) => r.diff)).toEqual([
    { code: 'internal', from: 180, to: 90 },
    { code: 'internal', from: 90, to: null },
  ]);
  expect((await spaceDetail(ctx, { code: 'internal' }))!.reviewPeriodDays).toBeNull();
  for (const days of [29, 731]) await expect(setReviewPeriod(ctx, { code: 'internal', days })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(setReviewPeriod({ ...ctx, freshAuthAt: new Date(Date.now() - 901e3) }, { code: 'internal', days: 60 })).rejects.toMatchObject({ code: 'stale_session' });
  await expect(setReviewPeriod(staffCtx(await staffWithRole('care')), { code: 'internal', days: 60 })).rejects.toMatchObject({ code: 'forbidden' });
  // База сама не пускает срок вне 30..730 и запись без уровня 5.
  await expect(pools.root.query(`update hdk_spaces set review_period_days = 10 where code = 'internal'`)).rejects.toThrow(/hdk_spaces_c5/);
  const care = (await staffWithRole('care')).actor;
  expect((await asActor(pools.app, care, (c) => c.query(`update hdk_spaces set review_period_days = 60, ai_visible = false where code = 'internal'`))).rowCount).toBe(0);
});

test('ai_visible false closes the space to the MCP agent', async () => {
  await seedEverything();
  const admin = await staffWithRole('admin');
  const ctx = staffCtx(admin);
  const { items } = await agent();
  const all = await allPublished();
  expect(all.some((item) => item.endsWith(':clients'))).toBe(true);
  expect(await items()).toEqual(all);

  await setAiVisible(ctx, { code: 'clients', visible: false });
  expect((await space('clients')).ai_visible).toBe(false);
  expect(await items()).toEqual(all.filter((item) => !item.endsWith(':clients')));
  expect((await spaceDetail(ctx, { code: 'clients' }))!.aiVisible).toBe(false);
  // Признак не зависит от уровня второй линии: уровень 0 у agent_l2 агенту пространство не закрывает, признак открывает.
  await pools.root.query(`update hdk_space_members set level = 0 where role = 'agent_l2' and space_id = $1`, [(await space('clients')).space_id]);
  await setAiVisible(ctx, { code: 'clients', visible: true });
  expect(await items()).toEqual(all);
  expect((await audit('kb.ai_visibility_changed')).map((r) => [r.actor_id, r.diff])).toEqual([
    [admin.userId, { code: 'clients', from: true, to: false }],
    [admin.userId, { code: 'clients', from: false, to: true }],
  ]);
  await expect(setAiVisible({ ...ctx, freshAuthAt: new Date(Date.now() - 901e3) }, { code: 'clients', visible: false })).rejects.toMatchObject({ code: 'stale_session' });
  // Публикующий (уровень 4), не управляющий: нет прав.
  await expect(setAiVisible(staffCtx(await staffWithRole('care')), { code: 'clients', visible: false })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(setAiVisible(ctx, { code: 'clients', visible: 'no' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('new space is closed to the agent by default', async () => {
  await seedEverything();
  const ctx = staffCtx(await staffWithRole('admin'));
  const { items, spaces } = await agent();
  const created = await saveSpace(ctx, { code: 'partners', names: { ru: 'Партнёры' }, maxAudience: 'clients' });
  expect((await space('partners')).ai_visible).toBe(false);
  expect(await spaces()).not.toContain(created.spaceId);
  const moved = (await pools.root.query(`select article_id, number from hdk_articles where audience = 'clients' limit 1`)).rows[0];
  await pools.root.query(`update hdk_articles set space_id = $2 where article_id = $1`, [moved.article_id, created.spaceId]);
  expect(await items()).not.toContain(`${Number(moved.number)}:clients`);
  await setAiVisible(ctx, { code: 'partners', visible: true });
  expect(await items()).toContain(`${Number(moved.number)}:clients`);
});

test('default spaces stay visible to the agent after migration', async () => {
  await seedEverything();
  const { items, spaces } = await agent();
  for (const code of ['help', 'clients', 'internal']) expect((await space(code)).ai_visible).toBe(true);
  expect((await spaces()).sort()).toEqual((await pools.root.query(`select space_id from hdk_spaces where is_default order by space_id`)).rows.map((r) => r.space_id));
  expect(await items()).toEqual(await allPublished());
});

// Общая форма настроек пространства (разбор модуля hdk, план MR2, пункт Д): одно сохранение меняет правило, доступ
// AI-сотрудника и срок актуальности; журнал по каждой изменённой настройке, неизменённая не пишется.
test('space settings form saves policy, AI visibility and review period at once, audit only for changed ones', async () => {
  const admin = await staffWithRole('admin');
  const ctx = staffCtx(admin);
  const before = await space('clients');
  const form = { code: 'clients', policy: { steps: 2, selfPublish: false, finalRoles: ['care'], notifyEmail: false }, aiVisible: !before.ai_visible, reviewPeriodDays: 120 };
  await saveSpaceSettings(ctx, form);
  const after = await space('clients');
  expect(after.approval_policy).toEqual({ steps: 2, self_publish: false, final_roles: ['care'] });
  expect(after.ai_visible).toBe(!before.ai_visible);
  expect(after.review_period_days).toBe(120);
  const counts = async () =>
    Promise.all(['kb.policy_changed', 'kb.ai_visibility_changed', 'kb.review_period_changed'].map(async (action) => (await audit(action)).length));
  expect(await counts()).toEqual([1, 1, 1]);
  // Та же форма ещё раз: ничего не изменилось, журнал прежний.
  await saveSpaceSettings(ctx, form);
  expect(await counts()).toEqual([1, 1, 1]);
  // Только срок: одна новая строка журнала.
  await saveSpaceSettings(ctx, { ...form, reviewPeriodDays: null });
  expect(await counts()).toEqual([1, 1, 2]);
  // Без уровня 5 и с неверной формой: отказ, настройки прежние.
  await expect(saveSpaceSettings(staffCtx(await staffWithRole('care')), form)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(saveSpaceSettings(ctx, { ...form, reviewPeriodDays: 5 })).rejects.toMatchObject({ code: 'invalid_input' });
  expect((await space('clients')).review_period_days).toBeNull();
});
