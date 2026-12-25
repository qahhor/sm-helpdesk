import 'server-only';
import { listReleaseInput, releaseInput, releaseDetailTx, releaseListTx } from '../core/release-reader';
import { headers } from 'next/headers';
import { cache } from 'react';
import { listActiveModules } from '@/modules/hdr/api';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { type PublicActor, type SystemActor, withActor } from '@/db/with-actor';
import { getEnv } from '@/env';
import { LOCALES, type Locale } from '@/i18n/locales';
import { publicAnswerSpend } from '@/modules/hda/api/budget';
import { consumeRateLimit, problemResponse, readSetting } from '@/modules/hdc/api';
import { getBotCheck } from '@/security/bot-check';
import { publishedByNumberTx } from '../core/articles';
import { articleLocationsTx, type DiscoveryPage, llmsCopiesTx, releaseLocationsTx, sectionLocationsTx, type SpaceScope } from '../core/discovery';
import { activeDomain, helpSiteByCodeTx, helpSiteByDomainTx, helpSiteOfSpaceCodeTx, helpSitesTx, type HelpSiteRow } from '../core/help-sites';
import { spaceTextsTx } from '../core/spaces';
import { baseHostOf, shortSitePath, type SiteAddress, siteBaseUrl } from '../site-address';
import { inBatches, indexHomes, type LlmsArticle, llmsFull, llmsIndex, siteSitemap } from '../discovery';
import { markdownParts } from '../transfer/markdown';
import { absoluteUrl, publicSitePath } from '../urls';
import { addFeedbackTx } from '../core/feedback';
import { type FeedItem, feedItemsTx } from '../core/feed';
import { mediaByIdTx } from '../core/media';
import { apiTreeTx, homeTx, type ReaderApiTree, type ReaderNav, readerNavTx, publicPopularIdsTx, publicPopularTx, type ReaderArticle, readerAddressByIdTx, readerHasFileTx, type ReaderHome, readerLinkTargetsTx, type ReaderPopularCard, type ReaderSection } from '../core/reader';
import { type ReaderZone, resolveArticle, resolveSection } from './reader-pages';
import { countHitTx, redirectByPathTx } from '../core/redirects';
import { safeParseSolutionDoc, type SolutionDoc } from '../doc-schema';
import { ARTICLE_LINK_MAX, MAX_BLOCKS } from '../doc-rules';
import { HdkError, parseOrThrow } from '../error';
import { buildReleaseRss, buildRss } from '../feed';
import { ARTICLE_NUMBER_MAX, asPopularQueries, FEEDBACK_REASONS, HELP_SITE_CODE_PATTERN, KB_POPULAR_QUERIES_SETTING, PRODUCT_VERSION_PATTERN, READER_TYPES, type SiteFooterLink, type SiteHomeBlock } from '../pref';
import type { HelpSiteAccent } from '../schema';
import { parseSolutionRef } from '../slug';
import { publicArticlePath, publicSectionPath } from '../urls';
import { type AnswerDeps, type AnswerView, type AskResult, answerAvailable, askAs, askInput, DEFAULT_ANSWER_DEPS, KB_ANSWER_PUBLIC_DAY_RATE, KB_ANSWER_PUBLIC_RATE, prepareAnswer, rateAnswer, readAs } from './answer';
import { KB_SEARCH_LIMIT_MAX, KB_SEARCH_QUERY_MAX, type KbSearchResult, type KbTitleSuggestion, searchKbAs, suggestTitlesAs } from './kb-search';
import { type KbSearchPayloadJson, visitorSearchPayload } from './kb-search-payload';
import { streamMediaResponse } from './media';

// Модуль hdk, слой api для открытых страниц (веха K0, задача 1; ТЗ KB-01, 18.10; решение 0190). Единственное место,
// где строится актор public: функции файла актора параметром не принимают, поэтому страница не может передать
// другого. Текст статьи только из hdk_published, и политика отдаёт посетителю только строки с audience = 'public'.
// Страниц, которые это вызывают, в K0 нет (открытая справка строится в K3); функции нужны тестам и следующим вехам.

/** Посетитель без входа: без пользователя, организации и адреса. */
const VISITOR: PublicActor = Object.freeze({ type: 'public' });

export { siteBaseUrl } from '../site-address';
export { discoveryResponse, indexHomes, languageLinks, languageSitemap, llmsIndex, SITEMAP_SIZE, sitemapIndex, sitemapParts } from '../discovery';
export type { DiscoveryPage } from '../core/discovery';

/** Общая справка без отдельных справок (EXT1-4d, решение 0347): их пространства исключаются из карты сайта и llms.txt. */
async function mainScopeTx(tx: Tx): Promise<SpaceScope> {
  return { except: (await helpSitesTx(tx)).map((site) => site.spaceId) };
}

export function publicDiscoveryPages() {
  return withActor(VISITOR, async tx => {
    const scope = await mainScopeTx(tx);
    return [...indexHomes(), ...await articleLocationsTx(tx, undefined, scope), ...await sectionLocationsTx(tx, undefined, scope), ...await releaseLocationsTx(tx)];
  });
}

// --- EXT1-4d: отдельные справки (KX-2; миграция 0327, решение 0347). Справка это открытое пространство со своей
// главной /{язык}/kb/{code}, цветом полосы и файлами /sites/{code}/llms.txt и sitemap.xml. Адреса статей и разделов
// общие. Видимость справки решает политика под актором посетителя: пространство, не открытое посетителю, не найдено. ---

/** Справка на странице: адрес главной, название на языке страницы и цвет полосы. */
export type PublicSiteRef = { code: string; name: string; accent: HelpSiteAccent; /** Свой домен, когда он работает (план HDK3, Д3). */ domain: string | null };
export type PublicSiteHome = { site: PublicSiteRef & { description: string; homeBlocks: SiteHomeBlock[] }; home: ReaderHome;
  /** План HDK3, В3: дерево методов базы "Документация API"; у справки null. */
  api: ReaderApiTree | null };

const siteCode = z.string().regex(HELP_SITE_CODE_PATTERN);
const siteHomeInput = z.strictObject({ code: siteCode, locale: z.enum(LOCALES) });

