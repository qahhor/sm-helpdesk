import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { DEFAULT_ROLE_LEVELS, defaultRoleLevels, K0_ROLE_LEVELS, KB_SPACE_ROLES, SPACE_CODES } from '@/modules/hdk/pref';

// Веха K2, задача 3 (ТЗ 18.5, строки 4229-4236; решение владельца 0220, пункт 2; решение 0211): уровни ролей по
// умолчанию по пространствам. Вариант Б: всё по таблице 18.5, но agent_l1 во "Внутреннем" остаётся автором (2).
// Миграция 0163 пишет те же числа в app.hdk_default_spaces() и меняет записи K0: код и база не расходятся.

const migration = readFileSync('drizzle/0163_hdk_role_levels.sql', 'utf8');
// Последнее определение app.hdk_default_spaces(): роль продаж читает все три пространства (EXT1-5, решение 0348).
const latest = readFileSync('drizzle/0328_hdt_sales_line.sql', 'utf8');

/** Тройки (пространство, роль, уровень) из VALUES миграции: в функции по умолчанию и в переходе от K0. */
function triples(text: string): string[] {
  return [...text.matchAll(/\('(help|clients|internal)', '(agent_l1|agent_l2|care|product|admin|sales)', (\d)\)/g)].map((m) => `${m[1]}.${m[2]}=${m[3]}`).sort();
}

test('DEFAULT_ROLE_LEVELS equals the values written by migrations 0163 and 0328', () => {
  const fromCode = SPACE_CODES.flatMap((space) => KB_SPACE_ROLES.map((role) => `${space}.${role}=${DEFAULT_ROLE_LEVELS[space][role]}`)).sort();
  const defaults = latest.slice(latest.indexOf('CREATE OR REPLACE FUNCTION app.hdk_default_spaces()'));
  expect(triples(defaults.slice(0, defaults.indexOf('$$;')))).toEqual(fromCode);
});

test('variant B of the owner: table 18.5, agent_l1 stays an author in Internal', () => {
  expect(DEFAULT_ROLE_LEVELS).toEqual({
    help: { agent_l1: 2, agent_l2: 3, care: 4, product: 3, admin: 5, sales: 1 },
    clients: { agent_l1: 2, agent_l2: 4, care: 4, product: 3, admin: 5, sales: 1 },
    internal: { agent_l1: 2, agent_l2: 4, care: 4, product: 1, admin: 5, sales: 1 },
  });
  // От K0 меняются ровно три записи: agent_l2 в Справке, product в Справке и "Для клиентов".
  const changed = SPACE_CODES.flatMap((space) => KB_SPACE_ROLES.filter((role) => DEFAULT_ROLE_LEVELS[space][role] !== K0_ROLE_LEVELS[role]).map((role) => `${space}.${role}`));
  expect(changed).toEqual(['help.agent_l2', 'help.product', 'clients.product']);
  // Миграция меняет запись только со значением K0 и только на значение 18.5.
  const moves = migration.slice(migration.indexOf('-- Переход от K0'), migration.indexOf('-- Конец перехода'));
  for (const item of changed) {
    const [space, role] = item.split('.') as [(typeof SPACE_CODES)[number], (typeof KB_SPACE_ROLES)[number]];
    expect(moves).toContain(`('${space}', '${role}', ${K0_ROLE_LEVELS[role]}, ${DEFAULT_ROLE_LEVELS[space][role]})`);
  }
});

test('a new space takes the default levels of the default space with the same audience', () => {
  expect(defaultRoleLevels('public')).toEqual(DEFAULT_ROLE_LEVELS.help);
  expect(defaultRoleLevels('clients')).toEqual(DEFAULT_ROLE_LEVELS.clients);
  expect(defaultRoleLevels('internal')).toEqual(DEFAULT_ROLE_LEVELS.internal);
});
