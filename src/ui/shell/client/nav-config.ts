// Разделы кабинета клиента: ровно четыре пункта, пятый ломает нижнюю панель на ширине 320-360 (решение 0231, п. 12).
// С U1-2б "Справка" стоит вместо "Профиля" (план U1, решение 4; решения 0297 и 0302): профиль в меню под аватаром,
// как в Smartup Web (снимок 3.11), чат с поддержкой значком в шапке и кнопкой на главной.
// Подписи лежат в сообщениях: client.nav.<key>.

export const CLIENT_NAV = [
  { key: 'home', href: '/', icon: 'House' },
  { key: 'tickets', href: '/tickets', icon: 'MessageSquareText' },
  { key: 'help', href: '/help', icon: 'BookOpen' },
  { key: 'ideas', href: '/ideas', icon: 'Lightbulb' },
] as const satisfies readonly { key: string; href: string; icon: string }[];

export type ClientNavKey = (typeof CLIENT_NAV)[number]['key'];
export type ClientNavItem = { key: ClientNavKey; href: string; label: string };

/** Открыт ли раздел: главная только по точному адресу, остальные вместе с вложенными страницами. */
export function isActive(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

export type ClientMenuKey = 'profile' | 'channels' | 'organization';

/**
 * Пункты меню под аватаром (имя и организацию показывает само меню, выход стоит последним): профиль всем; каналы связи,
 * когда включён хотя бы один канал с привязкой в профиле (Telegram или WhatsApp); организация только администратору
 * клиента (FR-ID-08).
 */
export function clientMenuLinks({ orgAdmin, channels }: { orgAdmin: boolean; channels: boolean }): { key: ClientMenuKey; href: string }[] {
  return [
    { key: 'profile', href: '/settings' },
    ...(channels ? [{ key: 'channels' as const, href: '/settings#channels' }] : []),
    ...(orgAdmin ? [{ key: 'organization' as const, href: '/org' }] : []),
  ];
}

/** Кука устройства: подсказки первого входа уже показывались раскрытыми, дальше они одной строкой. */
export const HINTS_FOLDED_COOKIE = 'hub_hints_folded';

/**
 * Подсказки первого входа на главной (UX-C-14): до "Понятно" при первом показе на устройстве раскрыты, потом свёрнуты в
 * одну строку (план U1, решение 4). После "Понятно" их нет.
 */
export function hintsView({ pending, folded }: { pending: boolean; folded: boolean }): 'open' | 'folded' | 'hidden' {
  if (!pending) return 'hidden';
  return folded ? 'folded' : 'open';
}
