import { expect, test, vi } from 'vitest';
import { paletteResponse } from '@/app/api/agent/palette/http';
import { paletteKinds, type PaletteGroup } from '@/lib/palette';
import type { StaffContext } from '@/modules/hdu/api';
import { directoryOrgIds, paletteOrgScope } from '@/modules/hdu/core/directory-search';
import { foldText } from '@/lib/search-fold';

const mock = vi.hoisted(() => {
  const rows = Array.from({ length: 7 }, (_, i) => ({
    name: 'Касса', title: 'Касса', internalTitle: 'Касса', number: i + 1,
    orgName: 'Acme', role: 'admin', body: 'закрытые данные', answers: 'закрытые данные',
    space: { names: { uz: 'Savdo', ru: 'Продажи' } }, originalLocale: 'ru',
    startedOn: new Date('2026-06-30T11:10:00Z'), orgId: 'org-' + i, userId: 'user-' + i,
    contactId: 'contact-' + i, devTaskId: 'task-' + i, externalId: 'DEV-' + i,
  }));
  return {
    rows, contacts: vi.fn(async () => ({ contacts: rows, orgs: rows, more: false })),
    queue: vi.fn(async () => ({ items: rows })), people: vi.fn(async (_ctx: StaffContext, query: { original?: boolean }) => ({
      rows: query.original ? rows.slice(5) : rows, next: '30',
    })),
    directory: vi.fn(async (_actor: StaffContext['actor'], _purpose: string, specs: {perPage: number; page?: number; queryBy: string[]}[]) => ({
      kind: 'ids', results: specs.map(() => ({ hits: [], found: 750 })),
    })),
    limit: vi.fn(async () => ({ allowed: true, retryAfterSec: 0 })),
  };
});

vi.mock('@/env', () => ({ env: { HUB_URL: 'https://hub.test', BETTER_AUTH_SECRET: 'key-for-testing-only', SEARCH_EXTENDED_INDEX: 'on' } }));
vi.mock('@/modules/hdc/api', () => ({
  consumeRateLimit: mock.limit, isSameOriginJson: () => true,
  searchAs: mock.directory, foldText: (value: string) => foldText(value), mergeRanked: () => [],
  FOLD_WEIGHT: 0.7, SEARCH_TIMEOUT_MS: {directory: 100},
  rateKey: (scope: string, user: string) => scope + user, readLimited: (request: Request) => request.text(),
}));
vi.mock('@/modules/hdu/api', () => ({ HUMAN_STAFF_ROLES: ['agent_l1', 'product'] }));
vi.mock('@/modules/hdu/api/palette', async () => ({
  ...await import('@/modules/hdu/core/directory-search'), palettePeople: mock.people,
  paletteOrganizations: async (ctx: StaffContext, { q }: { q: string }) => {
    await directoryOrgIds(ctx.actor, q);
    return { rows: mock.rows };
  },
}));
vi.mock('@/modules/hdt/api', () => ({
  listQueue: async (ctx: StaffContext, { q }: { q: string }) => {
    await directoryOrgIds(ctx.actor, q);
    return mock.queue();
  },
}));
vi.mock('@/modules/hdt/api/contacts', () => ({ contactBoard: mock.contacts, isHdtError: () => false }));
vi.mock('@/modules/hdi/api/staff', () => ({ staffIdeaList: async () => ({ items: mock.rows }) }));
vi.mock('@/modules/hdk/api/kb-list', () => ({ listKbArticlesPage: async () => ({ rows: mock.rows }) }));
vi.mock('@/modules/hdp/api', () => ({ parseProblemRef: () => null, problemRef: (n: number) => 'KP-' + n }));
vi.mock('@/modules/hdp/api/problems', () => ({ listProblemsPage: async () => ({ items: mock.rows }) }));
vi.mock('@/modules/hdw/api/dev-tasks', () => ({ listDevTasks: async () => ({ items: mock.rows }) }));

const staff: StaffContext = {
  actor: { type: 'staff', staffRole: 'agent_l1', userId: 'employee' }, isLead: false, freshAuthAt: null,
  user: { id: 'employee', name: 'Оператор', email: '' },
};
const send = (changes: object = {}, ctx = staff) => paletteResponse(ctx, new Request('https://hub.test/api/agent/palette', {
  method: 'POST', body: JSON.stringify({ q: 'Касса', locale: 'uz', ...changes }),
}));
const groupsOf = async (response: Response): Promise<PaletteGroup[]> => {
  expect(response.status).toBe(200);
  return (await response.json()).groups;
};

test('очередь и организации делят один запрос только внутри своей палитры', async () => {
  mock.directory.mockClear();
  await Promise.all([send(), send(), send({}, { ...staff, actor: { ...staff.actor, userId: 'second' } })]);
  expect(mock.directory.mock.calls.map(([actor]) => actor.userId).sort()).toEqual(['employee', 'employee', 'second']);
});

test('другой актор, другой запрос и повтор после завершения запускают свои чтения', async () => {
  mock.directory.mockClear();
  const run = paletteOrgScope(staff.actor, 'Касса');
  const load = () => directoryOrgIds(staff.actor, 'Касса');
  await run(() => Promise.all([load(), load(), directoryOrgIds({ ...staff.actor }, 'Касса'), directoryOrgIds(staff.actor, 'Заказ')]));
  expect(mock.directory).toHaveBeenCalledTimes(3);
  await run(load);
  expect(mock.directory).toHaveBeenCalledTimes(4);
});

