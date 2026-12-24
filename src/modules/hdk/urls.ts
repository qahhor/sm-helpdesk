import type { Locale } from '@/i18n/locales';
import { ARTICLE_NUMBER_MAX } from './pref';

// Модуль hdk: единственный построитель адресов справки (веха K3, задача 0; решения 1 и 2 плана K3). Чистые функции
// без базы и без server-only: их вызывают страницы обеих зон, лента, очередь сброса кеша и поиск K4. Адрес статьи
// входит в ключ кеша Cloudflare: расхождение в одном знаке оставило бы устаревшую страницу, поэтому строка адреса
// нигде больше не собирается.
//
// Статья и раздел ищутся по номеру, slug только сверяется: неверный или прежний slug перенаправляется на действующий.
// Раздела в адресе статьи нет. Часть адреса статьи разбирает parseSolutionRef (slug.ts), раздела parseSectionRef.
//
// K4 добавляет свои функции в конец файла (стык вех).

/** Часть адреса после /a/ или /s/: номер и slug через дефис; без slug только номер. */
export function articleRef(number: number, slug: string): string {
  return slug ? `${number}-${slug}` : String(number);
}

/** Главная открытой справки. */
export function publicHomePath(locale: Locale): string {
  return `/${locale}/kb`;
}

/** Лента RSS открытой справки. */
export function publicFeedPath(locale: Locale): string {
  return `${publicHomePath(locale)}/feed.xml`;
}

export function publicReleasesPath(locale: Locale): string {
  return `/${locale}/releases`;
}

export function publicReleasePath(locale: Locale, version: string): string {
  return `${publicReleasesPath(locale)}/${version}`;
}

export function publicReleaseFeedPath(locale: Locale): string {
  return `${publicReleasesPath(locale)}/feed.xml`;
}

/** Раздел открытой справки. */
export function publicSectionPath(locale: Locale, number: number, slug: string): string {
  return `${publicHomePath(locale)}/s/${articleRef(number, slug)}`;
}

/** Статья открытой справки. */
export function publicArticlePath(locale: Locale, number: number, slug: string): string {
  return `${publicHomePath(locale)}/a/${articleRef(number, slug)}`;
}

/** Версия статьи открытой справки для печати. */
export function publicPrintPath(locale: Locale, number: number, slug: string): string {
  return `${publicArticlePath(locale, number, slug)}/print`;
}

/** Статья в кабинете клиента. */
export function helpArticlePath(locale: Locale, number: number, slug: string): string {
  return `/${locale}/help/a/${articleRef(number, slug)}`;
}

/** Раздел в кабинете клиента. */
export function helpSectionPath(locale: Locale, number: number, slug: string): string {
  return `/${locale}/help/s/${articleRef(number, slug)}`;
}

// --- План HDK3, часть Б: чтение базы знаний в рабочем месте сотрудника ---

/** Первый экран базы знаний сотрудника. */
export function staffKbHomePath(locale: Locale): string {
  return `/${locale}/agent/kb/read`;
}

/** База: разделы и статьи без раздела. */
export function staffKbSpacePath(locale: Locale, code: string): string {
  return `${staffKbHomePath(locale)}/b/${code}`;
}

export function staffKbSectionPath(locale: Locale, number: number, slug: string): string {
  return `${staffKbHomePath(locale)}/s/${articleRef(number, slug)}`;
}

export function staffKbArticlePath(locale: Locale, number: number, slug: string): string {
  return `${staffKbHomePath(locale)}/a/${articleRef(number, slug)}`;
}

/**
 * Часть адреса после /s/: номер раздела и необязательный slug. Не адрес раздела: null. Правило то же, что у статьи
 * (parseSolutionRef): номер без ведущего нуля и не больше ARTICLE_NUMBER_MAX, slug из строчной латиницы, цифр и
 * одиночных дефисов. Косая черта, процент, точка и заглавные буквы не проходят.
 */
export function parseSectionRef(ref: string): { number: number; slug: string } | null {
  const match = /^([1-9][0-9]{0,11})(?:-([a-z0-9]+(?:-[a-z0-9]+)*))?$/.exec(ref);
  // Знак конца строки "$" в JavaScript без флага m не пропускает перевод строки на конце; проверка длины страхует.
  if (!match || match[0].length !== ref.length) return null;
  const number = Number(match[1]);
  if (number > ARTICLE_NUMBER_MAX) return null;
  return { number, slug: match[2] ?? '' };
}

/**
 * Полный адрес из адреса портала и внутреннего пути: ровно одна косая черта на стыке и в самом пути, сколько бы их
 * ни было на конце base и в path. Двойная черта в начале пути не уводит на другой узел. Строка запроса и якорь не
 * меняются.
 */
export function absoluteUrl(base: string, path: string): string {
  const cut = path.search(/[?#]/);
  const pathname = cut < 0 ? path : path.slice(0, cut);
  const rest = cut < 0 ? '' : path.slice(cut);
  return `${base.replace(/\/+$/, '')}/${pathname.replace(/^\/+/, '').replace(/\/{2,}/g, '/')}${rest}`;
}

// --- Веха K4, поток Д: страницы поиска по справке ---

/** Поиск открытой справки; запрос в строке ?q=. */
export function publicSearchPath(locale: Locale, query?: string): string {
  return `${publicHomePath(locale)}/search${query ? `?${new URLSearchParams({ q: query })}` : ''}`;
}

/** Поиск справки в кабинете клиента; запрос в строке ?q=. */
export function helpSearchPath(locale: Locale, query?: string): string {
  return `/${locale}/help/search${query ? `?${new URLSearchParams({ q: query })}` : ''}`;
}

/** Версия статьи для печати в кабинете клиента (веха K3, задача Г3). */
export function helpPrintPath(locale: Locale, number: number, slug: string): string {
  return `${helpArticlePath(locale, number, slug)}/print`;
}

// --- EXT1-4d: отдельные справки (KX-2; решение 0347). Адреса статей и разделов общие (/kb/a, /kb/s), своя у справки
// только главная, поиск с параметром site и файлы для поисковиков и AI. ---

/** Главная отдельной справки. */
export function publicSitePath(locale: Locale, code: string): string {
  return `${publicHomePath(locale)}/${code}`;
}

/** llms.txt общей справки (все языки). */
export function publicLlmsPath(): string {
  return '/llms.txt';
}

/** Полный текст открытых статей для AI (все языки). */
export function publicLlmsFullPath(): string {
  return '/llms-full.txt';
}

/** llms.txt отдельной справки (все языки). */
export function publicSiteLlmsPath(code: string): string {
  return `/sites/${code}/llms.txt`;
}

/** Карта сайта отдельной справки (все языки). */
export function publicSiteSitemapPath(code: string): string {
  return `/sites/${code}/sitemap.xml`;
}