/** Главная отдельной справки по адресу /{язык}/kb/{code}; справки нет или она не видна посетителю: null. */
export async function publicHelpSite(input: { code: string; locale: Locale }): Promise<PublicSiteHome | null> {
  const parsed = siteHomeInput.safeParse(input);
  if (!parsed.success) return null;
  return withActor(VISITOR, async (tx) => {
    const site = await helpSiteByCodeTx(tx, parsed.data.code);
    if (!site) return null;
    const home = await homeTx(tx, parsed.data.locale, site.spaceId);
    const space = home.spaces[0];
    if (!space) return null;
    return { site: { code: site.code, name: space.name, description: space.description, accent: site.accent, domain: activeDomain(site), homeBlocks: site.homeBlocks }, home, api: await apiTreeTx(tx, site.spaceId, parsed.data.locale) };
  });
}

/** Справка пространства статьи или раздела для полосы и крошек; общая справка: null. */
async function siteOfSpace(spaceCode: string, name: string): Promise<PublicSiteRef | null> {
  const site = await withActor(VISITOR, (tx) => helpSiteOfSpaceCodeTx(tx, spaceCode));
  return site ? { code: site.code, name, accent: site.accent, domain: activeDomain(site) } : null;
}

/** Сайт базы на своём домене: что показать и где он. */
export type PublicHostSite = PublicSiteRef & { footerLinks: SiteFooterLink[]; spaceCode: string };

/** База, чей домен стоит в запросе; домена нет или база не открыта посетителю: null. */
export async function publicSiteByHost(host: string): Promise<PublicHostSite | null> {
  return withActor(VISITOR, async (tx) => {
    const site = await helpSiteByDomainTx(tx, host);
    if (!site) return null;
    const names = (await spaceTextsTx(tx, [site.spaceId])).get(site.spaceId)?.names ?? {};
    return { code: site.code, name: names.ru ?? site.code, accent: site.accent, domain: activeDomain(site), footerLinks: site.footerLinks, spaceCode: site.spaceCode };
  });
}

export type PublicHost = {
  /** Чужой узел, за которым нет открытой базы: страницы отвечают "не найдено". */
  unknown: boolean;
  /** База этого домена; на портале null. */
  site: PublicHostSite | null;
  /** Для ссылок в браузере; на портале null. */
  address: SiteAddress | null;
  /** Начало канонических адресов: домен базы или портал. */
  base: string;
  /** Адрес страницы на этом узле. */
  path: (path: string) => string;
};

/**
 * Узел запроса (план HDK3, Д4): портал или домен базы. Из заголовков берётся только Host, соответствие "домен - база"
 * читается из базы на каждый запрос. Вне запроса (задачи, тесты) это портал.
 */
export const publicHost = cache(async (): Promise<PublicHost> => {
  const portal = getEnv().HUB_URL;
  let header: string | null = null;
  try {
    header = (await headers()).get('host');
  } catch (error) {
    // Вне запроса узла нет; прерывание сборки страницы Next.js пробрасывается дальше.
    if (error instanceof Error && 'digest' in error) throw error;
  }
  const host = baseHostOf(header, getEnv().HUB_DOMAIN);
  if (!host) return { unknown: false, site: null, address: null, base: portal, path: (path) => path };
  const site = await publicSiteByHost(host);
  const base = siteBaseUrl(portal, host);
  if (!site) return { unknown: true, site: null, address: null, base, path: (path) => path };
  const address = { code: site.code, portal };
  return { unknown: false, site, address, base, path: (path) => shortSitePath(path, address) };
});

/**
 * Страница статьи или раздела на этом узле. На домене базы видны только её статьи; на портале статья базы со своим
 * работающим доменом перенаправляет на него: у страницы один адрес.
 */
async function onThisHost<T extends { kind: string }>(found: (T & { site: PublicSiteRef | null }) | null, path: () => string): Promise<(T & { site: PublicSiteRef | null }) | ReaderMoved | null> {
  if (!found) return null;
  const host = await publicHost();
  if (host.unknown) return null;
  if (host.site) return found.site?.code === host.site.code ? found : null;
  if (!found.site?.domain) return found;
  const portal = getEnv().HUB_URL;
  return { kind: 'moved', to: absoluteUrl(siteBaseUrl(portal, found.site.domain), shortSitePath(path(), { code: found.site.code, portal })) };
}
const movedHere = async (found: ReaderMoved): Promise<ReaderMoved | null> => {
  const host = await publicHost();
  return host.unknown ? null : { ...found, to: host.path(found.to) };
};

/**
 * Можно ли Caddy выпустить или продлить сертификат на имя: да только для домена открытой базы не в архиве. Читает
 * посетитель, поэтому закрытая и архивная база имени не получают. Состояние домена не важно: сертификат нужен до
 * проверки "Работает".
 */
export async function domainMayHaveCertificate(name: string): Promise<boolean> {
  const domain = baseHostOf(name, getEnv().HUB_DOMAIN);
  return domain !== null && domain === name.toLowerCase() && (await publicSiteByHost(domain)) !== null;
}

/** Адреса сайта базы: на работающем домене короткие, иначе на портале. */
function siteUrls(site: HelpSiteRow): { base: string; path: (path: string) => string } {
  const portal = getEnv().HUB_URL;
  const domain = activeDomain(site);
  return domain ? { base: siteBaseUrl(portal, domain), path: (path) => shortSitePath(path, { code: site.code, portal }) } : { base: portal, path: (path) => path };
}

/** Страницы карты отдельной справки: её главная на каждом языке, разделы и статьи её пространства. */
async function siteDiscovery(code: string): Promise<{ site: HelpSiteRow; pages: DiscoveryPage[]; sections: DiscoveryPage[] } | null> {
  if (!siteCode.safeParse(code).success) return null;
  return withActor(VISITOR, async (tx) => {
    const site = await helpSiteByCodeTx(tx, code);
    if (!site) return null;
    const scope = { only: [site.spaceId] };
    const sections = await sectionLocationsTx(tx, undefined, scope);
    const homes = LOCALES.map((locale) => ({ key: 'site-' + site.code, locale, path: publicSitePath(locale, site.code), title: site.code }));
    return { site, sections, pages: [...homes, ...(await articleLocationsTx(tx, undefined, scope)), ...sections] };
  });
}

/** sitemap.xml отдельной справки (/sites/{code}/sitemap.xml): только её страницы. Справки нет: null. */
export async function publicSiteSitemap(code: string): Promise<string | null> {
  const found = await siteDiscovery(code);
  if (!found) return null;
  const { base, path } = siteUrls(found.site);
  return siteSitemap(base, found.pages.map((page) => ({ ...page, path: path(page.path) })));
}

