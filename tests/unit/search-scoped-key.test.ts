import { expect, test } from 'vitest';
import type { ClientActor, StaffActor } from '@/db/with-actor';
import { generateScopedKey, isScopedKey, SCOPED_KEY_TTL_SEC, scopeFor } from '@/modules/hdc/search/scoped-key';

// Ключ с областью (план W6, решение 2; документация Typesense 30.2, api/api-keys): HMAC-SHA256 от вложенных параметров
// ключом поиска, первые 4 знака ключа и сами параметры, всё в base64.

const client: ClientActor = { type: 'client', userId: '00000000-0000-7000-8000-000000000001', orgId: '00000000-0000-7000-8000-0000000000a1', orgRole: 'client_user' };
const staff: StaffActor = { type: 'staff', userId: '00000000-0000-7000-8000-000000000002', staffRole: 'agent_l1' };
const keys = { client: 'client-parent-search-key-0000000001', staff: 'staff-parent-search-key-00000000002' };
const now = new Date('2026-11-26T10:00:00Z');

/** Вложенные параметры ключа: после подписи (44 знака) и первых 4 знаков ключа. */
function embedded(value: string): Record<string, unknown> {
  const raw = Buffer.from(value, 'base64').toString('utf8');
  return JSON.parse(raw.slice(48)) as Record<string, unknown>;
}

test('совпадает с примером документации api/api-keys', () => {
  expect(generateScopedKey('RN23GFr1s6jQ9kgSNg2O7fYcAUXU7127', { filter_by: 'company_id:124', expires_at: 1906054106 })).toBe(
    'OW9DYWZGS1Q1RGdSbmo0S1QrOWxhbk9PL2kxbTU1eXA3bCthdmE5eXJKRT1STjIzeyJmaWx0ZXJfYnkiOiJjb21wYW55X2lkOjEyNCIsImV4cGlyZXNfYXQiOjE5MDYwNTQxMDZ9',
  );
});

test('клиент: организация из актора, обязательные параметры и срок 60 секунд всегда', () => {
  const scope = scopeFor(client, 'tickets', keys, now);
  expect(isScopedKey(scope)).toBe(true);
  expect(scope.collections).toEqual(['tickets']);
  const params = embedded(scope.value);
  expect(params).toEqual({
    filter_by: `org_id:=${client.orgId} && (visibility:=org || author_id:=${client.userId})`,
    include_fields: 'id',
    highlight_fields: 'none',
    use_cache: false,
    filter_curated_hits: true,
    expires_at: Math.floor(now.getTime() / 1000) + SCOPED_KEY_TTL_SEC,
  });
  expect(SCOPED_KEY_TTL_SEC).toBe(60);
  // Подписан ключом клиента, а не сотрудника.
  expect(Buffer.from(scope.value, 'base64').toString('utf8').slice(44, 48)).toBe(keys.client.slice(0, 4));
});

test('администратор клиента видит и личные обращения своей организации, как в политике RLS', () => {
  expect(embedded(scopeFor({ ...client, orgRole: 'client_admin' }, 'tickets', keys, now).value).filter_by).toBe(`org_id:=${client.orgId}`);
});

test('SRCH1: новый ключ проверяет организацию и в ветви автора, право администратора и сотрудника не меняется', () => {
  const filter = (actor: ClientActor | StaffActor, extendedIndex: boolean) =>
    embedded(scopeFor(actor, 'tickets', keys, now, { extendedIndex }).value).filter_by;
  expect(filter(client, true)).toBe(`org_id:=${client.orgId} && (org_visibility:=o000000000000700080000000000000a1 || author_id:=${client.userId})`);
  expect(filter(client, false)).toBe(`org_id:=${client.orgId} && (visibility:=org || author_id:=${client.userId})`);
  expect(filter({ ...client, orgRole: 'client_admin' }, true)).toBe(`org_id:=${client.orgId}`);
  expect(filter(staff, true)).toBeUndefined();
});

test('решения: клиенту public и clients (веха K0, решение владельца 0188), сотруднику clients и internal', () => {
  expect(embedded(scopeFor(client, 'solutions', keys, now).value).filter_by).toBe('audience:=[public,clients]');
  expect(embedded(scopeFor(staff, 'solutions', keys, now).value).filter_by).toBe('audience:=[clients,internal]');
  expect(Buffer.from(scopeFor(staff, 'solutions', keys, now).value, 'base64').toString('utf8').slice(44, 48)).toBe(keys.staff.slice(0, 4));
});

