// Сигнал колокольчику: открытое обращение сняло отметку "новое" со своих уведомлений (план HDN1, часть Б).
// Колокольчик в шапке не перерисовывается при показе страницы, поэтому число запрашивается заново по этому событию.

export const NOTICES_READ_EVENT = 'hub:notices-read';

export function announceNoticesRead(): void {
  window.dispatchEvent(new Event(NOTICES_READ_EVENT));
}
