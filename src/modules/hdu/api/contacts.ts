import 'server-only';
import type { ContactDirectory } from '@/modules/hdc/api';
import { appPushLinkedManyTx, appPushTargetTx } from '../core/app-push';
import type { ClientContext } from './orgs';
import { snapshotAppPushLinked } from './identity-snapshot';
import { whatsappLinkedManyInTx } from './channel-senders';
import { mailRecipient, markTelegramBlocked, telegramChat, telegramLinked, telegramLinkedMany } from './recipients';

// Модуль hdu, слой api: справочник контактов для уведомлений (аудит 23.11.2026, находка A1). Интерфейс объявлен
// в hdc, подключает реализацию src/wiring.ts. Узкий файл: его берёт и фоновый процесс.

/**
 * Учётные записи на сервере Smartup с push (план MOB1): только из снимка, прочитанного до транзакции вызывающего.
 * Второй транзакции изнутри первой здесь нет (проверка качества, Q12): кого нет в снимке (подписчик, добавленный между
 * чтением и записью), тот события в приложении не получает, письмо и Telegram уходят как обычно (решение 0410).
 */
async function appPushLinkedMany(userIds: string[], orgId: string): Promise<Set<string>> {
  return snapshotAppPushLinked(userIds, orgId) ?? new Set(userIds.filter((id) => snapshotAppPushLinked([id], orgId)?.has(id)));
}

export const contactDirectory: ContactDirectory = {
  mailRecipient,
  telegramChat,
  telegramLinked,
  telegramLinkedMany,
  whatsappLinkedManyInTx,
  markTelegramBlocked,
  appPushLinkedMany,
  appPushTarget: appPushTargetTx,
};

/** Доступен ли человеку push в приложении Smartup (план MOB1): для столбца в настройках уведомлений. */
export async function ownAppPushAvailable(ctx: ClientContext): Promise<boolean> {
  return (await appPushLinkedManyTx([ctx.actor.userId], ctx.actor.orgId)).has(ctx.actor.userId);
}
