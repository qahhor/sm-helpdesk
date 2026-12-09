import { expect, test } from 'vitest';
import { CODE_READER_ROLES } from '@/modules/hda/pref';
import { IDEA_MODERATOR_ROLES } from '@/modules/hdi/pref';
import { KB_PUBLISHER_ROLES } from '@/modules/hdk/pref';
import { ANNOUNCEMENT_WRITER_ROLES, PROBLEM_WRITER_ROLES } from '@/modules/hdp/pref';
import { DEVELOPMENT_ROLES, LIVE_CHAT_ROLES, METRICS_BREAKDOWN_ROLES, STAFF_WRITE_ROLES } from '@/modules/hdt/pref';
import { ROLE_MATRIX } from '@/modules/hdu/api/role-matrix';
import { HUMAN_STAFF_ROLES, ORG_MANAGER_ROLES } from '@/modules/hdu/pref';

// Таблица "Что может каждая роль" (аудит 06.12.2026, Н7, решение 0318): строится из тех же перечней, по которым
// проверяет код, поэтому с правами не расходится.

const allowed = (key: string) =>
  HUMAN_STAFF_ROLES.filter((role) => {
    const row = ROLE_MATRIX.find((r) => r.key === key);
    if (!row) throw new Error(`Нет строки ${key}`);
    return row.access[role] !== 'no';
  });

test('у каждой строки значение для каждой роли-человека, ключи строк не повторяются', () => {
  expect(new Set(ROLE_MATRIX.map((r) => r.key)).size).toBe(ROLE_MATRIX.length);
  for (const row of ROLE_MATRIX) expect(Object.keys(row.access).sort()).toEqual([...HUMAN_STAFF_ROLES].sort());
});

test('строки совпадают с перечнями кода', () => {
  const sorted = (list: readonly string[]) => [...list].sort();
  expect(sorted(allowed('tickets'))).toEqual(sorted([...STAFF_WRITE_ROLES, 'product']));
  expect(ROLE_MATRIX.find((r) => r.key === 'tickets')?.access.product).toBe('read');
  expect(sorted(allowed('development'))).toEqual(sorted(DEVELOPMENT_ROLES));
  expect(sorted(allowed('liveChat'))).toEqual(sorted(LIVE_CHAT_ROLES));
  expect(sorted(allowed('knowledge'))).toEqual(sorted(KB_PUBLISHER_ROLES));
  expect(sorted(allowed('problems'))).toEqual(sorted(PROBLEM_WRITER_ROLES));
  expect(sorted(allowed('announcements'))).toEqual(sorted(ANNOUNCEMENT_WRITER_ROLES));
  expect(sorted(allowed('ideas'))).toEqual(sorted(IDEA_MODERATOR_ROLES));
  expect(sorted(allowed('code'))).toEqual(sorted(CODE_READER_ROLES));
  expect(sorted(allowed('organizations'))).toEqual(sorted(ORG_MANAGER_ROLES));
  expect(sorted(allowed('metrics'))).toEqual(sorted(METRICS_BREAKDOWN_ROLES));
  // Настройки: администратор все, Customer Care только "Каналы"; сотрудники и приглашения только администратор.
  expect(ROLE_MATRIX.find((r) => r.key === 'settings')?.access).toMatchObject({ admin: 'yes', care: 'partial', agent_l1: 'no', agent_l2: 'no', product: 'no' });
  expect(allowed('staff')).toEqual(['admin']);
});
