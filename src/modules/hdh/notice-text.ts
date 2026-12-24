import { createTranslator } from 'next-intl';
import { formatDateTime } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import type { MenuButton, OutboundButton } from './adapter';
import { CHOICE_PREFIX, DEFLECT_PREFIX, FORWARD_PREFIX, IMPACT_PREFIX, WA_ANSWER_TEMPLATE } from './pref';
import { channelMessages } from './messages';

// Модуль hdh: тексты бота в диалоге канала (веха C0). Строки только из messages/*.json (channels.bot), язык
// отправителя, иначе язык обращения. Тема обращения это текст клиента: она обрезается и идёт без переводов строк.

const TITLE_MAX = 60;

export type ForwardRecipient = { userId: string; role: string };
type SuggestRecipient = { userId: string; orgId: string; role: 'client_user' | 'client_admin'; verified: 'linked' | 'phone_match' };

/** Данные сообщения бота в строке очереди (channel_notice). */
export type ChannelNotice =
  | { notice: 'created'; number: number; due?: string }
  | { notice: 'created_guest'; number: number }
  | { notice: 'ask'; anchor?: string; tickets: { number: number; title: string }[] }
  | { notice: 'choice_expired' }
  // Действие (привязка, код, пересылка) не выполнилось из-за сбоя: просьба повторить вместо молчания (HDH1, Б4).
  | { notice: 'action_failed' }
  | { notice: 'disabled' }
  | { notice: 'no_access' }
  | { notice: 'file_too_large'; mb: number; number?: number }
  | { notice: 'file_rejected' }
  // Канал так и не отдал файл (проверка 08.12.2026): сообщение принято без него, клиента просят прислать ещё раз.
  | { notice: 'file_failed'; number?: number }
  | { notice: 'not_found' }
  | { notice: 'my'; tickets: { number: number; title: string; status: string }[] }
  | { notice: 'status'; number: number; title: string; status: string }
  // Обращение продолжается в этом диалоге по кнопке портала (CR-12, решение 0526).
  | { notice: 'continued'; number: number; title: string }
  // Веха C1 (CH-22; план C1, решение 6): меню, справка, приглашение привязаться, кнопка номера, новое обращение.
  | { notice: 'menu' }
  | { notice: 'help' }
  | { notice: 'link_prompt' }
  | { notice: 'phone_prompt' }
  | { notice: 'new_prompt' }
  // Новое обращение в диалоге (CH-23, SC1; план C1, решение 7): подсказка решения, вопрос о влиянии, итог.
  | { notice: 'suggest'; anchor: string; number: number; title: string; recipient?: SuggestRecipient }
  | { notice: 'impact'; anchor: string }
  | { notice: 'deflected' }
  // Итог кнопки под ответом AI-помощника (решение 8).
  | { notice: 'ai_result'; result: 'helped' | 'not_helped' | 'need_staff' | 'already' | 'invalid' }
  // Номер телефона (CH-08, CH-15; решение 5).
  | { notice: 'phone_saved' }
  | { notice: 'phone_taken' }
  | { notice: 'phone_matched' }
  | { notice: 'phone_unknown' }
  // Привязка WhatsApp кодом из профиля (веха C5, план C5, решение 2).
  | { notice: 'wa_linked'; name: string }
  | { notice: 'wa_link_invalid' }
  | { notice: 'wa_link_taken' }
  // Шаблон "есть ответ" вне суточного окна WhatsApp (веха C5, SC5, CH-32).
  | { notice: 'wa_has_answer'; number: number }
  | { notice: 'phone_not_own' }
  // Пересылка от сотрудника (CH-29; решение 12).
  | { notice: 'staff_help' }
  | { notice: 'forward_empty' }
  | { notice: 'forward_search'; anchor: string; guest: boolean; name?: string; recipient: ForwardRecipient }
  | { notice: 'forward_choose'; anchor: string; guest: boolean; options: { person: string; org: string }[]; recipient: ForwardRecipient }
  | { notice: 'forward_nothing'; anchor: string; guest: boolean; recipient: ForwardRecipient }
  | { notice: 'forward_created'; number: number; person: string; recipient: ForwardRecipient }
  | { notice: 'forward_created_guest'; number: number; recipient: ForwardRecipient }
  | { notice: 'forward_expired' }
  | { notice: 'forward_hidden' }
  | { notice: 'forward_failed' }
  // Группы проектов (веха C2; CH-24, CH-25, CH-28, CH-55).
  | { notice: 'group_hello' }
  | { notice: 'group_admin' }
  | { notice: 'group_unbound' }
  | { notice: 'group_ticket_how' }
  | { notice: 'group_not_client' }
  | { notice: 'group_created'; number: number }
  | { notice: 'group_connect'; title: string; threadId: string }
  | { notice: 'group_connect_sent' }
  | { notice: 'group_linked'; org: string }
  | { notice: 'group_unlinked' }
  | { notice: 'group_status'; number: number; status: 'resolved' | 'closed' }
  | { notice: 'group_exists'; number: number }
  | { notice: 'group_unconfirmed' };

