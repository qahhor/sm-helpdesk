import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { AUDIT_ACTIONS } from '@/audit-registry';
import { MODULE_RATE_RULES, RATE_RULES } from '../helpers/rate-rules';

// Перечни, которые модули описывают сами, а портал собирает (план HDC2, 2.3; решение 0672). Снимок сделан до переноса
// из ядра: случайно потерянное действие журнала или изменённый предел частоты виден сразу. Новое действие или предел
// меняют снимок намеренно (vitest -u).

test('действия журнала аудита: полный перечень', () => {
  expect([...AUDIT_ACTIONS].sort()).toMatchSnapshot();
});

test('пределы частоты: имена и значения', () => {
  const rules = Object.fromEntries(Object.entries(RATE_RULES).sort(([a], [b]) => (a < b ? -1 : 1)));
  expect(rules).toMatchSnapshot();
});

const MODULES = readdirSync('src/modules');
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
const has = (owner: string, file: string) => readdirSync(`src/modules/${owner}/api`).includes(file);

test('перечни каждого модуля собраны, повторов имён нет', () => {
  const registry = readFileSync('src/audit-registry.ts', 'utf8');
  for (const owner of MODULES.filter((name) => has(name, 'audit-actions.ts'))) expect(registry).toContain(`...${owner.toUpperCase()}_AUDIT_ACTIONS,`);
  expect(new Set(AUDIT_ACTIONS).size).toBe(AUDIT_ACTIONS.length);
  expect(Object.keys(MODULE_RATE_RULES).sort()).toEqual(MODULES.filter((name) => has(name, 'rate-rules.ts')).sort());
  expect(Object.keys(RATE_RULES).length).toBe(Object.values(MODULE_RATE_RULES).reduce((sum, rules) => sum + Object.keys(rules).length, 0));
});

/** Итог писали только миграции 0163 и 0170: кода у этих действий нет. */
const BY_MIGRATION = ['kb.role_levels_migrated', 'kb.source_rights_migrated'];

test('действие журнала описано в модуле, который его пишет', () => {
  const foreign: string[] = [];
  const codeOf = new Map(
    MODULES.map((name) => [name, sources(`src/modules/${name}`).filter((path) => !path.endsWith('audit-actions.ts')).map((path) => readFileSync(path, 'utf8')).join('\n')]),
  );
  const writers = (action: string) => MODULES.filter((name) => codeOf.get(name)!.includes(`'${action}'`));
  for (const owner of MODULES) {
    if (!has(owner, 'audit-actions.ts')) continue;
    const list = [...readFileSync(`src/modules/${owner}/api/audit-actions.ts`, 'utf8').matchAll(/^ {2}'([a-z]+\.[a-z_]+)',$/gm)].map((m) => m[1]!);
    expect(list.length, owner).toBeGreaterThan(0);
    for (const action of list) {
      const by = writers(action);
      // Общее действие, которое пишут несколько модулей (замена ключа шифрования), описывает ядро.
      const ok = by.includes(owner) || BY_MIGRATION.includes(action) || (owner === 'hdc' && by.length > 1);
      if (!ok) foreign.push(`${owner}: ${action}`);
    }
  }
  expect(foreign).toEqual([]);
});
