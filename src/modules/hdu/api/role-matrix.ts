import 'server-only';
import { type Permission, PERMISSIONS } from '@/modules/hdc/api';
import { HUMAN_STAFF_ROLES, type HumanStaffRole } from '../pref';

// Таблица "Что может каждая роль" на экране "Сотрудники" (аудит 06.12.2026, Н7, решение 0318). Строки строятся из
// перечня разрешений ядра (решение 0659), по которому проверяет код, поэтому таблица не расходится с правами. Подписи строк и значений в messages:
// agent.settings.staff.matrix.

/** yes: может; read: только читает; partial: часть раздела (подпись note); no: не может. */
export type RoleAccess = 'yes' | 'read' | 'partial' | 'no';
export type RoleMatrixRow = { key: string; access: Record<HumanStaffRole, RoleAccess>; note?: string };

/** Роль с правом: yes. Роль с меньшим правом того же раздела (less): partial. rest: что задано отдельно. */
const from = (permission: Permission, opts: { less?: Permission; rest?: Partial<Record<HumanStaffRole, RoleAccess>> } = {}): Record<HumanStaffRole, RoleAccess> => {
  const has = (key: Permission, role: HumanStaffRole) => (PERMISSIONS[key].roles as readonly string[]).includes(role);
  return Object.fromEntries(
    HUMAN_STAFF_ROLES.map((role) => [role, opts.rest?.[role] ?? (has(permission, role) ? 'yes' : opts.less && has(opts.less, role) ? 'partial' : 'no')]),
  ) as Record<HumanStaffRole, RoleAccess>;
};

export const ROLE_MATRIX: readonly RoleMatrixRow[] = [
  { key: 'tickets', access: from('tickets.write', { rest: { product: 'read' } }) },
  { key: 'development', access: from('tickets.develop') },
  { key: 'liveChat', access: from('chat.live') },
  { key: 'knowledge', access: from('knowledge.publish') },
  { key: 'problems', access: from('problems.write') },
  { key: 'announcements', access: from('announcements.write') },
  { key: 'ideas', access: from('ideas.moderate') },
  { key: 'code', access: from('code.read') },
  { key: 'organizations', access: from('organizations.manage') },
  { key: 'metrics', access: from('metrics.breakdown'), note: 'leads' },
  // Раздел "Настройки" открыт администратору и Customer Care (settings/layout.tsx), у care в нём только "Каналы".
  { key: 'settings', access: from('settings.manage', { less: 'settings.channels' }), note: 'channelsOnly' },
  // Сотрудники и приглашения (api/staff-manage.ts, adminOf): только администратор.
  { key: 'staff', access: from('staff.manage') },
];