/** Команда создания обращения в группе (CH-25): подставляется в тексты, слово команды не переводится. */
const GROUP_TICKET_COMMAND = '/ticket';
const IMPACT_KEYS = ['blocker', 'major', 'minor', 'question'] as const;

/** Кнопка "Не нашёл" для пересланного сообщения, если автор известен по аккаунту Telegram (решение 12). */
function guestButton(t: (key: 'forward.none') => string, notice: { anchor: string; guest: boolean }): { buttons?: OutboundButton[] } {
  return notice.guest ? { buttons: [{ text: t('forward.none'), data: `${FORWARD_PREFIX}g:${notice.anchor}` }] } : {};
}
const AI_RESULT_KEYS = { helped: 'aiHelped', not_helped: 'aiNotHelped', need_staff: 'aiNeedStaff', already: 'aiAlready', invalid: 'aiInvalid' } as const;

const STATUSES = new Set(['new', 'in_progress', 'waiting_customer', 'in_development', 'resolved', 'closed']);

function shortTitle(title: string): string {
  const flat = title.replace(/\s+/gu, ' ').trim();
  const chars = Array.from(flat);
  return chars.length > TITLE_MAX ? `${chars.slice(0, TITLE_MAX - 1).join('')}…` : flat;
}

export type NoticeText = {
  text: string;
  buttons?: OutboundButton[];
  /** Подпись кнопки списка выбора там, где вариантов больше трёх (WhatsApp; HDH1, Б3). */
  menu?: string;
  link?: { text: string; url: string };
  keyboard?: { rows: MenuButton[][] } | 'remove';
  /** Утверждённый шаблон WhatsApp вместо текста (веха C5): название и значения переменных; язык подставляет отправитель. */
  template?: { name: string; params: string[] };
};

const MENU_KEYS = { new: 'menuNew', my: 'menuMy', help: 'menuHelp' } as const;

/** Клавиатура меню привязанного человека (19.7: "Новое обращение", "Мои обращения", "Справка"). */
export function mainMenu(locale: Locale): { rows: MenuButton[][] } {
  const t = createTranslator({ locale, messages: channelMessages(locale), namespace: 'channels.bot' });
  return { rows: [[{ text: t('menuNew') }, { text: t('menuMy') }], [{ text: t('menuHelp') }]] };
}

/** Текст кнопки меню на любом языке портала: команда. Обычный текст: null. */
export function menuCommandOf(text: string): 'new' | 'my' | 'help' | null {
  const value = text.trim();
  if (!value || value.length > 40) return null;
  for (const locale of ['ru', 'uz', 'en'] as const) {
    const t = createTranslator({ locale, messages: channelMessages(locale), namespace: 'channels.bot' });
    for (const [command, key] of Object.entries(MENU_KEYS)) if (t(key) === value) return command as 'new' | 'my' | 'help';
  }
  return null;
}

/**
 * Строка в сообщении обращения о файле, который канал не отдал: сотрудник видит, что файл был. Имя файла уже
 * очищено правилами вложений; язык обращения.
 */
export function fileLostNote(locale: Locale, fileName: string): string {
  return createTranslator({ locale, messages: channelMessages(locale), namespace: 'channels.bot' })('fileLostNote', { name: fileName });
}