/** llms.txt отдельной справки (/sites/{code}/llms.txt): главная, разделы и статьи только её пространства. */
export async function publicSiteLlms(code: string): Promise<string | null> {
  const found = await siteDiscovery(code);
  if (!found) return null;
  const rows = await withActor(VISITOR, (tx) => llmsCopiesTx(tx, { only: [found.site.spaceId] }));
  const name = (await publicHelpSite({ code, locale: 'ru' }))?.site.name ?? code;
  const { base, path } = siteUrls(found.site);
  return llmsIndex(
    base,
    { sections: found.sections.map((section) => ({ ...section, path: path(section.path) })), articles: rows.map((row) => ({ locale: row.locale, path: path(publicArticlePath(row.locale, row.number, row.slug)), title: row.title, summary: row.summary })) },
    { title: name, homePath: (locale: Locale) => path(publicSitePath(locale, code)) },
  );
}

/** Адреса отдельных справок для robots.txt и индекса карт сайта портала. У базы на своём домене карта стоит на нём. */
export async function publicSiteCodes(): Promise<string[]> {
  return withActor(VISITOR, async (tx) => (await helpSitesTx(tx)).filter((site) => !activeDomain(site)).map((site) => site.code));
}

const viewInput = z.strictObject({ number: z.int().positive().max(ARTICLE_NUMBER_MAX), locale: z.enum(LOCALES) });

/**
 * Статья с копией этого номера и языка, опубликованной для всех (веха K8, KB-53): идентификатор для записи просмотра
 * открытой справки или null. Видимость проверяют политики hdk_published от посетителя.
 */
export async function publicViewArticleId(input: unknown): Promise<string | null> {
  const parsed = viewInput.safeParse(input);
  if (!parsed.success) return null;
  const copy = await withActor(VISITOR, (tx) => publishedByNumberTx(tx, parsed.data.number, parsed.data.locale));
  return copy && copy.audience === 'public' ? copy.articleId : null;
}

export function publicSectionLocations() {
  return withActor(VISITOR, async tx => sectionLocationsTx(tx, undefined, await mainScopeTx(tx)));
}

/** Открытые статьи для llms.txt (план IMP2, решение 9): адрес, заголовок и "Коротко" копий, видимых посетителю. */
export async function publicLlmsArticles(): Promise<LlmsArticle[]> {
  const rows = await withActor(VISITOR, async (tx) => llmsCopiesTx(tx, await mainScopeTx(tx)));
  return rows.map((row) => ({ locale: row.locale, path: publicArticlePath(row.locale, row.number, row.slug), title: row.title, summary: row.summary }));
}

/**
 * llms-full.txt (план IMP2, решение 9): тексты открытых статей в Markdown тем же преобразованием, что маршрут .md
 * (markdownParts), подряд. Документ, не прошедший схему, пропускается. Ссылки на статьи только на видимые посетителю.
 */
export async function publicLlmsFull(): Promise<string> {
  const base = getEnv().HUB_URL;
  const rows = await withActor(VISITOR, async (tx) => llmsCopiesTx(tx, await mainScopeTx(tx)));
  const copies = rows.flatMap((row) => {
    const doc = safeParseSolutionDoc(row.doc);
    return doc.success ? [{ ...row, doc: doc.data }] : [];
  });
  const links = new Map<Locale, Map<number, { title: string; href: string }>>();
  for (const locale of LOCALES) {
    const numbers = [...new Set(copies.filter((copy) => copy.locale === locale).flatMap((copy) => copy.doc.blocks.flatMap((block) => (block.type === 'articleLink' ? [block.attrs.articleNumber] : []))))];
    // Пачками по пределу входа: статьи сверх первых MAX_BLOCKS не теряют адрес (Б5 решения 0513).
    const found = new Map<number, { title: string; href: string }>();
    for (const batch of inBatches(numbers, MAX_BLOCKS)) for (const [n, target] of await publicArticleLinks({ numbers: batch, locale })) found.set(n, target);
    links.set(locale, found);
  }
  return llmsFull(copies.map((copy) => {
    const address = absoluteUrl(base, publicArticlePath(copy.locale, copy.number, copy.slug));
    return markdownParts({
      scope: 'article', locale: copy.locale, title: copy.title, images: {},
      articles: [{ number: copy.number, title: copy.title, locale: copy.locale, productVersion: copy.productVersion, publishedOn: copy.publishedOn.toISOString(), summary: copy.summary, doc: copy.doc, url: address, sections: [] }],
      articleLinks: Object.fromEntries([...(links.get(copy.locale) ?? new Map())].map(([n, target]) => [String(n), absoluteUrl(base, target.href)])),
    }, (file) => address + '/files/' + file).text;
  }));
}

const locationInput = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('article'), number: z.int().positive().max(ARTICLE_NUMBER_MAX) }),
  z.strictObject({ kind: z.literal('section'), number: z.int().positive().max(ARTICLE_NUMBER_MAX) }),
  z.strictObject({ kind: z.literal('release'), version: z.string().regex(PRODUCT_VERSION_PATTERN) }),
]);

export function publicLocations(input: unknown) {
  const parsed = locationInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const target = parsed.data;
  return withActor(VISITOR, tx => {
    if (target.kind === 'article') return articleLocationsTx(tx, target.number);
    if (target.kind === 'section') return sectionLocationsTx(tx, target.number);
    return releaseLocationsTx(tx, target.version);
  });
}

const navInput = z.strictObject({ space: z.string().max(40), section: z.number().int().positive().nullable(), locale: z.enum(LOCALES) });

/** Дерево справки у статьи и раздела (план HDK3, Е1): только разделы и статьи, видимые посетителю. */
export async function publicNav(input: z.input<typeof navInput>): Promise<ReaderNav | null> {
  const parsed = navInput.safeParse(input);
  return parsed.success ? withActor(VISITOR, (tx) => readerNavTx(tx, parsed.data)) : null;
}

