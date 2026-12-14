import 'server-only';
import { telegramUpdate } from '@/modules/hdn/api';
import { handleTelegramUpdate } from '@/modules/hdu/api/telegram';
import { type SystemActor, withActor } from '@/db/with-actor';
import { voiceAttachmentIdsOf } from '@/modules/hdt/api/voice';
import { channelOwnerInTx } from '@/modules/hdu/api/channel-senders';
import type { InboundEvent } from '../adapter';
import { continueStartArg } from '../pref';
import { forgetVoiceTx } from './recordings';

// Модуль hdh, слой core: команды привязки и входа клиентского бота (веха C1, план C1, решение 3). /start с кодом,
// /login, /unlink, /lang и их кнопки, кнопки ответа Теза из уведомлений разбирает прежний обработчик hdu: те же
// функции и те же тексты, что до вехи C1. Он вызывается из фоновой задачи разбора не больше одного раза на событие:
// строка события отмечается разобранной до вызова, повтор задачи ничего не повторяет (вторая ссылка входа или
// "код недействителен" уже привязанному человеку были бы хуже пропущенного ответа).

const IDENTITY_COMMANDS = new Set(['login', 'unlink', 'lang']);
const IDENTITY_BUTTONS = new Set(['login', 'unlink', 'lang']);

/** Событие привязки, входа или языка: его разбирает прежний обработчик бота (решение 3). */
export function isIdentityEvent(ev: InboundEvent): boolean {
  if (ev.threadKind !== 'private') return false;
  // /start t<номер> без кода (CR-12, решение 0526): продолжение обращения, его разбирает модуль каналов.
  if (ev.kind === 'command') return (ev.command?.name === 'start' && Boolean(ev.command.arg) && continueStartArg(ev.command.arg)?.code !== null) || IDENTITY_COMMANDS.has(ev.command?.name ?? '');
  if (ev.kind === 'button') {
    const data = ev.button?.data ?? '';
    return IDENTITY_BUTTONS.has(data) || data.startsWith('lang:') || data.startsWith('tz:') || data.startsWith('cs:');
  }
  return false;
}

const SYSTEM: SystemActor = { type: 'system', job: 'channel.inbound' };

async function forgetVoiceOfUser(userId: string, source: 'telegram' | 'whatsapp'): Promise<void> {
  await forgetVoiceTx(SYSTEM, await voiceAttachmentIdsOf(SYSTEM, { userId, source }));
}

/** Прежний обработчик бота для события привязки. Сбой отправки ответа он сам не превращает в ошибку. */
export async function runIdentityEvent(raw: unknown): Promise<void> {
  const parsed = telegramUpdate.safeParse(raw);
  if (!parsed.success) return;
  // Отвязка командой или кнопкой бота (веха C7, решение 0273): владелец привязки до отвязки; если привязки не стало,
  // расшифровки его голосовых сообщений из Telegram удаляются, как при отвязке в портале.
  const from = parsed.data.message?.from ?? parsed.data.callback_query?.from;
  const isUnlink = parsed.data.message?.text?.trim().startsWith('/unlink') === true || parsed.data.callback_query?.data === 'unlink';
  const externalId = isUnlink && from ? String(from.id) : null;
  const before = externalId ? await withActor(SYSTEM, (tx) => channelOwnerInTx(tx, 'telegram', externalId)) : null;
  await handleTelegramUpdate(parsed.data);
  if (!before || !externalId) return;
  const after = await withActor(SYSTEM, (tx) => channelOwnerInTx(tx, 'telegram', externalId));
  if (after?.userId !== before.userId) await forgetVoiceOfUser(before.userId, 'telegram');
}