/** Текст бота. hubUrl и locale: ссылка "Открыть в портале" ведёт на обращение или на главную портала. */
export function noticeText(notice: ChannelNotice, locale: Locale, hubUrl: string): NoticeText {
  const t = createTranslator({ locale, messages: channelMessages(locale), namespace: 'channels.bot' });
  const ts = createTranslator({ locale, messages: channelMessages(locale), namespace: 'client.tickets.statuses' });
  const status = (value: string) => (STATUSES.has(value) ? ts(value as 'new') : value);
  const portal = (number?: number) => ({ text: t('buttonPortal'), url: number ? `${hubUrl}/${locale}/tickets/SUP-${number}` : `${hubUrl}/${locale}` });
  switch (notice.notice) {
    case 'created':
      // Срок первого ответа (19.14, SC1): дата и время по Ташкенту, без "сегодня": сообщение читают позже (0194).
      return { text: notice.due ? t('createdDue', { number: notice.number, due: formatDateTime(new Date(notice.due), locale) }) : t('created', { number: notice.number }), link: portal(notice.number) };
    case 'created_guest':
      // Неопознанному только номер (CH-14, FR-EM-05): войти в портал он не может, ссылки нет.
      return { text: t('createdGuest', { number: notice.number }) };
    case 'ask': {
      // Строка вопроса в данных кнопки связывает нажатие с ожиданием диалога (проверка C0): старая кнопка не применяется к новому вопросу.
      const tail = notice.anchor ? `:${notice.anchor}` : '';
      const buttons: OutboundButton[] = notice.tickets.map((x) => ({ text: t('buttonTicket', { number: x.number, title: shortTitle(x.title) }), data: `${CHOICE_PREFIX}${x.number}${tail}` }));
      buttons.push({ text: t('buttonNew'), data: `${CHOICE_PREFIX}new${tail}` });
      const first = notice.tickets[0];
      return { text: notice.tickets.length === 1 && first ? t('askOne', { number: first.number, title: shortTitle(first.title) }) : t('askMany'), buttons, menu: t('buttonChoose') };
    }
    case 'action_failed':
      return { text: t('actionFailed') };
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
    case 'file_failed':
      return { text: t('fileFailed') };
    case 'not_found':
      return { text: t('notFound') };
    case 'my':
      if (notice.tickets.length === 0) return { text: t('myEmpty') };
      return { text: [t('myTitle'), ...notice.tickets.map((x) => t('myLine', { number: x.number, title: shortTitle(x.title), status: status(x.status) }))].join('\n') };
    case 'status':
      return { text: t('status', { number: notice.number, title: shortTitle(notice.title), status: status(notice.status) }) };
    case 'continued':
      return { text: t('continued', { number: notice.number, title: shortTitle(notice.title) }), link: portal(notice.number) };
    case 'menu':
      return { text: t('menuReady'), keyboard: mainMenu(locale) };
    case 'help':
      return { text: t('help'), link: { text: t('buttonHelpPortal'), url: `${hubUrl}/${locale}/help` } };
    case 'link_prompt':
      return { text: t('linkPrompt'), link: { text: t('buttonLink'), url: `${hubUrl}/${locale}/settings#telegram` } };
    case 'phone_prompt':
      return { text: t('phonePrompt'), keyboard: { rows: [[{ text: t('buttonSharePhone'), requestContact: true }]] } };
    case 'new_prompt':
      return { text: t('newPrompt') };
    case 'suggest':
      return {
        text: t('suggest', { title: shortTitle(notice.title) }),
        link: { text: t('buttonOpenSolution'), url: `${hubUrl}/${locale}/help/a/${notice.number}` },
        buttons: [
          { text: t('buttonHelped'), data: `${DEFLECT_PREFIX}h:${notice.number}:${notice.anchor}` },
          { text: t('buttonNotHelped'), data: `${DEFLECT_PREFIX}n:${notice.number}:${notice.anchor}` },
        ],
      };
    case 'impact':
      return { text: t('impactAsk'), buttons: IMPACT_KEYS.map((impact) => ({ text: t(`impact.${impact}`), data: `${IMPACT_PREFIX}${impact}:${notice.anchor}` })) };
    case 'deflected':
      return { text: t('deflected') };
    case 'ai_result':
      return { text: t(AI_RESULT_KEYS[notice.result]), ...(notice.result === 'invalid' ? { link: portal() } : {}) };
    case 'phone_saved':
      return { text: t('phoneSaved'), keyboard: mainMenu(locale) };
    case 'phone_taken':
      return { text: t('phoneTaken'), keyboard: mainMenu(locale) };
    case 'phone_matched':
      return { text: t('phoneMatched'), keyboard: mainMenu(locale) };
    case 'phone_unknown':
      return { text: t('phoneUnknown'), keyboard: 'remove' };
    case 'wa_linked':
      return { text: t('waLinked', { name: notice.name }) };
    case 'wa_link_invalid':
      return { text: t('waLinkInvalid'), link: { text: t('buttonPortal'), url: `${hubUrl}/${locale}/settings#whatsapp` } };
    case 'wa_link_taken':
      return { text: t('waLinkTaken') };
    case 'wa_has_answer':
      return { text: t('waHasAnswer', { number: `SUP-${notice.number}` }), template: { name: WA_ANSWER_TEMPLATE, params: [`SUP-${notice.number}`] } };
    case 'phone_not_own':
      return { text: t('phoneNotOwn') };
    case 'staff_help':
      return { text: t('forward.help') };
    case 'forward_empty':
      return { text: t('forward.empty') };
    case 'forward_search':
      return { text: notice.name ? t('forward.searchNamed', { name: shortTitle(notice.name) }) : t('forward.search'), ...guestButton(t, notice) };
    case 'forward_nothing':
      return { text: t('forward.nothing'), ...guestButton(t, notice) };
    case 'forward_choose': {
      const options = notice.options.map((o, i) => ({ text: t('forward.option', { person: shortTitle(o.person), org: shortTitle(o.org) }), data: `${FORWARD_PREFIX}${i}:${notice.anchor}` }));
      return { text: t('forward.choose'), buttons: [...options, ...(guestButton(t, notice).buttons ?? [])] };
    }
    case 'forward_created':
      return {
        text: t('forward.created', { number: notice.number, person: shortTitle(notice.person), url: `${hubUrl}/${locale}/tickets/SUP-${notice.number}` }),
        link: { text: t('buttonPortal'), url: `${hubUrl}/${locale}/agent/tickets/SUP-${notice.number}` },
      };
    case 'forward_created_guest':
      return { text: t('forward.createdGuest', { number: notice.number }), link: { text: t('buttonPortal'), url: `${hubUrl}/${locale}/agent/tickets/SUP-${notice.number}` } };
    case 'forward_expired':
      return { text: t('forward.expired') };
    case 'forward_hidden':
      return { text: t('forward.hidden') };
    case 'forward_failed':
      return { text: t('forward.failed') };
    case 'group_hello':
      return { text: t('group.hello') };
    case 'group_admin':
      return { text: t('group.admin') };
    case 'group_unbound':
      return { text: t('group.unbound') };
    case 'group_ticket_how':
      return { text: t('group.ticketHow', { command: GROUP_TICKET_COMMAND }) };
    case 'group_not_client':
      return { text: t('group.notClient', { command: GROUP_TICKET_COMMAND }) };
    case 'group_created':
      return { text: t('group.created', { number: notice.number }), link: portal(notice.number) };
    case 'group_connect':
      return {
        text: t('group.connect', { title: shortTitle(notice.title || t('group.untitled')) }),
        link: { text: t('group.connectButton'), url: `${hubUrl}/${locale}/agent/settings/channels?group=${notice.threadId}#groups` },
      };
    case 'group_connect_sent':
      return { text: t('group.connectSent') };
    case 'group_linked':
      return { text: t('group.linked', { org: shortTitle(notice.org), command: GROUP_TICKET_COMMAND }) };
    case 'group_unlinked':
      return { text: t('group.unlinked') };
    case 'group_exists':
      return { text: t('group.exists', { number: notice.number }), link: portal(notice.number) };
    case 'group_unconfirmed':
      return { text: t('group.unconfirmed') };
    case 'group_status':
      return { text: t(notice.status === 'resolved' ? 'group.resolved' : 'group.closed', { number: notice.number }), link: portal(notice.number) };
  }
}

