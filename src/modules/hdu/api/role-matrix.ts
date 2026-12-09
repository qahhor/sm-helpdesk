import 'server-only';
import { CODE_READER_ROLES } from '@/modules/hda/pref';
import { IDEA_MODERATOR_ROLES } from '@/modules/hdi/pref';
import { KB_PUBLISHER_ROLES } from '@/modules/hdk/pref';
import { ANNOUNCEMENT_WRITER_ROLES, PROBLEM_WRITER_ROLES } from '@/modules/hdp/pref';
import { DEVELOPMENT_ROLES, LIVE_CHAT_ROLES, METRICS_BREAKDOWN_ROLES, STAFF_WRITE_ROLES } from '@/modules/hdt/pref';
import { HUMAN_STAFF_ROLES, type HumanStaffRole, ORG_MANAGER_ROLES } from '../pref';

// Таблица "Что может каждая роль" на экране "Сотрудники" (аудит 06.12.2026, Н7, решение 0318). Строки строятся из тех
// же перечней, по которым проверяет код, поэтому таблица не расходится с правами. Подписи строк и значений в messages:
// agent.settings.staff.matrix. Константы других модулей слоями не ограничены (eslint.config.mjs, MODULE_LAYERS).

/** yes: может; read: только читает; partial: часть раздела (подпись note); no: не может. */
export type RoleAccess = 'yes' | 'read' | 'partial' | 'no';
export type RoleMatrixRow = { key: string; access: Record<HumanStaffRole, RoleAccess>; note?: string };

const from = (allowed: readonly string[], rest: Partial<Record<HumanStaffRole, RoleAccess>> = {}): Record<HumanStaffRole, RoleAccess> =>
  Object.fromEntries(HUMAN_STAFF_ROLES.map((role) => [role, rest[role] ?? (allowed.includes(role) ? 'yes' : 'no')])) as Record<HumanStaffRole, RoleAccess>;

export const ROLE_MATRIX: readonly RoleMatrixRow[] = [
  { key: 'tickets', access: from(STAFF_WRITE_ROLES, { product: 'read' }) },
  { key: 'development', access: from(DEVELOPMENT_ROLES) },
  { key: 'liveChat', access: from(LIVE_CHAT_ROLES) },
  { key: 'knowledge', access: from(KB_PUBLISHER_ROLES) },
  { key: 'problems', access: from(PROBLEM_WRITER_ROLES) },
  { key: 'announcements', access: from(ANNOUNCEMENT_WRITER_ROLES) },
  { key: 'ideas', access: from(IDEA_MODERATOR_ROLES) },
  { key: 'code', access: from(CODE_READER_ROLES) },
  { key: 'organizations', access: from(ORG_MANAGER_ROLES) },
  { key: 'metrics', access: from(METRICS_BREAKDOWN_ROLES), note: 'leads' },
  // Раздел "Настройки" открыт администратору и Customer Care (settings/layout.tsx), у care в нём только "Каналы".
  { key: 'settings', access: from(['admin'], { care: 'partial' }), note: 'channelsOnly' },
  // Сотрудники и приглашения (api/staff-manage.ts, adminOf): только администратор.
  { key: 'staff', access: from(['admin']) },
];
