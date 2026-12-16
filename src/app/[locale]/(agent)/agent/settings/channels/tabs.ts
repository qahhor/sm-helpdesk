// Вкладки раздела "Каналы" по видам каналов (план U1, решение 8, шаг U1-5; решение 0305): одна форма сохранения на
// вкладку и одна полоса "Сохранить" вместо длинной страницы со всеми каналами. Вкладка выбирается параметром адреса
// tab и работает без скриптов. Серверные действия возвращают на страницу с кодом итога (done) или ошибки (error):
// по нему открывается вкладка, где сохраняли. Общий код ошибки (forbidden, invalid_input) вкладки не знает: тогда
// "Все каналы". Сотрудник поддержки (care) видит только группы проектов.

export const CHANNEL_TABS = ['accounts', 'telegram', 'groups', 'whatsapp', 'site', 'telephony', 'recording'] as const;
export type ChannelTab = (typeof CHANNEL_TABS)[number];

const TAB_OF_DONE: Record<string, ChannelTab> = {
  status: 'accounts',
  primary: 'accounts',
  telegram: 'telegram',
  site: 'site',
  origins: 'site',
  profile: 'accounts',
  renamed: 'accounts',
  deleted: 'accounts',
  templates: 'whatsapp',
  billing: 'whatsapp',
  pbx: 'telephony',
  extension: 'telephony',
  recording: 'recording',
  groupLinked: 'groups',
  groupUnlinked: 'groups',
  groupLang: 'groups',
};

const TAB_OF_ERROR: Record<string, ChannelTab> = {
  telegram_off: 'telegram',
  telegram_unavailable: 'telegram',
  telegram_privacy_off: 'telegram',
  telegram_duplicate: 'telegram',
  origin_taken: 'site',
  channel_in_use: 'accounts',
  whatsapp_unavailable: 'whatsapp',
  pbx_off: 'telephony',
  extension_taken: 'telephony',
  reason_required: 'recording',
  warning_required: 'recording',
  group_unavailable: 'groups',
  group_forbidden: 'groups',
  group_bot_admin: 'groups',
};

export type ChannelTabParams = { tab?: string; done?: string; error?: string; at?: string; confirm?: string; group?: string; gq?: string; profile?: string; rename?: string; remove?: string };

const isTab = (value: string | undefined): value is ChannelTab => (CHANNEL_TABS as readonly string[]).includes(value ?? '');
const pick = (map: Record<string, ChannelTab>, code: string | undefined) => (code && Object.hasOwn(map, code) ? map[code] : undefined);

/** Вкладки, доступные роли: администратору все, сотруднику поддержки только группы (веха C2, CH-24). */
export function channelTabsFor(isAdmin: boolean): readonly ChannelTab[] {
  return isAdmin ? CHANNEL_TABS : ['groups'];
}

/** Открытая вкладка: из адреса, иначе по признакам перехода и итогу действия, иначе "Все каналы". */
export function channelsTabOf(params: ChannelTabParams, isAdmin: boolean): ChannelTab {
  if (!isAdmin) return 'groups';
  if (isTab(params.tab)) return params.tab;
  // Действие записи помечает итог и ошибку at=recording (проверка C7, И5).
  if (params.at === 'recording') return 'recording';
  // Подтверждение выключения канала стоит у таблицы аккаунтов; выбор организации у группы (ссылка из бота ?group=).
  if (params.confirm || params.profile || params.rename || params.remove) return 'accounts';
  if (params.group) return 'groups';
  return pick(TAB_OF_DONE, params.done) ?? pick(TAB_OF_ERROR, params.error) ?? 'accounts';
}