/** Команды меню бота (CH-22) в порядке показа. Описания из messages/*.json (channels.bot.commands). */
export const BOT_MENU_COMMANDS = ['new', 'my', 'status', 'lang', 'help', 'unlink', 'login'] as const;

/** Команды меню бота в группах (веха C2): обращение ответом на сообщение и привязка группы. */
export const GROUP_MENU_COMMANDS = ['ticket', 'connect'] as const;

/**
 * Меню команд бота на каждом языке портала и по умолчанию (русский) для остальных языков Telegram: свои списки для
 * личных диалогов и для групп (проверка C2: команды личного диалога в группе не работают).
 */
export function telegramCommandMenus(): { languageCode: Locale | null; scope: 'all_private_chats' | 'all_group_chats'; commands: { command: string; description: string }[] }[] {
  const menu = (locale: Locale, list: readonly string[]) => {
    const t = createTranslator({ locale, messages: channelMessages(locale), namespace: 'channels.bot.commands' });
    return list.map((command) => ({ command, description: t(command as 'new') }));
  };
  const scopes = [
    ['all_private_chats', BOT_MENU_COMMANDS],
    ['all_group_chats', GROUP_MENU_COMMANDS],
  ] as const;
  return scopes.flatMap(([scope, list]) => [
    { languageCode: null, scope, commands: menu('ru', list) },
    ...(['ru', 'uz', 'en'] as const).map((locale) => ({ languageCode: locale, scope, commands: menu(locale, list) })),
  ]);
}
