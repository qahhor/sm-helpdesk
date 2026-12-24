import { beforeEach, expect, test } from 'vitest';
import { PERMISSIONS, type Permission } from '@/modules/hdc/pref';
import { HUMAN_STAFF_ROLES } from '@/modules/hdu/pref';
import { staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';

// Права держатся дважды: в коде и в политиках базы. Функции базы и перечень разрешений называют одни роли (план HDC2, 1.3).

const actors = new Map<string, Awaited<ReturnType<typeof staffWithRole>>>();
beforeEach(async () => {
  for (const role of HUMAN_STAFF_ROLES) actors.set(role, await staffWithRole(role));
});

const PAIRS: [string, Permission][] = [
  ['app.staff_can_write_tickets()', 'tickets.write'],
  ['app.hdp_can_write()', 'problems.write'],
  ['app.hdp_can_announce()', 'announcements.write'],
  ['app.kb_can_publish()', 'knowledge.publish'],
  ['app.ideas_can_moderate()', 'ideas.moderate'],
];

test('функции прав базы совпадают с перечнем разрешений', async () => {
  for (const [fn, permission] of PAIRS) {
    const allowed: string[] = [];
    for (const role of HUMAN_STAFF_ROLES) {
      const result = await asActor(pools.app, actors.get(role)!.actor, (client) => client.query(`select ${fn} as ok`));
      if (result.rows[0].ok) allowed.push(role);
    }
    expect(allowed.sort(), fn).toEqual([...PERMISSIONS[permission].roles].sort());
  }
});

test('настройки портала, журнал и организации база открывает тем же ролям', async () => {
  await pools.root.query(`insert into hdc_settings (code, value) values ('ideas.vote_mode', '"per_org"') on conflict do nothing`);
  await pools.root.query(`insert into hdc_audit_log (actor_type, action, object_type) values ('system', 'settings.changed', 'setting')`);
  const seen = async (table: string, where: string) => {
    const roles: string[] = [];
    for (const role of HUMAN_STAFF_ROLES) {
      const result = await asActor(pools.app, actors.get(role)!.actor, (client) => client.query(`select 1 from ${table} where ${where}`));
      if ((result.rowCount ?? 0) > 0) roles.push(role);
    }
    return roles.sort();
  };
  expect(await seen('hdc_settings', `code = 'ideas.vote_mode'`)).toEqual([...PERMISSIONS['settings.manage'].roles]);
  expect(await seen('hdc_audit_log', `action = 'settings.changed'`)).toEqual([...PERMISSIONS['audit.read'].roles]);
});
