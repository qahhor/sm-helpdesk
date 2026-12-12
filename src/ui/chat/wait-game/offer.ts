// Когда предлагать мини-игру в чате (план GAME1, раздел 4; решение 0440). Без React: правило проверяют модульные тесты.
// Состояние приходит с сервера в полосе чата (ChatView.ticket): awaitingSince - время последнего сообщения клиента,
// если после него нет ответа сотрудника или Теза; waitGameAfter - порог настройки портала в секундах, null - выключено.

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
