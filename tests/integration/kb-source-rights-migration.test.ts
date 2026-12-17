import { cpSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';

// Тест сносит схему и прогоняет все миграции заново: под нагрузкой 30 секунд не хватало (решение 0572).
vi.setConfig({ testTimeout: 120_000 });
import { migrate } from '../../scripts/db/migrate.mjs';
import { staffWithRole } from './helpers/auth';
import { asActor, dropMigratedObjects, pools } from './helpers/db';
import { spaceId } from './helpers/kb-flow';

// Волна W15, строка A1.1 (решения 0221 и 0224): миграция 0170 переводит политики сигнатур ошибок и очереди кандидатов
// с роли на уровень в пространстве и пишет строку журнала о смене прав от системы. Временная политика записи журнала
// создаётся и снимается в той же транзакции: набор политик журнала до и после одинаковый (как 0163, решение 0221).

const upTo = async (prefix: string): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-migrations-'));
  for (const name of readdirSync('drizzle').filter((file) => file.endsWith('.sql') && file < prefix)) cpSync(join('drizzle', name), join(dir, name));
  await migrate({ dir });
};
const policies = (table: string) =>
  pools.root
    .query(
      `select polname, polcmd, polpermissive, polroles::regrole[]::text, pg_get_expr(polqual, polrelid) as q, pg_get_expr(polwithcheck, polrelid) as c from pg_policy where polrelid = $1::regclass order by polname`,
      [table],
    )
    .then((r) => r.rows);
const TABLES = ['hdk_error_signatures', 'hda_solution_candidates', 'hda_candidate_sources'] as const;
// и удаление со строками обращений по сроку хранения (миграция 0506, решение 0511).
const LATER_POLICIES = new Set(['hda_solution_candidates_system_delete_decided', 'hda_candidate_sources_system_delete', 'hda_candidate_sources_retention_delete', 'hda_candidate_sources_retention_select']);

// Свой предел: под нагрузкой полного прогона 21 с при пределе набора 30 с (план AU2, И3-4).
test('migration 0170 moves signature and candidate policies from the role to the space level and writes an audit row', async () => {
  await dropMigratedObjects();
  await upTo('0170');
  const auditPolicies = await policies('hdc_audit_log');
  const before = Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, await policies(t)] as const)));

  await migrate();

  const summary = (await pools.root.query(`select actor_type, actor_id, object_type, diff from hdc_audit_log where action = 'kb.source_rights_migrated'`)).rows;
  expect(summary).toEqual([{ actor_type: 'system', actor_id: null, object_type: 'kb_space', diff: { migration: '0170', decision: '0221', from: 'role', to: 'space_level', level: 3 } }]);
  expect(await policies('hdc_audit_log')).toEqual(auditPolicies);
  expect((await pools.root.query(`select polname from pg_policy where polname like '%owner_migrate'`)).rows).toEqual([]);
  // Имена, действия, роли базы и вид (разрешающая или ограничивающая) политик прежние: меняются только условия шести
  // политик сотрудника, и в них больше нет голой проверки роли.
  for (const table of TABLES) {
    // Политики, добавленные позже 0170 своими миграциями: удаление системой по сроку (миграция 0340, решение 0360).
    const after = (await policies(table)).filter((p) => !LATER_POLICIES.has(p.polname));
    const shape = (list: Awaited<ReturnType<typeof policies>>) => list.map((p) => [p.polname, p.polcmd, p.polpermissive, p.polroles]);
    expect(shape(after), table).toEqual(shape(before[table]!));
    const changed = after.filter((p, i) => p.q !== before[table]![i].q || p.c !== before[table]![i].c).map((p) => p.polname);
    expect(changed, table).toEqual(after.map((p) => p.polname).filter((name) => /_writer_/.test(name)));
    for (const p of after.filter((x) => /_writer_/.test(x.polname))) expect(`${p.q} ${p.c}`, p.polname).not.toMatch(/kb_can_write\(\)/);
  }
  expect((await pools.root.query(`select relforcerowsecurity from pg_class where relname = any ($1)`, [[...TABLES, 'hdc_audit_log']])).rows.every((r) => r.relforcerowsecurity)).toBe(true);
  // Уровень в пространстве отвечает одной функцией и коду, и политикам.
  const product = await staffWithRole('product');
  const [clients, internal] = [await spaceId('clients'), await spaceId('internal')];
  const answers = (await asActor(pools.app, product.actor, (c) => c.query(`select app.kb_can_bind($1::uuid) as clients, app.kb_can_bind($2::uuid) as internal`, [clients, internal]))).rows;
  expect(answers).toEqual([{ clients: true, internal: false }]);
}, 120_000);
