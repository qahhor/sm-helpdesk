import { createTranslator } from 'next-intl';
import type { Locale } from '@/i18n/locales';
import en from '../../../messages/en.json';
import ru from '../../../messages/ru.json';
import uz from '../../../messages/uz.json';
import type { OutboundButton } from './adapter';
import { CHOICE_PREFIX } from './pref';

// Модуль hdh: тексты бота в диалоге канала (веха C0). Строки только из messages/*.json (channels.bot), язык
// отправителя, иначе язык обращения. Тема обращения это текст клиента: она обрезается и идёт без переводов строк.

const MESSAGES = { ru, uz, en } as const;
const TITLE_MAX = 60;

/** Данные сообщения бота в строке очереди (channel_notice). */
export type ChannelNotice =
  | { notice: 'created'; number: number }
  | { notice: 'created_guest'; number: number }
  | { notice: 'ask'; anchor?: string; tickets: { number: number; title: string }[] }
  | { notice: 'choice_expired' }
  | { notice: 'disabled' }
  | { notice: 'no_access' }
  | { notice: 'file_too_large'; mb: number; number?: number }
  | { notice: 'file_rejected' }
  | { notice: 'not_found' }
  | { notice: 'my'; tickets: { number: number; title: string; status: string }[] }
  | { notice: 'status'; number: number; title: string; status: string };

const STATUSES = new Set(['new', 'in_progress', 'waiting_customer', 'in_development', 'resolved', 'closed']);

function shortTitle(title: string): string {
  const flat = title.replace(/\s+/gu, ' ').trim();
  const chars = Array.from(flat);
  return chars.length > TITLE_MAX ? `${chars.slice(0, TITLE_MAX - 1).join('')}…` : flat;
}

export type NoticeText = { text: string; buttons?: OutboundButton[]; link?: { text: string; url: string } };

/** Текст бота. hubUrl и locale: ссылка "Открыть в портале" ведёт на обращение или на главную портала. */
export function noticeText(notice: ChannelNotice, locale: Locale, hubUrl: string): NoticeText {
  const t = createTranslator({ locale, messages: MESSAGES[locale], namespace: 'channels.bot' });
  const ts = createTranslator({ locale, messages: MESSAGES[locale], namespace: 'client.tickets.statuses' });
  const status = (value: string) => (STATUSES.has(value) ? ts(value as 'new') : value);
  const portal = (number?: number) => ({ text: t('buttonPortal'), url: number ? `${hubUrl}/${locale}/tickets/SUP-${number}` : `${hubUrl}/${locale}` });
  switch (notice.notice) {
    case 'created':
      return { text: t('created', { number: notice.number }), link: portal(notice.number) };
    case 'created_guest':
      // Неопознанному только номер (CH-14, FR-EM-05): войти в портал он не может, ссылки нет.
      return { text: t('createdGuest', { number: notice.number }) };
    case 'ask': {
      // Строка вопроса в данных кнопки связывает нажатие с ожиданием диалога (проверка C0): старая кнопка не применяется к новому вопросу.
      const tail = notice.anchor ? `:${notice.anchor}` : '';
      const buttons: OutboundButton[] = notice.tickets.map((x) => ({ text: t('buttonTicket', { number: x.number, title: shortTitle(x.title) }), data: `${CHOICE_PREFIX}${x.number}${tail}` }));
      buttons.push({ text: t('buttonNew'), data: `${CHOICE_PREFIX}new${tail}` });
      const first = notice.tickets[0];
      return { text: notice.tickets.length === 1 && first ? t('askOne', { number: first.number, title: shortTitle(first.title) }) : t('askMany'), buttons };
    }
    case 'choice_expired':
      return { text: t('choiceExpired') };
    case 'disabled':
      return { text: t('disabled'), link: portal() };
    case 'no_access':
      return { text: t('noAccess'), link: portal() };
    case 'file_too_large':
      return { text: t('fileTooLarge', { mb: notice.mb }), link: portal(notice.number) };
    case 'file_rejected':
      return { text: t('fileRejected') };
    case 'not_found':
      return { text: t('notFound') };
    case 'my':
      if (notice.tickets.length === 0) return { text: t('myEmpty') };
      return { text: [t('myTitle'), ...notice.tickets.map((x) => t('myLine', { number: x.number, title: shortTitle(x.title), status: status(x.status) }))].join('\n') };
    case 'status':
      return { text: t('status', { number: notice.number, title: shortTitle(notice.title), status: status(notice.status) }) };
  }
}