/** Отдельные справки для общей главной (план HDK3, Е3): название, описание и адрес главной. */
export async function publicSites(locale: Locale): Promise<{ code: string; name: string; description: string; href: string }[]> {
  return withActor(VISITOR, async (tx) => {
    const sites = await helpSitesTx(tx);
    const texts = await spaceTextsTx(tx, sites.map((site) => site.spaceId));
    return sites.map((site) => {
      const { names = {}, descriptions = {} } = texts.get(site.spaceId) ?? {};
      const { base, path } = siteUrls(site);
      return { code: site.code, name: names[locale] ?? names.ru ?? site.code, description: descriptions[locale] ?? descriptions.ru ?? '', href: activeDomain(site) ? absoluteUrl(base, path(publicSitePath(locale, site.code))) : publicSitePath(locale, site.code) };
    });
  });
}

/** Модули выпусков для отбора: только те, что есть в списке. */
export async function publicReleaseModules(locale: Locale, ids: readonly string[]): Promise<{ moduleId: string; name: string }[]> {
  return (await listActiveModules(VISITOR, locale)).filter((item) => ids.includes(item.moduleId)).map(({ moduleId, name }) => ({ moduleId, name }));
}

export { filterReleases, releaseFilterOf } from '../release-filter';

export async function publicReleases(input: unknown) {
  const parsed = listReleaseInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return withActor(VISITOR, (tx) => releaseListTx(tx, VISITOR, parsed.data.locale));
}

export async function publicRelease(input: unknown) {
  const parsed = releaseInput.safeParse(input);
  if (!parsed.success) return null;
  return withActor(VISITOR, (tx) => releaseDetailTx(tx, VISITOR, parsed.data));
}

/** Публичная статья для открытой страницы: только поля, нужные отрисовке. Счётчиков и модулей нет. */
export type PublicArticle = {
  number: number;
  locale: Locale;
  originalLocale: Locale;
  title: string;
  slug: string;
  doc: SolutionDoc;
  isMachine: boolean;
  isOutdated: boolean;
  publishedOn: Date;
};

const articleInput = z.strictObject({ number: z.int().positive().max(ARTICLE_NUMBER_MAX), locale: z.enum(LOCALES) });

/** The editor links to an existing reader copy of this exact language, including labelled machine translations. */
export async function publicCopyPath(input: unknown) {
  const parsed = articleInput.safeParse(input);
  if (!parsed.success) return null;
  const { number, locale } = parsed.data;
  const row = await withActor(VISITOR, tx => publishedByNumberTx(tx, number, locale));
  if (!row || row.audience !== 'public' || !READER_TYPES.some(type => type === row.type) || !safeParseSolutionDoc(row.doc).success) return null;
  return publicArticlePath(locale, number, row.slug);
}

/** Опубликованная для всех статья по номеру и языку. Клиентская, внутренняя, архивная и черновик: null. */
export async function publicPublishedArticle(input: { number: number; locale: Locale }): Promise<PublicArticle | null> {
  const parsed = articleInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const row = await withActor(VISITOR, (tx) => publishedByNumberTx(tx, parsed.data.number, parsed.data.locale));
  // Политика уже отсекла всё, кроме public; проверка здесь страхует от ошибки в политике.
  if (!row || row.audience !== 'public') return null;
  const doc = safeParseSolutionDoc(row.doc);
  if (!doc.success) return null;
  return {
    number: row.articleNumber,
    locale: row.locale,
    originalLocale: row.originalLocale,
    title: row.title,
    slug: row.slug,
    doc: doc.data,
    isMachine: row.isMachine,
    isOutdated: row.isOutdated,
    publishedOn: row.publishedOn,
  };
}

// --- Веха K3 "Чтение", задача 0: договор потоков. Сигнатуры и типы ниже не меняются; тела вызывают ядро, которое
// пишут потоки (чтение и адреса: поток А, лента: поток Г, оценки: поток В). Актора параметром не принимает ни одна
// функция. K4 добавляет свои блоки поиска и ответа в конец файла (сначала поток А вехи K4, затем поток В). ---

export type { FeedItem } from '../core/feed';
export type { ReaderArticle, ReaderArticleCard, ReaderCrumb, ReaderHome, ReaderPopularCard, ReaderSection, ReaderSectionCard } from '../core/reader';
// Адреса справки строит только urls.ts: страницы открытой зоны берут построитель отсюда (правило границы (public)).
export {
  absoluteUrl,
  articleRef,
  helpArticlePath,
  helpSectionPath,
  parseSectionRef,
  publicArticlePath,
  publicFeedPath,
  publicHomePath,
  publicPrintPath,
  publicReleasePath,
  publicReleasesPath,
  publicSearchPath,
  publicSectionPath,
  publicSiteLlmsPath,
  publicSitePath,
  publicSiteSitemapPath,
} from '../urls';

/** Статья или раздел найдены по номеру, но адрес устарел: страница отвечает перенаправлением на to (внутренний путь). */
export type ReaderMoved = { kind: 'moved'; to: string };

/**
 * Система читает только то, чего посетитель не видит и что не является текстом статьи (общие ограничения плана K3):
 * строку перенаправления и файл после проверки видимой копии. Признак архивной статьи читает api/reader-pages.ts.
 * Порядок "Популярного" главной (план KB1, решение 7): только идентификаторы статей с копией для всех.
 */
const SYSTEM: SystemActor = { type: 'system', job: 'kb.public', wide: 'portal' };

/**
 * Открытая зона: читает посетитель, адреса /{locale}/kb/..., архивной признаётся только статья, бывшая публичной
 * (номер клиентской и внутренней статьи не выдаёт себя перенаправлением, решение 4 плана K3).
 */
const PUBLIC_ZONE: ReaderZone = Object.freeze({ reader: VISITOR, articlePath: publicArticlePath, sectionPath: publicSectionPath, archivedAudiences: ['public'] as const });

const localeInput = z.strictObject({ locale: z.enum(LOCALES) });
const popularInput = z.strictObject({ locale: z.enum(LOCALES), site: z.string().regex(HELP_SITE_CODE_PATTERN).optional() });
const refInput = z.strictObject({ ref: z.string().max(200), locale: z.enum(LOCALES) });

/** Главная открытой справки: публичные пространства и их разделы. */
export async function publicHome(input: { locale: Locale }): Promise<ReaderHome> {
  const parsed = localeInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  // Отдельные справки (EXT1-4d) на общей главной не показываются: у них своя главная.
  return withActor(VISITOR, async (tx) => {
    const sites = new Set((await helpSitesTx(tx)).map((site) => site.spaceCode));
    const home = await homeTx(tx, parsed.data.locale);
    return { spaces: home.spaces.filter((space) => !sites.has(space.code)) };
  });
}