test('предварительный поиск организаций оставляет раскладки, отмечает неполный ответ во всех каналах', async () => {
  mock.directory.mockClear();
  expect(await directoryOrgIds(staff.actor, 'Касса')).toEqual({ ids: [], truncated: true });
  const specs = mock.directory.mock.calls[0]![2];
  expect(specs.map(s => s.queryBy[0])).toEqual(['name', 'name_fold', 'name_codes']);
  for (const spec of specs) {
    expect(spec.page).toBeUndefined();
    expect(spec.perPage).toBeLessThan(250);
  }
});

test('все восемь групп, локаль пространства, карточки и полные списки с областью и запросом', async () => {
  const groups = await groupsOf(await send());
  expect(groups.map(g => g.kind).sort()).toEqual([...paletteKinds].sort());
  expect(JSON.stringify(groups)).not.toContain('закрытые данные');
  expect(groups.every(g => g.items.length === 5 && g.more)).toBe(true);
  const by = Object.fromEntries(groups.map(g => [g.kind, g]));
  expect(by.articles.items[0]).toMatchObject({ href: '/agent/solutions/1', detail: 'Savdo' });
  expect(by.ideas.items[0].href).toBe('/agent/ideas/1');
  expect(by.problems.items[0].href).toBe('/agent/problems/1');
  expect(by.contacts.items[0].href).toBe('/agent/contacts?id=contact-0');
  expect(by.tasks.items[0].href).toBe('/agent/dev-tasks?task=task-0');
  expect(by.people.items[0].href).toBe('/agent/organizations/org-0/members/user-0');
  expect(by.people.href).toBeUndefined();
  const q = encodeURIComponent('Касса');
  expect(by.tickets.href).toBe('/agent/queues?queue=all&q=' + q);
  expect(by.contacts.href).toBe('/agent/contacts?search=' + q);
  expect(by.ideas.href).toBe('/agent/ideas?tab=all&q=' + q);
  expect(by.organizations.href).toBe('/agent/organizations?q=' + q);
});

test('номер до трёх цифр не ищется по тексту, запрос с личными данными не попадает в адреса', async () => {
  const short = await groupsOf(await send({ q: '2' }));
  expect(short.map(g => g.kind)).toEqual(['tickets','articles']);
  expect((await groupsOf(await send({q:'#7'}))).map(g => g.kind)).toEqual(['articles']);
  expect(short[0]!.items[0]!.href).toBe('/agent/tickets/SUP-2');
  for (const q of ['+998 (99) 444-00-22', 'user@acme.test']) {
    expect((await groupsOf(await send({ q }))).every(g => !g.href)).toBe(true);
  }
});

test('product не опрашивает контакты, при лимите группы не запускаются', async () => {
  mock.contacts.mockClear();
  const groups = await groupsOf(await send({}, { ...staff, actor: { ...staff.actor, staffRole: 'product' } }));
  expect(groups.some(g => g.kind === 'contacts')).toBe(false);
  expect(mock.contacts).not.toHaveBeenCalled();
  mock.queue.mockClear();
  mock.limit.mockResolvedValueOnce({ allowed: false, retryAfterSec: 7 });
  const response = await send();
  expect(response.status).toBe(429);
  expect(response.headers.get('retry-after')).toBe('7');
  expect(mock.queue).not.toHaveBeenCalled();
});

test('продолжение списка действует только для исходного запроса, сотрудника, группы и языка', async () => {
  const list = await groupsOf(await send({ page: { kind: 'people' } }));
  expect(list).toHaveLength(1);
  expect(list[0]!.items).toHaveLength(7);
  const page = { kind: 'people', after: list[0]!.next };
  expect(page.after).toBeTruthy();
  expect((await send({ page })).status).toBe(200);
  expect((await send({ page, q: 'test' })).status).toBe(400);
  expect((await send({ page, locale: 'en' })).status).toBe(400);
  expect((await send({ page: { ...page, kind: 'organizations' } })).status).toBe(400);
  mock.people.mockClear();
  for (const actor of [{ ...staff.actor, userId: 'second' }, { ...staff.actor, staffRole: 'product' }] as const) {
    const response = await send({ page }, { ...staff, actor });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({});
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  }
  expect(mock.people).not.toHaveBeenCalled();
});

test('исходный запрос уходит в источник до ограничения, смена режима сбрасывает продолжение', async () => {
  const preview = await groupsOf(await send({ original: true }));
  expect(preview.find(group => group.kind === 'people')?.items).toHaveLength(2);
  expect(preview.find(group => group.kind === 'tickets')).toMatchObject({ more: true });
  expect(preview.some(group => group.href)).toBe(false);
  const groups = await groupsOf(await send({ original: true, q: 'user@acme.test' }));
  expect(groups.some(group => group.href)).toBe(false);
  expect(JSON.stringify(groups)).not.toContain('@');
  const people = groups.find(group => group.kind === 'people')!;
  expect(people.items.map(item => item.href)).toEqual([
    '/agent/organizations/org-5/members/user-5', '/agent/organizations/org-6/members/user-6',
  ]);
  const [expanded] = await groupsOf(await send({ original: true, page: { kind: 'people' } }));
  const page = { kind: 'people', after: expanded!.next };
  expect(page.after).toBeTruthy();
  expect((await send({ original: true, page })).status).toBe(200);
  expect((await send({ page })).status).toBe(400);
  expect((await send({ original: 'true' })).status).toBe(400);
  const [regular] = await groupsOf(await send({ page: { kind: 'people' } }));
  expect((await send({ original: true, page: { ...page, after: regular!.next } })).status).toBe(400);
});
