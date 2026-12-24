import type { Actor, StaffActor } from '@/db/with-actor';

// Модуль hdc: контекст сотрудника и свежесть входа. Объявлены здесь, а не в модуле пользователей: их принимают
// точки входа всех модулей, в том числе тех, что стоят ниже hdu (уведомления, правила). Строит контекст по сессии
// модуль пользователей (hdu/api/session.ts).

export type StaffContext = {
  actor: StaffActor;
  user: { id: string; name: string; email: string };
  /**
   * Руководитель своей линии. Строк базы сверх роли не открывает (политики роль руководителя не знают), но даёт права с
   * отметкой lead в перечне разрешений: показатели по организациям, выгрузки, памятки.
   */
  isLead: boolean;
  /**
   * Когда сотрудник подтвердил личность в этой сессии (пароль с кодом второго фактора): по этому времени
   * считается свежий вход (решение 0083). Пусто: личность в сессии не подтверждалась.
   */
  freshAuthAt: Date | null;
};

/** Вход свежий: личность подтверждена не более maxAgeSec секунд назад (ТЗ 14.3, решения 0014 и 0083). */
export function isFresh(ctx: StaffContext, now: Date, maxAgeSec: number): boolean {
  return ctx.freshAuthAt !== null && now.getTime() - ctx.freshAuthAt.getTime() <= maxAgeSec * 1000;
}

/** Срок свежего входа для действий администратора: 15 минут. */
export const FRESH_SIGN_IN_SEC = 15 * 60;

type RefusalError = new (code: 'forbidden' | 'stale_session') => Error;

export type AdminGuards = {
  /** Администратор портала; возвращает его актора. */
  requireAdmin(ctx: { actor: Actor } | null | undefined): StaffActor;
  /** Администратор со входом не старше 15 минут (ТЗ 14.3, решения 0014 и 0083). */
  requireFreshAdmin(ctx: StaffContext | null | undefined, now?: Date): StaffActor;
  /** То же по актору: для слоя core, куда контекст сессии не доходит. */
  requireAdminActor(actor: Actor | null | undefined): StaffActor;
};

/**
 * Проверка администратора и свежего входа, одна на все модули (план HDC2, 0.3; решение 0656). Модуль передаёт свой класс
 * ошибки: страница переводит коды своего модуля. Пустой контекст и чужой вид актора это отказ, а не TypeError.
 */
export function adminGuards(Failure: RefusalError): AdminGuards {
  const requireAdminActor: AdminGuards['requireAdminActor'] = (actor) => {
    if (actor?.type !== 'staff' || actor.staffRole !== 'admin') throw new Failure('forbidden');
    return actor;
  };
  const requireAdmin: AdminGuards['requireAdmin'] = (ctx) => requireAdminActor(ctx?.actor);
  return {
    requireAdminActor,
    requireAdmin,
    requireFreshAdmin: (ctx, now = new Date()) => {
      const actor = requireAdmin(ctx);
      if (!ctx || !isFresh(ctx, now, FRESH_SIGN_IN_SEC)) throw new Failure('stale_session');
      return actor;
    },
  };
}
