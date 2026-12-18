// Когда предлагать мини-игру в чате (план GAME1, раздел 4; решение 0460). Без React: правило проверяют модульные тесты.
// Состояние приходит с сервера в полосе чата (ChatView.ticket): awaitingSince - время последнего сообщения клиента,
// если после него нет ответа сотрудника или Теза; waitGameAfter - порог настройки портала в секундах, null - выключено.

export type GameMessage = { messageId: string; body: string; mine: boolean; createdOn: string };

type ChatLine = {
  messageId: string;
  body: string;
  createdOn: Date | string;
  authorType: string;
  isAuto?: boolean;
  isInternal?: boolean;
  isMine?: boolean;
  mine?: boolean;
};

/** В диалоге только публичные ответы поддержки и собственные реплики, без имён и внутренних данных. */
export function gameMessages(messages: readonly ChatLine[]): GameMessage[] {
  const lines: GameMessage[] = [];
  const seen = new Set<string>();
  for (const m of messages) {
    if (m.isAuto || m.isInternal || seen.has(m.messageId)) continue;
    const mine = m.authorType === 'client' && (m.isMine ?? m.mine ?? false);
    if (!mine && m.authorType !== 'staff' && m.authorType !== 'support') continue;
    seen.add(m.messageId);
    lines.push({ messageId: m.messageId, body: m.body, mine, createdOn: typeof m.createdOn === 'string' ? m.createdOn : m.createdOn.toISOString() });
  }
  return lines;
}

/** Новые со времени запуска или последнего продолжения. Повторная загрузка и свои ответы счётчик не меняют. */
export function newReplies(messages: readonly GameMessage[], read: ReadonlySet<string>) {
  let first = -1;
  let count = 0;
  for (const [index, message] of messages.entries()) {
    if (message.mine || read.has(message.messageId)) continue;
    if (first === -1) first = index;
    count++;
  }
  return { first, count };
}

export type WaitState = {
  mode: 'async' | 'live';
  status: string;
  aiAnswering: boolean;
  awaitingSince: string | null;
  waitGameAfter: number | null;
} | null;

/**
 * Время (мс от эпохи), с которого показывать приглашение, или null: не показывать. Живой открытый чат, Тез не
 * готовит ответ (у него своё состояние "Думает"), последнее сообщение от клиента, игра включена.
 */
export function offerDueAt(state: WaitState): number | null {
  if (!state || state.mode !== 'live' || state.status === 'closed' || state.aiAnswering) return null;
  if (state.awaitingSince === null || state.waitGameAfter === null) return null;
  const since = Date.parse(state.awaitingSince);
  return Number.isNaN(since) ? null : since + state.waitGameAfter * 1000;
}
