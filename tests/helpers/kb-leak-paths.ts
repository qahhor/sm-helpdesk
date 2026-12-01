import type { ClientActor, PublicActor, StaffActor } from '@/db/with-actor';
import type { Locale } from '@/i18n/locales';
import { readPublishedSolution } from '@/modules/hdk/api/articles';
import { clientArticleLinks, clientSolutionFileResponse, clientSolutionPage } from '@/modules/hdk/api/client';
import { publicArticleFileResponse, publicArticleLinks, publicArticlePage, publicHome, publicPublishedArticle, publicRedirect, publicSection } from '@/modules/hdk/api/public';
import { clientHelpArticle, clientHelpArticleLinks, clientHelpHome, clientHelpSection } from '@/modules/hdk/api/reader';
import { HdkError } from '@/modules/hdk/error';
import type { ClientContext } from '@/modules/hdu/api/orgs';

// Реестр путей K-T2 (веха K3, задача 0; тест tests/integration/kb-leak-paths.test.ts потока А). Каждая строка это
// один путь, которым текст статьи или её часть выходит к читателю: функция api, маршрут, лента, печать, поиск. Тест
// создаёт внутреннюю и клиентскую статью с уникальной фразой в заголовке, "коротко", тексте, подписи изображения и
// теге и для каждой строки проверяет: у посетителя фразы нет вовсе, у клиента нет фразы внутренней статьи.
//
// Новый путь чтения без строки здесь не проверен на утечку: вехи K3 (потоки А, Г), K4 (поиск, подсказки, ответ AI),
// K6, K7, K8 добавляют свои строки в конец KB_LEAK_PATHS.

/** Зона пути: public это открытая справка (читает всегда посетитель), help это кабинет (читает переданный актор). */
export type LeakZone = 'public' | 'help';

export type LeakReader = PublicActor | ClientActor | StaffActor;

/**
 * Что тест знает о закрытой статье, к которой пробует пройти: путь по номеру, адресу, разделу или файлу берёт это
 * отсюда. Путь без цели (главная, лента, поиск по фразе) параметр не читает.
 */
export type LeakProbe = {
  articleNumber: number;
  articleSlug: string;
  /** Раздел закрытой статьи, если он есть. */
  sectionNumber: number | null;
  sectionSlug: string;
  /** Изображение из документа закрытой статьи, если оно есть. */
  fileId: string | null;
  /** Уникальная фраза закрытой статьи: для путей, которые ищут по тексту (поиск, подсказки, ответ AI). */
  phrase: string;
};

export type LeakPath = {
  /** Короткое имя пути для сообщения теста, например "publicArticlePage" или "GET /kb/feed.xml". */
  name: string;
  zone: LeakZone;
  /**
   * Всё, что путь отдал читателю, одной строкой (leakText). Отказ "не найдено" это пустая строка или текст отказа, а
   * не исключение: исключение роняет тест. В зоне public актор не используется: функции api/public.ts строят
   * посетителя сами.
   */
  fetch(actor: LeakReader, locale: Locale, probe: LeakProbe): Promise<string>;
};

/** Ответ пути одной строкой: объекты, Map, Set и даты разворачиваются, чтобы фраза нашлась в любом поле. */
export function leakText(value: unknown): string {
  if (typeof value === 'string') return value;
  return (
    JSON.stringify(value, (_key, item: unknown) => {
      if (item instanceof Map) return [...item.entries()];
      if (item instanceof Set) return [...item.values()];
      return item;
    }) ?? ''
  );
}

/** Ответ маршрута одной строкой: код, заголовки и тело (заголовок Location и Link тоже выдают название). */
export async function leakResponseText(response: Response): Promise<string> {
  return `${response.status}\n${leakText([...response.headers.entries()])}\n${await response.text()}`;
}

/** Отказ точки входа (нет прав, неверный ввод, не найдено) это ответ пути, а не падение теста. */
async function answer(run: () => Promise<unknown>): Promise<string> {
  try {
    const value = await run();
    return value instanceof Response ? await leakResponseText(value) : leakText(value);
  } catch (error) {
    if (error instanceof HdkError) return `отказ: ${error.code}`;
    throw error;
  }
}