test('сотрудник ищет обращения и переписку; клиенту переписка и справочники недоступны', () => {
  const scope = scopeFor(staff, 'tickets', keys, now);
  expect(scope.collections).toEqual(['tickets', 'ticket_texts']);
  expect(embedded(scope.value).filter_by).toBeUndefined();
  expect(scopeFor(staff, 'directory', keys, now).collections).toEqual(['orgs', 'people']);
  expect(() => scopeFor(client, 'directory', keys, now)).toThrow();
});

test('идеи: только опубликованные статусы, для всех', () => {
  expect(embedded(scopeFor(client, 'ideas', keys, now).value).filter_by).toBe('status:!=[pending_review,declined,merged]');
  expect(embedded(scopeFor(staff, 'ideas', keys, now).value).filter_by).toBe('status:!=[pending_review,declined,merged]');
});

test('без ключа области нет; AI-сотрудник и система ключа не получают', () => {
  expect(() => scopeFor(client, 'tickets', { client: '', staff: keys.staff }, now)).toThrow();
  expect(() => scopeFor({ type: 'agent', tokenId: 't', userId: 'u', tools: [], ticketId: null } as never, 'tickets', keys, now)).toThrow();
  expect(() => scopeFor({ type: 'system', job: 'x' } as never, 'tickets', keys, now)).toThrow();
  // Строка, похожая на ключ, ключом области не считается: функция вызова её не примет.
  expect(isScopedKey({ value: 'abc', purpose: 'tickets', collections: ['tickets'] })).toBe(false);
});

// --- Веха K4, поток А, задача 2: поиск по справке (цель kb), ключ посетителя и пространства сотрудника ---

const SPACE_A = '00000000-0000-7000-8000-0000000000c1';
const SPACE_B = '00000000-0000-7000-8000-0000000000c2';
// В коде портала актора посетителя строит только src/modules/hdk/api/public.ts.
const visitor = { type: 'public' } as const;

test('справка, посетитель: только статьи для всех, ключ от родительского ключа клиента', () => {
  const scope = scopeFor(visitor, 'kb', keys, now);
  expect(isScopedKey(scope)).toBe(true);
  expect(scope.collections).toEqual(['solutions']);
  expect(embedded(scope.value)).toEqual({
    filter_by: 'audience:=public',
    include_fields: 'id',
    highlight_fields: 'none',
    use_cache: false,
    filter_curated_hits: true,
    expires_at: Math.floor(now.getTime() / 1000) + SCOPED_KEY_TTL_SEC,
  });
  expect(Buffer.from(scope.value, 'base64').toString('utf8').slice(44, 48)).toBe(keys.client.slice(0, 4));
});

test('посетитель получает ключ только для справки: обращения, решения подсказки, идеи и справочники ему закрыты', () => {
  for (const purpose of ['tickets', 'solutions', 'ideas', 'directory'] as const) expect(() => scopeFor(visitor, purpose, keys, now), purpose).toThrow();
});

test('справка, клиент: статьи для всех и для клиентов, пространства клиенту не задаются', () => {
  expect(embedded(scopeFor(client, 'kb', keys, now).value).filter_by).toBe('audience:=[public,clients]');
  expect(embedded(scopeFor(client, 'kb', keys, now, { spaceIds: [SPACE_A] }).value).filter_by).toBe('audience:=[public,clients]');
});

test('справка, сотрудник: фильтр пространств с уровнем не ниже 1, любая аудитория', () => {
  expect(embedded(scopeFor(staff, 'kb', keys, now, { spaceIds: [SPACE_A, SPACE_B] }).value).filter_by).toBe(`space_id:=[${SPACE_A},${SPACE_B}]`);
  // Подсказка и связанные решения (цель solutions): прежний отбор аудитории плюс пространства.
  expect(embedded(scopeFor(staff, 'solutions', keys, now, { spaceIds: [SPACE_A] }).value).filter_by).toBe(`audience:=[clients,internal] && space_id:=[${SPACE_A}]`);
});

test('пустой список пространств и список без пространств дают пустую выдачу, а не выдачу без фильтра', () => {
  const none = 'space_id:=[00000000-0000-0000-0000-000000000000]';
  expect(embedded(scopeFor(staff, 'kb', keys, now, { spaceIds: [] }).value).filter_by).toBe(none);
  expect(embedded(scopeFor(staff, 'kb', keys, now).value).filter_by).toBe(none);
  expect(embedded(scopeFor(staff, 'solutions', keys, now, { spaceIds: [] }).value).filter_by).toBe(`audience:=[clients,internal] && ${none}`);
});

test('пространство не похоже на идентификатор: ключ не выдаётся', () => {
  expect(() => scopeFor(staff, 'kb', keys, now, { spaceIds: ['x] || audience:=[internal'] })).toThrow();
});
