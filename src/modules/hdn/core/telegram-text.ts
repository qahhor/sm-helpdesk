import 'server-only';
import { createTranslator } from 'next-intl';
import type { Locale } from '@/i18n/locales';
import en from '../../../../messages/en.json';
import ru from '../../../../messages/ru.json';
import uz from '../../../../messages/uz.json';
import type { MailPayload, MailTemplate } from '../mail/render';
import { noLinks, plain } from '../mail/sanitize';

// Модуль hdn: короткое сообщение клиенту в Telegram (FR-NT-15; план M4b, задача 2; решение 2 вехи M4b).
// Номер, тема до 60 знаков, что произошло, кнопка "Открыть в портале". Текста ответа сотрудника нет: он
// остаётся в портале и в письме. Простой текст без режима разметки, тема без переводов строк и ссылок.

const MESSAGES = { ru, uz, en } as const;

/**
 * Шаблоны событий обращения, о которых клиенту уходит сообщение в Telegram. Дат в них сейчас нет (номер, тема, событие).
 * Дата, если появится, пишется помощником src/i18n/format.ts: только formatDate, formatDateTime или formatWeekday с
 * formatTime, без "сегодня" и "назад": сообщение читают позже (решение 0194, пункт 8).
 */
export const TELEGRAM_TEMPLATES: ReadonlySet<MailTemplate> = new Set(['ticket_created', 'ticket_reply', 'ticket_status', 'ticket_resolved', 'waiting_reminder', 'tez_answer', 'problem_update', 'tez_notice']);

/**
 * Telegram сам делает нажимаемыми домены в любом регистре букв, команды бота, упоминания и метки. В теме обращения
 * это текст клиента: точка, косая черта, знаки @ и # заменяются похожими знаками (итоговая проверка M4b, мелкое 1).
 * Дробь "5/7" и номер "№3" не трогаются: команда начинается с косой черты не после буквы или цифры, за ней буква.
 */
function unlinked(text: string): string {
  const dotted = /[\p{L}\p{N}-]{1,63}\.\p{L}{2,}/u.test(text) ? text.replaceAll('.', '․') : text;
  return dotted
    // Команда не распознаётся после буквы, цифры и знаков "/", "<", ">": закрывающий тег "</b>" остаётся как был.
    .replace(/(^|[^\p{L}\p{N}_/<>])\/(?=[A-Za-z])/gu, '$1∕')
    .replaceAll('@', '＠')
    .replace(/(^|[^\p{L}\p{N}_])#(?=[\p{L}\p{N}])/gu, '$1＃');
}

/** Тема в сообщении: 57 знаков и многоточие, всего не длиннее 60. */
const TITLE_MAX = 57;

/** choices: кнопки ответа Теза с подписанными данными (план M5b, задача 6). */
export type TelegramNotice = { text: string; button: { text: string; url: string }; choices?: { text: string; data: string }[] };

type TicketPayload = Extract<MailPayload, { template: 'ticket_created' | 'ticket_reply' | 'ticket_status' | 'ticket_resolved' | 'waiting_reminder' | 'tez_answer' | 'problem_update' | 'tez_notice' }>;

export function isTelegramPayload(payload: MailPayload): payload is TicketPayload {
  return TELEGRAM_TEMPLATES.has(payload.template);
}

export function telegramNoticeText(payload: TicketPayload, locale: Locale, hubUrl: string): TelegramNotice {
  const t = createTranslator({ locale, messages: MESSAGES[locale], namespace: 'bot.notify' });
  let event: string;
  switch (payload.template) {
    case 'ticket_created':
      event = t('created');
      break;
    case 'ticket_reply':
      event = t('reply');
      break;
    case 'ticket_status':
      event =
        payload.mergedInto === null
          ? t('mergedHidden')
          : payload.mergedInto !== undefined
            ? t('merged', { into: payload.mergedInto })
            : payload.status === 'closed' && payload.auto
              ? t('autoClosed')
              : t(payload.status);
      break;
    case 'ticket_resolved':
      event = t('resolved');
      break;
    case 'waiting_reminder':
      event = t('reminder', { days: payload.closeInDays });
      break;
    case 'problem_update':
      // Обновление по известной проблеме (FR-NT-14): только номер проблемы, текст рассылки в портале и письме.
      event = t(payload.closing ? 'problemClosed' : 'problemUpdate', { problem: payload.problemRef });
      break;
    case 'tez_notice':
      // Известная проблема или сбой (решения 22, 23): только номер проблемы, текст сотрудника в портале и письме.
      event = payload.notice === 'known_problem' ? t('tezKnownProblem', { problem: payload.problemRef ?? '' }) : t('tezOutage');
      break;
    case 'tez_answer':
      // Заголовок решения обезврежен, как тема: в Telegram не становится ссылкой и командой бота. Шагов нет: они в портале.
      event = t('tezAnswer', { solution: plain(unlinked(noLinks(payload.solutionTitle, Number.MAX_SAFE_INTEGER)), TITLE_MAX) });
      break;
  }
  // Кнопка ведёт только в портал: адрес строится из номера, а не из данных строки.
  const url = `${hubUrl}/${locale}/tickets/SUP-${payload.number}`;
  // Ссылки обезвреживаются во всей теме, затем она обрезается: длина не зависит от того, была ли в ней ссылка.
  const title = plain(unlinked(noLinks(payload.title, Number.MAX_SAFE_INTEGER)), TITLE_MAX);
  // Кнопки оценки 1-5 под сообщением о закрытии (план SQ1, решение 0422): данные подписаны модулем обращений.
  const rating = payload.template === 'ticket_status' && payload.status === 'closed' && payload.rateData?.length === 5 ? payload.rateData : null;
  const choices =
    payload.template === 'tez_answer' && payload.helpedData && payload.staffData
      ? [
          { text: t('tezHelped'), data: payload.helpedData },
          { text: t('tezNeedStaff'), data: payload.staffData },
        ]
      : rating
        ? rating.map((data, index) => ({ text: String(index + 1), data }))
        : undefined;
  return { text: `SUP-${payload.number} · ${title}\n${event}${rating ? `\n${t('ratePrompt')}` : ''}`, button: { text: t('button'), url }, ...(choices ? { choices } : {}) };
}