/** "Часто ищут" на главной открытой справки (решение 0389 п. 29): фразы администратора на языке страницы. */
export async function publicPopularQueries(locale: Locale): Promise<string[]> {
  if (!(LOCALES as readonly string[]).includes(locale)) throw new HdkError('invalid_input');
  return asPopularQueries(await readSetting(KB_POPULAR_QUERIES_SETTING))[locale];
}

/**
 * "Популярное" главной открытой справки (план KB1, решение 7; макет 18.9): до 6 статей для всех по положительным оценкам
 * и просмотрам за 30 дней, пока данных мало по дате публикации. Порядок считает система функцией app.kb_public_popular
 * (миграция 0306): оценки и просмотры посетителю закрыты, а система получает только идентификаторы, не текст статьи.
 * Заголовок, "коротко" и адрес читает посетитель из копий, видимых ему. Одинаково для всех посетителей, не кешируется.
 */
export async function publicPopular(input: { locale: Locale; site?: string }): Promise<ReaderPopularCard[]> {
  const parsed = popularInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  // Общая справка без статей отдельных справок, отдельная справка только со своими (EXT1-4d); отбор до предела 6.
  const sites = await withActor(VISITOR, (tx) => helpSitesTx(tx));
  const own = parsed.data.site ? sites.find((site) => site.code === parsed.data.site) : undefined;
  if (parsed.data.site && !own) return [];
  const scope = own ? { spaces: [own.spaceId], only: true } : { spaces: sites.map((site) => site.spaceId), only: false };
  const ids = await withActor(SYSTEM, (tx) => publicPopularIdsTx(tx, scope));
  return withActor(VISITOR, (tx) => publicPopularTx(tx, ids, parsed.data.locale));
}

/**
 * Раздел по адресу /kb/s/{ref}. Не адрес раздела и раздел, не видимый посетителю: null. Раздел найден по номеру, а
 * slug в адресе другой (прежнее название, адрес без slug): moved на действующий адрес (KB-42).
 */
export async function publicSection(input: { ref: string; locale: Locale }): Promise<(ReaderSection & { site: PublicSiteRef | null }) | ReaderMoved | null> {
  const parsed = refInput.safeParse(input);
  if (!parsed.success) return null;
  const { ref, locale } = parsed.data;
  const found = await resolveSection(PUBLIC_ZONE, ref, locale);
  if (found?.kind !== 'section') return found ? movedHere(found) : null;
  return onThisHost({ ...found, site: await siteOfSpace(found.space.code, found.space.name) }, () => publicSectionPath(locale, found.number, found.slug));
}

/**
 * Статья по адресу /kb/a/{ref} на языке страницы или по цепочке языков. Клиентская, внутренняя, архивная статья,
 * черновик и неверный номер неотличимы: null. Статья найдена по номеру, а slug в адресе другой (прежний заголовок,
 * адрес без slug): moved на действующий адрес. Архивная публичная статья с заменой, видимой посетителю: moved на
 * замену; без видимой замены null (страницы "больше не действует" в открытой зоне нет, решение 4 плана K3).
 */
export async function publicArticlePage(input: { ref: string; locale: Locale }): Promise<(ReaderArticle & { site: PublicSiteRef | null }) | ReaderMoved | null> {
  const parsed = refInput.safeParse(input);
  if (!parsed.success) return null;
  const { ref, locale } = parsed.data;
  const found = await resolveArticle(PUBLIC_ZONE, ref, locale);
  if (found?.kind === 'article') return onThisHost({ ...found, site: await siteOfSpace(found.space.code, found.space.name) }, () => publicArticlePath(locale, found.number, found.slug));
  if (found?.kind !== 'archived') return found ? movedHere(found) : null;
  return found.replacement ? movedHere({ kind: 'moved', to: publicArticlePath(locale, found.replacement.number, found.replacement.slug) }) : null;
}

const linksInput = z.strictObject({ numbers: z.array(z.int().min(1).max(ARTICLE_LINK_MAX)).max(MAX_BLOCKS), locale: z.enum(LOCALES) });

export async function publicMarkdown(ref: string, locale: Locale, notes: { machine: string; outdated: string; original: (locale: Locale) => string }) {
  const row = await publicArticlePage({ ref, locale });
  const { base, path: here } = await publicHost();
  if (row?.kind === 'moved') {
    const target = await publicArticlePage({ ref: row.to.slice(row.to.lastIndexOf('/') + 1), locale });
    if (target?.kind === 'article') {
      const path = here(publicArticlePath(target.locale, target.number, target.slug));
      return new Response(null, { status: 308, headers: { Location: absoluteUrl(base, path + '.md'), 'Cache-Control': 'no-store' } });
    }
  }
  if (row?.kind !== 'article') return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const address = absoluteUrl(base, here(publicArticlePath(row.locale, row.number, row.slug)));
  if (row.isFallback) return new Response(null, { status: 307, headers: { Location: address + '.md', 'Cache-Control': 'no-store' } });
  const numbers = row.doc.blocks.flatMap(block => block.type === 'articleLink' ? [block.attrs.articleNumber] : []);
  const links = await publicArticleLinks({ numbers, locale });
  const { text } = markdownParts({
    scope: 'article', locale, title: row.title, images: {},
    articles: [{ ...row, url: address, sections: row.crumbs.map(c => c.name), publishedOn: row.publishedOn.toISOString() }],
    articleLinks: Object.fromEntries([...links].map(([n, target]) => [String(n), /^https?:/.test(target.href) ? target.href : absoluteUrl(base, target.href)])),
  }, file => address + '/files/' + file);
  let body = text;
  if (row.isMachine || row.isOutdated) {
    const original = await publicCopyPath({ number: row.number, locale: row.originalLocale });
    const note = [row.isMachine ? notes.machine : '', row.isOutdated ? notes.outdated : '',
      original ? '[' + notes.original(row.originalLocale) + '](<' + absoluteUrl(base, here(original)) + '>)' : ''].filter(Boolean).join(' ');
    body = text.replace('\n', () => '\n\n> ' + note + '\n');
  }
  return new Response(body + '\n', { headers: { 'Content-Type': 'text/markdown; charset=utf-8',
    'Cache-Control': 'no-store', 'Cloudflare-CDN-Cache-Control': 'no-store', Link: '<' + address + '>; rel="canonical"', 'X-Robots-Tag': 'noindex, follow' } });
}

