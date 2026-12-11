// Итог действия страницы обращения в короткой cookie этой страницы (план UX8, решение П4): коды done, error и
// сводка ch, как раньше в адресе, плюс отметка показа id. Имя общее для сервера и браузера.

export const TICKET_NOTICE_COOKIE = 'hub-ticket-notice';

export type TicketNotice = { done?: string; error?: string; ch?: string; id: string };

/** Итог действия для кнопки в браузере (план IMP2, решение 4): коды cookie и имя взявшего обращение (already_taken). */
export type TicketActionNotice = TicketNotice & { holder?: string };

/** Значение cookie итога: коды done, error, ch и отметка показа id (имя взявшего в cookie не попадает). */
export function noticeCookieValue(notice: TicketNotice): string {
  const params = new URLSearchParams();
  for (const key of ['done', 'error', 'ch'] as const) {
    const value = notice[key];
    if (value) params.set(key, value);
  }
  params.set('id', notice.id);
  return params.toString();
}

/** Разбор значения cookie: только известные поля, отметка показа обязательна. Неверное значение даёт null. */
export function parseTicketNotice(raw: string | undefined): TicketNotice | null {
  if (!raw) return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(raw);
  } catch {
    return null;
  }
  const id = params.get('id');
  if (!id || !/^[a-z0-9]{1,24}$/.test(id)) return null;
  const pick = (key: string) => {
    const value = params.get(key);
    return value && /^[a-z0-9_.-]{1,64}$/i.test(value) ? value : undefined;
  };
  const notice: TicketNotice = { id };
  const done = pick('done');
  const error = pick('error');
  const ch = pick('ch');
  if (done) notice.done = done;
  if (error) notice.error = error;
  if (ch) notice.ch = ch;
  return notice;
}

/**
 * Параметры страницы с итогом действия: итог из cookie заменяет done, error и ch адреса (в адресе мог остаться
 * итог перехода с другой страницы). Значения дальше проверяет загрузчик страницы перечнями кодов.
 */
export function withTicketNotice<T extends { done?: string; error?: string; ch?: string }>(search: T, notice: TicketNotice | null): T {
  if (!notice) return search;
  const next = { ...search };
  delete next.done;
  delete next.error;
  delete next.ch;
  if (notice.done) next.done = notice.done;
  if (notice.error) next.error = notice.error;
  if (notice.ch) next.ch = notice.ch;
  return next;
}

const TICKET_PAGE = /^\/([a-z]{2})\/agent\/tickets\/(?:SUP-)?(\d{1,12})$/i;

/** Та же страница обращения: язык и номер совпадают, в каком бы виде номер ни был записан в адресе. */
export function sameTicketPage(target: string, source: string): boolean {
  const a = TICKET_PAGE.exec(target);
  const b = TICKET_PAGE.exec(source);
  return Boolean(a && b && a[1]?.toLowerCase() === b[1]?.toLowerCase() && Number(a[2]) === Number(b[2]));
}
