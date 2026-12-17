// Объявление ответа Теза для программ экранного доступа (HDA2, У3; WCAG 4.1.3). Чистая функция: страница обращения
// и виджет зовут её из TezAnnouncer, модульный тест проверяет её без браузера.

/** Последнее сообщение Теза в переписке: идентификатор и вид ответа (null у сообщения без данных ответа). */
export type TezLast = { id: string; kind: string | null } | null;
/** answered: "Тез ответил"; handedOff: "Тез передал обращение сотруднику"; ack: подтверждение без помощника. */
export type TezLiveLabels = { answered: string; handedOff: string; ack: string };

/**
 * Текст объявления, если последнее сообщение Теза сменилось после показа, иначе null. seen: последнее сообщение,
 * которое клиент уже видел (при открытии страницы оно не объявляется).
 */
export function tezAnnouncement(seen: string | null, last: TezLast, labels: TezLiveLabels): string | null {
  if (!last || last.id === seen) return null;
  if (last.kind === 'handoff') return labels.handedOff;
  // Подтверждение без помощника (FR-AI-15): без имени Теза.
  if (last.kind === 'ack') return labels.ack;
  return labels.answered;
}