/**
 * Ссылки-блоки на статьи в документе открытой страницы: вход { numbers, locale }, заголовок и адрес только у статей,
 * копия которых видна посетителю. Невидимой статьи и статьи скрытого вида в ответе нет: страница показывает "Статья
 * недоступна" без заголовка (K-T3).
 */
export async function publicArticleLinks(input: unknown): Promise<Map<number, { title: string; href: string }>> {
  const parsed = linksInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const { numbers, locale } = parsed.data;
  const targets = await withActor(VISITOR, (tx) => readerLinkTargetsTx(tx, numbers, locale));
  // На домене базы статья другой базы открывается через портал: там известно, где она живёт.
  const host = await publicHost();
  return new Map([...targets].map(([number, target]) => {
    const path = publicArticlePath(locale, number, target.slug);
    return [number, { title: target.title, href: !host.site ? path : target.spaceCode === host.site.spaceCode ? host.path(path) : absoluteUrl(getEnv().HUB_URL, path) }];
  }));
}

const fileInput = z.strictObject({ ref: z.string().max(200), fileId: z.uuid() });

/**
 * GET /kb/a/{ref}/files/{id}: файл, упомянутый в file_ids копии, видимой посетителю; иначе 404 (решение 7 плана K3).
 * Файл клиентской и внутренней статьи, файл черновика, файл другой статьи и неверный адрес неразличимы (K-I11). Строку
 * файла читает система после проверки копии посетителем, как в кабинете (api/client.ts). Заголовки кеша ответа
 * ставит streamMediaResponse (без кеша); правило кеша открытой зоны задаёт поток Г.
 */
export async function publicArticleFileResponse(input: { ref: string; fileId: string }): Promise<Response> {
  const parsed = fileInput.safeParse(input);
  const ref = parsed.success ? parseSolutionRef(parsed.data.ref) : null;
  if (!parsed.success || !ref) return problemResponse(404, 'not_found');
  const id = parsed.data.fileId.toLowerCase();
  if (!(await withActor(VISITOR, (tx) => readerHasFileTx(tx, ref.number, id)))) return problemResponse(404, 'not_found');
  const file = await withActor(SYSTEM, (tx) => mediaByIdTx(tx, id));
  if (!file) return problemResponse(404, 'not_found');
  return streamMediaResponse(file);
}

/** Путь запроса с языком: /{locale}/kb/... Отрезки тем же правилом, что from_path в базе (hdk_redirects_c2). */
const REDIRECT_PATH = new RegExp(`^/(${LOCALES.join('|')})(/kb(?:/[a-z0-9][a-z0-9._-]*)+)$`);
const REDIRECT_PATH_MAX = 300;
const redirectInput = z.strictObject({ path: z.string().max(REDIRECT_PATH_MAX) });

/**
 * Прежний адрес под /kb/ по таблице hdk_redirects. path: полный путь запроса с языком (/ru/kb/old/page), без строки
 * запроса. Ответ: внутренний путь действующего адреса с тем же языком или null. В таблице пути лежат без языка.
 * Строку читает система, цель читает посетитель: статья или раздел цели ему не видны, значит null без заголовка и без
 * адреса из заголовка (K-I14). Путь не по правилу (нет языка, кодированная черта, строка запроса): null.
 */
export async function publicRedirect(input: { path: string }): Promise<string | null> {
  const parsed = redirectInput.safeParse(input);
  const match = parsed.success ? REDIRECT_PATH.exec(parsed.data.path) : null;
  if (!parsed.success || !match) return null;
  const locale = match[1] as Locale;
  const row = await withActor(SYSTEM, (tx) => redirectByPathTx(tx, match[2]!));
  if (!row) return null;
  const to = await redirectTarget(row, locale);
  // Цель совпала с запросом: петли не отдаём.
  if (!to || to === parsed.data.path) return null;
  await withActor(SYSTEM, (tx) => countHitTx(tx, row.redirectId));
  return to;
}

/** Действующий адрес цели строки для посетителя. Цель по адресу статьи или раздела проходит то же чтение, что страница. */
async function redirectTarget(row: { toArticleId: string | null; toPath: string | null }, locale: Locale): Promise<string | null> {
  if (row.toArticleId) {
    const articleId = row.toArticleId;
    const address = await withActor(VISITOR, (tx) => readerAddressByIdTx(tx, articleId, locale));
    return address ? publicArticlePath(locale, address.number, address.slug) : null;
  }
  if (!row.toPath) return null;
  const page = /^\/kb\/(a|s)\/([^/]+)$/.exec(row.toPath);
  if (!page) return `/${locale}${row.toPath}`;
  if (page[1] === 's') {
    const section = await resolveSection(PUBLIC_ZONE, page[2]!, locale);
    return section ? (section.kind === 'moved' ? section.to : publicSectionPath(locale, section.number, section.slug)) : null;
  }
  const article = await publicArticlePage({ ref: page[2]!, locale });
  return article ? (article.kind === 'moved' ? article.to : publicArticlePath(locale, article.number, article.slug)) : null;
}

/** Записи ленты /kb/feed.xml на языке ленты: только публичные копии. */
export async function publicFeed(input: { locale: Locale }): Promise<FeedItem[]> {
  const parsed = localeInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const { site } = await publicHost();
  return withActor(VISITOR, async (tx) => {
    const own = site ? await helpSiteByCodeTx(tx, site.code) : null;
    return feedItemsTx(tx, parsed.data.locale, undefined, own ? { only: [own.spaceId] } : await mainScopeTx(tx));
  });
}

/**
 * GET /{locale}/kb/feed.xml (веха K3, задача Г2; KB-30, K-I10): лента RSS 2.0 на языке адреса. Тексты канала (название
 * и описание) маршрут берёт из messages/*.json и передаёт сюда; записи читает посетитель (publicFeed). Неверный язык:
 * 404. Сессию не читает, кук не ставит; заголовки кеша открытой зоны задаёт поток Г (Г4).
 */