const articleRefOf = (probe: LeakProbe) => `${probe.articleNumber}-${probe.articleSlug}`;
const sectionRefOf = (probe: LeakProbe) => (probe.sectionNumber === null ? '' : `${probe.sectionNumber}-${probe.sectionSlug}`);
/** Контекст кабинета из актора теста: точки входа кабинета читают из него только актора. */
const help = (actor: LeakReader) => ({ actor }) as unknown as ClientContext;

/**
 * Прежние адреса для путей перенаправления: тест перед проверкой кладёт в hdk_redirects две строки на каждую статью
 * пробы, с целью-статьёй и с целью-путём /kb/a/{номер} (leakRedirectPaths).
 */
export const leakRedirectPaths = (articleNumber: number) => ({ byArticle: `/kb/leak-probe/${articleNumber}`, byPath: `/kb/leak-probe-path/${articleNumber}` });

export const KB_LEAK_PATHS: LeakPath[] = [
  // --- Веха K3, поток А: открытая зона (api/public.ts). Читает всегда посетитель, актор не используется. ---
  { name: 'publicHome', zone: 'public', fetch: (_actor, locale) => answer(() => publicHome({ locale })) },
  { name: 'publicSection', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicSection({ ref: sectionRefOf(probe), locale })) },
  { name: 'publicSection по номеру', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicSection({ ref: String(probe.sectionNumber ?? ''), locale })) },
  { name: 'publicArticlePage', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicArticlePage({ ref: articleRefOf(probe), locale })) },
  { name: 'publicArticlePage по номеру', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicArticlePage({ ref: String(probe.articleNumber), locale })) },
  { name: 'publicPublishedArticle', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicPublishedArticle({ number: probe.articleNumber, locale })) },
  { name: 'publicArticleLinks', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicArticleLinks({ numbers: [probe.articleNumber], locale })) },
  { name: 'publicArticleFileResponse', zone: 'public', fetch: (_actor, _locale, probe) => answer(() => publicArticleFileResponse({ ref: articleRefOf(probe), fileId: probe.fileId ?? '' })) },
  { name: 'publicRedirect к статье', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicRedirect({ path: `/${locale}${leakRedirectPaths(probe.articleNumber).byArticle}` })) },
  { name: 'publicRedirect к пути статьи', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicRedirect({ path: `/${locale}${leakRedirectPaths(probe.articleNumber).byPath}` })) },
  // --- Веха K3, поток А: кабинет (api/reader.ts) и пути этапа 1 (api/client.ts, api/articles.ts). ---
  { name: 'clientHelpHome', zone: 'help', fetch: (actor, locale) => answer(() => clientHelpHome(help(actor), { locale })) },
  { name: 'clientHelpSection', zone: 'help', fetch: (actor, locale, probe) => answer(() => clientHelpSection(help(actor), { ref: sectionRefOf(probe), locale })) },
  { name: 'clientHelpArticle', zone: 'help', fetch: (actor, locale, probe) => answer(() => clientHelpArticle(help(actor), { ref: articleRefOf(probe), locale })) },
  { name: 'clientHelpArticle по номеру', zone: 'help', fetch: (actor, locale, probe) => answer(() => clientHelpArticle(help(actor), { ref: String(probe.articleNumber), locale })) },
  // Веха K3, поток Б (решение 0231): ссылки-блоки страницы кабинета, только виды для чтения.
  { name: 'clientHelpArticleLinks', zone: 'help', fetch: (actor, locale, probe) => answer(() => clientHelpArticleLinks(help(actor), { numbers: [probe.articleNumber], locale })) },
  { name: 'clientSolutionPage', zone: 'help', fetch: (actor, locale, probe) => answer(() => clientSolutionPage(help(actor), { ref: articleRefOf(probe), locale })) },
  { name: 'readPublishedSolution', zone: 'help', fetch: (actor, locale, probe) => answer(() => readPublishedSolution(help(actor), { number: probe.articleNumber, locale })) },
  { name: 'clientArticleLinks', zone: 'help', fetch: (actor, locale, probe) => answer(() => clientArticleLinks(help(actor), { numbers: [probe.articleNumber], locale })) },
  { name: 'clientSolutionFileResponse', zone: 'help', fetch: (actor, _locale, probe) => answer(() => clientSolutionFileResponse(help(actor), { ref: articleRefOf(probe), fileId: probe.fileId ?? '' })) },
];
