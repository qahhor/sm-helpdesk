import type { StaffActor } from '@/db/with-actor';
import { FRESH_SIGN_IN_SEC, isFresh, type StaffContext } from './staff-session';

// Перечень разрешений сотрудников (план HDC2, 1.3; решение 0659): какое действие каким ролям открыто. Из него берут списки
// ролей модули, проверки can и permissionGuard и таблица "Что может каждая роль". Новое право добавляется сюда, прямое
// сравнение роли в коде ловит pnpm check (scripts/checks/role-compare.mjs). Те же роли держат политики базы: их сверяет
// тест hdc-permissions-db. Права клиента и уровни пространств базы знаний здесь не описаны.
//
// Файл без server-only: списки ролей нужны константам модулей, которые читают и клиентские компоненты.

type Rule = {
  roles: readonly StaffActor['staffRole'][];
  /** Право есть и у руководителя линии любой роли. */
  lead?: true;
};

const LINE = ['agent_l1', 'agent_l2', 'care', 'admin', 'sales'] as const;
const FIRST = ['agent_l1', 'agent_l2', 'care', 'admin'] as const;
const SECOND = ['agent_l2', 'care', 'admin'] as const;
const CARE = ['care', 'admin'] as const;
const ADMIN = ['admin'] as const;

export const PERMISSIONS = {
  /** Отвечать клиентам, менять статус и приоритет: product только читает (ТЗ 5.2). */
  'tickets.write': { roles: LINE },
  /** "В разработке", возврат на первую линию, исполнитель второй линии (FR-LINE-04). */
  'tickets.develop': { roles: SECOND },
  'tickets.sales_line': { roles: ['sales', 'care', 'admin'] },
  'chat.live': { roles: LINE },
  /** Пригласить автора письма или звонка участником организации. */
  'guests.invite': { roles: FIRST },
  /** Перевод, сводка и отметка ответа AI в обращении. */
  'ai.assist': { roles: FIRST },
  'ai.review': { roles: SECOND },
  'code.read': { roles: SECOND },
  /** Что проверить по утверждённым записям каталога ошибок. */
  'code.check': { roles: FIRST },
  /** Сводка промахов подсказки. Статьи: уровень в пространстве. */
  'knowledge.publish': { roles: SECOND },
  'playbooks.keep': { roles: SECOND, lead: true },
  'problems.write': { roles: SECOND },
  'announcements.write': { roles: CARE },
  'ideas.moderate': { roles: ['product', 'admin'] },
  /** Организации, участники, домены почты, AI-обработка, чат и опрос организации. */
  'organizations.manage': { roles: CARE },
  /** Отчёты и разборы: оценки, NPS, проверка ответов, пилот. */
  'reports.review': { roles: CARE },
  /** Показатели по организациям и выгрузки. */
  'metrics.breakdown': { roles: ['care', 'product', 'admin'], lead: true },
  /** Раздел "Каналы" в настройках. */
  'settings.channels': { roles: CARE },
  'settings.manage': { roles: ADMIN },
  'staff.manage': { roles: ADMIN },
  'audit.read': { roles: ADMIN },
} as const satisfies Record<string, Rule>;

export type Permission = keyof typeof PERMISSIONS;

type AnyContext = { actor?: { type: string }; isLead?: boolean } | null | undefined;

/** Есть ли у сотрудника право. Пустой контекст и не сотрудник: нет. */
export function can(ctx: AnyContext, permission: Permission): boolean {
  const actor = ctx?.actor;
  if (actor?.type !== 'staff') return false;
  const rule: Rule = PERMISSIONS[permission];
  return rule.roles.includes((actor as StaffActor).staffRole) || (rule.lead === true && ctx?.isLead === true);
}

/** Проверка права с отказом модуля: forbidden, а с fresh ещё stale_session при входе старше 15 минут. */
export function permissionGuard(Failure: new (code: 'forbidden' | 'stale_session') => Error) {
  return (ctx: StaffContext | null | undefined, permission: Permission, opts: { fresh?: boolean; now?: Date } = {}): StaffActor => {
    if (!ctx || !can(ctx, permission)) throw new Failure('forbidden');
    if (opts.fresh && !isFresh(ctx, opts.now ?? new Date(), FRESH_SIGN_IN_SEC)) throw new Failure('stale_session');
    return ctx.actor;
  };
}