export async function publicFeedResponse(input: { locale: string }, channel: { title: string; description: string }): Promise<Response> {
  const parsed = localeInput.safeParse(input);
  const texts = feedChannelInput.safeParse(channel);
  if (!parsed.success || !texts.success) return problemResponse(404, 'not_found');
  const { locale } = parsed.data;
  const host = await publicHost();
  if (host.unknown) return problemResponse(404, 'not_found');
  const items = await publicFeed({ locale });
  const xml = buildRss({ base: host.base, locale, ...texts.data, path: host.path }, items);
  return new Response(xml, { status: 200, headers: { 'content-type': 'application/rss+xml; charset=utf-8' } });
}

const feedChannelInput = z.strictObject({ title: z.string().min(1).max(200), description: z.string().max(500) });

export async function publicReleaseFeed(input: { locale: Locale }, channel: { title: string; description: string }) {
  // Название ленты длиннее предела (перевод в messages) не даёт 500: ответ тот же, что у ленты справки (план HDK2, К23).
  const texts = feedChannelInput.safeParse(channel);
  if (!texts.success) return problemResponse(404, 'not_found');
  const releases = await publicReleases(input);
  const xml = buildReleaseRss({ base: getEnv().HUB_URL, locale: input.locale, ...texts.data }, releases);
  return new Response(xml, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } });
}

// Свободного текста у посетителя нет (решение 9 плана K3): поля comment в схеме нет, strictObject его отклоняет.
const feedbackInput = z.strictObject({
  number: z.int().positive().max(ARTICLE_NUMBER_MAX),
  locale: z.enum(LOCALES),
  helpful: z.boolean(),
  reason: z.enum(FEEDBACK_REASONS).optional(),
});
const visitorInput = z.strictObject({ hash: z.string().regex(/^[0-9a-f]{64}$/), reader: z.string().regex(/^[0-9a-f]{64}$/) });

/**
 * Оценка статьи посетителем (POST /api/kb/feedback, сессию не читает). visitor.hash считает маршрут: HMAC адреса и
 * строки браузера с суточной солью, 64 шестнадцатеричных знака; адрес не хранится. visitor.reader: HMAC только адреса
 * (IPv6 по /64) с той же солью, по нему порог "требует проверки" различает читателей (решение 0239). Правила причины и
 * повторного голоса держат ядро и база (поток В, задача В1).
 */
export async function publicFeedback(input: unknown, visitor: { hash: string; reader: string }): Promise<{ counted: boolean }> {
  const parsed = feedbackInput.safeParse(input);
  const who = visitorInput.safeParse(visitor);
  if (!parsed.success || !who.success) throw new HdkError('invalid_input');
  const { number, locale, helpful, reason } = parsed.data;
  return withActor(VISITOR, (tx) => addFeedbackTx(tx, { articleNumber: number, locale, helpful, ...(reason ? { reason } : {}), visitorHash: who.data.hash, readerHash: who.data.reader }));
}

// --- Веха K4, поток А, задача 3: поиск и подсказки по справке для посетителя (KB-07, KB-65, K-I7; решения 5 и 6
// плана K4; решение владельца 0229, п. 2). Актор посетителя наружу не выходит: функции принимают только запрос.
// Строки индекса посетителю отдаёт политика hdk_search_documents_public_select (миграция 0201), копии политика
// hdk_published_public_select: только audience = 'public'. Журнал поиска и пределы частоты ведёт маршрут. ---

export type { KbSearchResult, KbTitleSuggestion } from './kb-search';

const kbSearchInput = z.strictObject({ text: z.string().max(KB_SEARCH_QUERY_MAX), locale: z.enum(LOCALES), limit: z.int().min(1).max(KB_SEARCH_LIMIT_MAX).optional(), site: siteCode.optional() });
const kbSuggestInput = z.strictObject({ prefix: z.string().max(KB_SEARCH_QUERY_MAX), locale: z.enum(LOCALES), site: siteCode.optional() });

/**
 * Пространства поиска открытой справки (EXT1-4d): site задан, только её пространство (справки нет: null, пустая
 * выдача); не задан, общая справка без отдельных справок.
 */
async function searchScope(asked: string | undefined): Promise<SpaceScope | null> {
  // На домене базы поиск и ответ Теза идут только по ней, что бы ни стояло в запросе.
  const host = await publicHost();
  if (host.unknown) return null;
  const site = host.site?.code ?? asked;
  return withActor(VISITOR, async (tx) => {
    const sites = await helpSitesTx(tx);
    if (!site) return { except: sites.map((row) => row.spaceId) };
    const own = sites.find((row) => row.code === site);
    return own ? { only: [own.spaceId] } : null;
  });
}

/** Будет ли ответ AI посетителю (решение 0470): выдача поиска говорит это странице заранее. */
export function publicAnswerAvailable(): Promise<boolean> {
  return answerAvailable(VISITOR);
}

/**
 * Поиск по открытой справке: статьи для всех. Виды статей, которых нет в выдаче (фрагмент для AI), не возвращаются:
 * поля includeUnlisted в схеме нет.
 */
export async function publicSearchKb(input: unknown): Promise<KbSearchResult> {
  const parsed = kbSearchInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const { text, locale, limit, site } = parsed.data;
  const spaces = await searchScope(site);
  if (!spaces) return { hits: [], articles: [], mode: 'words' };
  return searchKbAs(VISITOR, { text, locale, spaces, ...(limit ? { limit } : {}) });
}

const kbSimilarInput = kbSearchInput.extend({ number: z.int().positive().max(ARTICLE_NUMBER_MAX) });

/**
 * "Похожие" открытой страницы статьи (план HDK2, М13): та же выдача, что поиск по заголовку, но вектор из индекса
 * статьи, без TEI и Typesense.
 */
export async function publicSimilarKb(input: unknown): Promise<KbSearchResult> {
  const parsed = kbSimilarInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const { text, locale, limit, site, number } = parsed.data;
  const spaces = await searchScope(site);
  if (!spaces) return { hits: [], articles: [], mode: 'words' };
  return searchKbAs(VISITOR, { text, locale, spaces, like: number, ...(limit ? { limit } : {}) });
}

/** Подсказки при вводе в открытой справке: заголовки статей для всех, до шести. */
export async function publicSuggestTitles(input: unknown): Promise<KbTitleSuggestion[]> {
  const parsed = kbSuggestInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const spaces = await searchScope(parsed.data.site);
  if (!spaces) return [];
  return suggestTitlesAs(VISITOR, { prefix: parsed.data.prefix, locale: parsed.data.locale, spaces });
}

export type { KbSearchPayloadJson } from './kb-search-payload';

/**
 * Выдача страницы поиска открытой справки в первом ответе сервера (решение 0470, вместо решения 0238 п. 4): та же
 * выдача, предел частоты по адресу посетителя и строка журнала, что у GET /api/kb/search с zone=site. headers: только
 * для адреса посетителя в счётчике; сессия и куки не читаются. null: страница ищет из браузера, как раньше.
 */
export function publicSearchForPage(input: { q: string; locale: string; site?: string }, requestHeaders: Headers): Promise<KbSearchPayloadJson | null> {
  return visitorSearchPayload(input, requestHeaders, publicSearchKb, publicAnswerAvailable);
}

/**
 * То же для страницы (public): заголовки запроса читает модуль, а не страница (правило линтера группы (public)), и
 * берёт из них только адрес посетителя.
 */
export async function publicSearchPage(input: { q: string; locale: string; site?: string }): Promise<KbSearchPayloadJson | null> {
  return publicSearchForPage(input, new Headers(await headers()));
}

// --- Веха K4, поток В, задачи 6 и 7: ответ AI посетителю (KB-14, KB-46, KB-48, K-T8; решения 10-14 плана K4; решение
// 0236). Актор посетителя наружу не выходит. Проверка "не робот" обязательна: не пройдена или сервис проверки не
// ответил, значит ответа нет (каждый вызов модели стоит денег), поиск при этом работает. Пределы: 5 вопросов за 10
// минут и 30 в сутки на адрес, месячный предел расходов посетителей. ---

export type { AnswerView, AskResult } from './answer';

const answerGuard = z.strictObject({ rateKey: z.string().min(1).max(200), botToken: z.string().max(4096).nullable(), ip: z.string().max(100).nullable().optional() });

/**
 * Вопрос посетителя (POST /api/kb/answer, zone=site). guard.rateKey считает маршрут из адреса (ipRateKey), botToken:
 * токен виджета проверки "не робот" или null. deps: поиск по частям (параметр для тестов и стыка с потоком А).
 */
export async function publicAskQuestion(input: unknown, guard: { rateKey: string; botToken: string | null; ip?: string | null }, deps: AnswerDeps = DEFAULT_ANSWER_DEPS, site?: string): Promise<AskResult> {
  const parsed = askInput.safeParse(input);
  const who = answerGuard.safeParse(guard);
  if (!parsed.success || !who.success || (site !== undefined && !siteCode.safeParse(site).success)) throw new HdkError('invalid_input');
  // Отдельная справка (EXT1-4d): ответ только из её статей; справки нет, значит ответа нет.
  const spaces = await searchScope(site);
  if (!spaces) return { status: 'no_answer', articles: [] };
  // Короткий предел адреса до проверки "не робот": каждая проверка это запрос к сервису Cloudflare (находка B-M3).
  // Неудачная проверка расходует место предела, как и вопрос.
  if (!(await consumeRateLimit(`${who.data.rateKey}:short`, KB_ANSWER_PUBLIC_RATE)).allowed) return { status: 'limited', articles: [] };
  if ((await getBotCheck().verify(who.data.botToken, who.data.ip ?? null, (await publicHost()).address ? baseHostOf((await headers()).get('host'), getEnv().HUB_DOMAIN) ?? undefined : undefined)) !== 'passed') return { status: 'bot_check', articles: [] };
  if (!(await consumeRateLimit(`${who.data.rateKey}:day`, KB_ANSWER_PUBLIC_DAY_RATE)).allowed) return { status: 'limited', articles: [] };
  const spend = await publicAnswerSpend(SYSTEM);
  if (spend.spentUsd >= spend.budgetUsd) return { status: 'limited', articles: [] };
  return askAs(VISITOR, parsed.data, deps, spaces);
}

/**
 * Вопрос посетителя из чата на сайте (веха C4, CH-43, CH-54; план C4, решение 3): тот же ответ справки, что в поиске,
 * от актора public, с теми же пределами адреса и месячным пределом расходов посетителей. Проверку "не робот"
 * посетитель прошёл при начале чата (POST /api/chat/visitor-session), поэтому на каждый вопрос она не повторяется.
 * Вызывает только модуль каналов после проверки токена посетителя.
 */
export async function publicAskFromChat(input: unknown, guard: { rateKey: string }, deps: AnswerDeps = DEFAULT_ANSWER_DEPS, site?: string): Promise<AskResult> {
  const parsed = askInput.safeParse(input);
  const who = z.strictObject({ rateKey: z.string().min(1).max(200) }).safeParse(guard);
  if (!parsed.success || !who.success || (site !== undefined && !siteCode.safeParse(site).success)) throw new HdkError('invalid_input');
  // Справка чата сайта из профиля канала (EXT1-4d): ответ только из её статей.
  const spaces = await searchScope(site);
  if (!spaces) return { status: 'no_answer', articles: [] };
  if (!(await consumeRateLimit(`${who.data.rateKey}:short`, KB_ANSWER_PUBLIC_RATE)).allowed) return { status: 'limited', articles: [] };
  if (!(await consumeRateLimit(`${who.data.rateKey}:day`, KB_ANSWER_PUBLIC_DAY_RATE)).allowed) return { status: 'limited', articles: [] };
  const spend = await publicAnswerSpend(SYSTEM);
  if (spend.spentUsd >= spend.budgetUsd) return { status: 'limited', articles: [] };
  return askAs(VISITOR, parsed.data, deps, spaces);
}

/** Оценка ответа из чата посетителя: тот же путь, что у страницы поиска (токен опроса проверяет rateAnswer). */
export async function publicRateFromChat(input: { answerId: string; pollToken: string; helpful: boolean }): Promise<void> {
  await rateAnswer(input);
}

/** Состояние ответа посетителю (GET /api/kb/answer, zone=site): блоки только из копий для всех. */
export async function publicReadAnswer(input: unknown): Promise<AnswerView> {
  return readAs(VISITOR, input);
}

/** Задача kb.answer для вопроса посетителя: модель вызывается, блоки читаются от его имени. Только система. */
export async function publicPrepareAnswer(system: SystemActor, answerId: string, options: { cache?: boolean; except?: readonly string[] } = {}): Promise<void> {
  if (system?.type !== 'system') throw new HdkError('forbidden');
  await prepareAnswer(system, VISITOR, parseOrThrow(z.uuid(), answerId), options);
}
