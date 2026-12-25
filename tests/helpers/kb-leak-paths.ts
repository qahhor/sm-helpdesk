import { randomUUID } from 'node:crypto';
import type { ClientActor, PublicActor, StaffActor } from '@/db/with-actor';
import type { Locale } from '@/i18n/locales';
import { askQuestion, DEFAULT_ANSWER_DEPS, readAnswer } from '@/modules/hdk/api/answer';
import { handleKbAnswerRequest } from '@/modules/hdk/api/answer-http';
import { runAnswerJob } from '@/modules/hdk/api/answer-jobs';
import { readPublishedSolution } from '@/modules/hdk/api/articles';
import { assistantSolution } from '@/modules/hdk/api/assistant';
import { clientArticleLinks, clientAssistantArticle, clientSolutionFileResponse, clientSolutionPage } from '@/modules/hdk/api/client';
import { clientContextHelp, clientHelpSearch } from '@/modules/hdk/api/context-help';
import { clientSolutionRefs } from '@/modules/hdk/api/refs';
import { searchSolutions, selectClientSuggestions, suggestForClient, suggestForWidget } from '@/modules/hdk/api/suggest';
import { handleEmbedSolution, handleWidgetSuggest } from '@/modules/hdk/api/widget';
import { handleEmbedHelp, handleEmbedHelpArticle, handleEmbedHelpMedia } from '@/modules/hdk/api/widget-help';
import { handleWidgetReleases } from '@/modules/hdk/api/widget-releases';
import { KB_AUDIENCES } from '@/modules/hdk/pref';
import { signEmbedToken } from '@/modules/hdu/core/embed-token';
import { searchKb, suggestTitles } from '@/modules/hdk/api/kb-search';
import { handleKbSearchRequest } from '@/modules/hdk/api/kb-search-http';
import {
  publicArticleFileResponse,
  publicCopyPath,
  publicDiscoveryPages,
  publicSectionLocations,
  publicLlmsArticles,
  publicLlmsFull,
  publicLocations,
  publicMarkdown,
  languageSitemap,
  publicArticleLinks,
  publicArticlePage,
  publicAskFromChat,
  publicAskQuestion,
  publicFeed,
  publicFeedResponse,
  publicHome,
  publicPopular,
  publicPrepareAnswer,
  publicPublishedArticle,
  publicRateFromChat,
  publicReadAnswer,
  publicRelease,
  publicReleaseFeed,
  publicReleases,
  publicRedirect,
  publicHelpSite,
  publicNav,
  publicSearchForPage,
  publicSearchKb,
  publicSimilarKb,
  publicSection,
  publicSiteLlms,
  publicSiteSitemap,
  publicSuggestTitles,
} from '@/modules/hdk/api/public';
import { clientHelpArticle, clientHelpArticleLinks, clientHelpHome, clientHelpLatest, clientHelpNav, clientHelpSection } from '@/modules/hdk/api/reader';
import { exportPrintHtml } from '@/modules/hdk/api/export-print-view';
import { exportSource, readExportImage } from '@/modules/hdk/api/export-source';
import { prepareTransferFile } from '@/modules/hdk/transfer/export-file';
import { readTransferZip } from '@/modules/hdk/transfer/zip';
import { clientRelease, clientReleasePreview, clientReleases } from '@/modules/hdk/api/release-reader';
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
  releaseVersion: string;
  /** Идентификатор закрытой статьи: для путей, которые принимают статьи по идентификатору (clientSolutionRefs). */
  articleId: string;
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
 * GET /api/kb/search по фразе пробы (веха K4, поток А). Зона site сессию не читает: зависимость сессии роняет путь,
 * если её спросили. Зона portal получает сессию из актора теста.
 */
/** Страница поиска открытой справки (решение 0470): свой адрес посетителя на каждый вызов, чтобы не упереться в предел. */
function searchPage(locale: Locale, probe: LeakProbe, site?: string): Promise<string> {
  const headers = new Headers({ 'x-forwarded-for': `198.51.100.${1 + Math.floor(Math.random() * 250)}` });
  return answer(() => publicSearchForPage({ q: probe.phrase, locale, ...(site ? { site } : {}) }, headers));
}

function kbSearchRoute(actor: LeakReader, locale: Locale, probe: LeakProbe, zone: 'site' | 'portal', mode: 'search' | 'suggest'): Promise<string> {
  const url = `${process.env.HUB_URL}/api/kb/search?${new URLSearchParams({ q: probe.phrase, locale, zone, mode })}`;
  const currentClient = async () => {
    if (zone === 'site') throw new Error('зона site прочитала сессию');
    return help(actor);
  };
  return answer(() => handleKbSearchRequest(new Request(url), { currentClient }));
}

/**
 * Прежние адреса для путей перенаправления: тест перед проверкой кладёт в hdk_redirects две строки на каждую статью
 * пробы, с целью-статьёй и с целью-путём /kb/a/{номер} (leakRedirectPaths).
 */
export const leakRedirectPaths = (articleNumber: number) => ({ byArticle: `/kb/leak-probe/${articleNumber}`, byPath: `/kb/leak-probe-path/${articleNumber}` });

/**
 * Ответ AI по фразе пробы (веха K4, поток В): вопрос, задача kb.answer (её делает фоновый процесс, здесь вызов
 * напрямую) и опрос. Отдано читателю всё: итог вопроса со статьями и состояние ответа с блоками и источниками.
 * Посетитель: функции api/public.ts, адрес для предела частоты свой на каждый вызов. Клиент: api/answer.ts.
 */
/**
 * Ответ чат-бота на сайте (веха C4, CH-54): тот же ответ справки от актора public, вопрос из чата посетителя и его
 * оценка. Отдано посетителю: итог вопроса и состояние ответа.
 */
async function chatAnswerFlow(locale: Locale, probe: LeakProbe): Promise<string> {
  const system = { type: 'system', job: 'kb.answer' } as const;
  return answer(async () => {
    const asked = await publicAskFromChat({ question: `Как найти ${probe.phrase}`, locale }, { rateKey: `leak-probe:${randomUUID()}` });
    if (asked.status !== 'pending') return asked;
    await publicPrepareAnswer(system, asked.answerId);
    await publicRateFromChat({ answerId: asked.answerId, pollToken: asked.pollToken, helpful: true });
    return [asked, await publicReadAnswer({ answerId: asked.answerId, pollToken: asked.pollToken })];
  });
}

async function answerFlow(actor: LeakReader, locale: Locale, probe: LeakProbe, zone: LeakZone): Promise<string> {
  const question = { question: `Как найти ${probe.phrase}`, locale };
  const system = { type: 'system', job: 'kb.answer' } as const;
  return answer(async () => {
    if (zone === 'public') {
      const asked = await publicAskQuestion(question, { rateKey: `leak-probe:${randomUUID()}`, botToken: null });
      if (asked.status !== 'pending') return asked;
      await publicPrepareAnswer(system, asked.answerId);
      return [asked, await publicReadAnswer({ answerId: asked.answerId, pollToken: asked.pollToken })];
    }
    const client = actor as ClientActor;
    const asked = await askQuestion(client, question);
    if (asked.status !== 'pending') return asked;
    await runAnswerJob(system, { answerId: asked.answerId, userId: client.userId, orgId: client.orgId });
    return [asked, await readAnswer(client, { answerId: asked.answerId, pollToken: asked.pollToken })];
  });
}

/**
 * Выгрузка статьи или раздела (веха K7, K-T2, K-T13; решение 0253). Путь собирает файл тем же кодом, что фоновый
 * процесс: источник выгрузки от читателя (exportSource), затем Markdown, DOCX целиком или страница печати PDF, которую
 * получил бы браузер контейнера export (его в тестах нет). Повторную проверку прав в обработчике задания и выдачу файла
 * только заказчику проверяет tests/integration/kb-export-processing.test.ts: читатель реестра подставной, без учётной
 * записи, обработчик его не найдёт.
 */
async function exportFlow(actor: LeakReader, locale: Locale, probe: LeakProbe, target: 'article' | 'section', format: 'markdown' | 'docx' | 'pdf'): Promise<string> {
  const number = target === 'article' ? probe.articleNumber : probe.sectionNumber;
  if (number === null) return '';
  const source = await exportSource(actor as ClientActor, { target, targetNumber: number, locale });
  if (!source) return '';
  if (format === 'pdf') return exportPrintHtml(source.model, new Set(source.media.map((m) => m.id)));
  const file = await prepareTransferFile(format, source.model, source.media, readExportImage);
  const chunks: Uint8Array[] = [];
  for await (const part of file.parts) chunks.push(part);
  const bytes = Buffer.concat(chunks);
  if (format === 'markdown') return bytes.toString('utf8');
  return [...readTransferZip(bytes).entries()].map(([name, data]) => `${name}\n${Buffer.from(data).toString('utf8')}`).join('\n');
}

/**
 * Сервер Smartup клиента теста для токена виджета (HDK1 К1). Тест ставит его до проверки: виджет и встраивание читают
 * актора только из токена в заголовке Authorization (withEmbedRequest), сервер в токене обязателен.
 */
let embedServerId: string | null = null;
export function setLeakEmbedServer(serverId: string | null): void {
  embedServerId = serverId;
}

/** Запрос виджета от клиента теста: токен виджета на его пользователя, организацию и сервер; тело JSON для POST. */
async function embedRequest(actor: LeakReader, path: string, body?: unknown): Promise<Request> {
  if (actor.type !== 'client') throw new Error('путь виджета вызван не от клиента');
  if (!embedServerId) throw new Error('сервер виджета не задан: setLeakEmbedServer');
  const hub = process.env.HUB_URL as string;
  const token = await signEmbedToken(
    { userId: actor.userId, orgId: actor.orgId, serverId: embedServerId, platform: 'web' },
    { secret: process.env.EMBED_TOKEN_SECRET as string, issuer: hub },
  );
  return new Request(`${hub}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${token}`, ...(body !== undefined && { 'content-type': 'application/json', origin: hub }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/**
 * Ответ AI в виджете (POST и GET /api/kb/answer?zone=widget): вопрос фразой пробы с токеном виджета, задача ответа
 * напрямую, затем опрос. Отдано клиенту всё: итог вопроса и состояние ответа.
 */
async function widgetAnswerFlow(actor: LeakReader, locale: Locale, probe: LeakProbe): Promise<string> {
  const deps = { ...DEFAULT_ANSWER_DEPS, currentClient: () => Promise.reject(new Error('зона widget прочитала сессию')) };
  return answer(async () => {
    const asked = await handleKbAnswerRequest(await embedRequest(actor, '/api/kb/answer?zone=widget', { question: `Как найти ${probe.phrase}`, locale }), deps);
    const askedText = await leakResponseText(asked.clone());
    const result = asked.ok ? ((await asked.json()) as { status: string; answerId?: string; pollToken?: string }) : null;
    if (result?.status !== 'pending' || !result.answerId || !result.pollToken) return askedText;
    const client = actor as ClientActor;
    await runAnswerJob({ type: 'system', job: 'kb.answer' }, { answerId: result.answerId, userId: client.userId, orgId: client.orgId });
    const query = new URLSearchParams({ zone: 'widget', answerId: result.answerId, pollToken: result.pollToken });
    return `${askedText}\n${await leakResponseText(await handleKbAnswerRequest(await embedRequest(actor, `/api/kb/answer?${query}`), deps))}`;
  });
}

/** Сессия формы подсказки: своя на каждый вызов, чтобы исход и показанные статьи одного вызова не влияли на другой. */
const suggestSession = () => randomUUID();

export const KB_LEAK_PATHS: LeakPath[] = [
  { name: 'publicDiscoveryPages', zone: 'public', fetch: () => answer(publicDiscoveryPages) },
  { name: 'publicSectionLocations', zone: 'public', fetch: () => answer(publicSectionLocations) },
  // План IMP2, решение 9: llms.txt по статьям и llms-full.txt с текстами открытых статей.
  { name: 'publicLlmsArticles', zone: 'public', fetch: () => answer(publicLlmsArticles) },
  { name: 'publicLlmsFull', zone: 'public', fetch: () => answer(publicLlmsFull) },
  { name: 'publicLocations article', zone: 'public', fetch: (_actor, _locale, probe) => answer(() => publicLocations({ kind: 'article', number: probe.articleNumber })) },
  { name: 'publicLocations section', zone: 'public', fetch: (_actor, _locale, probe) => answer(() => publicLocations({ kind: 'section', number: probe.sectionNumber })) },
  { name: 'publicLocations release', zone: 'public', fetch: (_actor, _locale, probe) => answer(() => publicLocations({ kind: 'release', version: probe.releaseVersion })) },
  { name: 'publicCopyPath', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicCopyPath({ locale, number: probe.articleNumber })) },
  { name: 'publicMarkdown', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicMarkdown(articleRefOf(probe), locale, { machine: '', outdated: '', original: () => '' })) },
  { name: 'languageSitemap', zone: 'public', fetch: (_actor, locale) => answer(async () => languageSitemap(process.env.HUB_URL!, await publicDiscoveryPages(), locale)) },
  // --- Веха K3, поток А: открытая зона (api/public.ts). Читает всегда посетитель, актор не используется. ---
  { name: 'publicHome', zone: 'public', fetch: (_actor, locale) => answer(() => publicHome({ locale })) },
  { name: 'publicPopular', zone: 'public', fetch: (_actor, locale) => answer(() => publicPopular({ locale })) },
  { name: 'publicSection', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicSection({ ref: sectionRefOf(probe), locale })) },
  { name: 'publicSection по номеру', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicSection({ ref: String(probe.sectionNumber ?? ''), locale })) },
  { name: 'publicNav', zone: 'public', fetch: (_actor, locale, probe) => answer(async () => Promise.all(['help', 'clients', 'internal'].map((space) => publicNav({ space, section: probe.sectionNumber, locale })))) },
  { name: 'publicArticlePage', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicArticlePage({ ref: articleRefOf(probe), locale })) },
  { name: 'publicArticlePage по номеру', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicArticlePage({ ref: String(probe.articleNumber), locale })) },
  { name: 'publicPublishedArticle', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicPublishedArticle({ number: probe.articleNumber, locale })) },
  { name: 'publicArticleLinks', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicArticleLinks({ numbers: [probe.articleNumber], locale })) },
  { name: 'publicArticleFileResponse', zone: 'public', fetch: (_actor, _locale, probe) => answer(() => publicArticleFileResponse({ ref: articleRefOf(probe), fileId: probe.fileId ?? '' })) },
  { name: 'publicRedirect к статье', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicRedirect({ path: `/${locale}${leakRedirectPaths(probe.articleNumber).byArticle}` })) },
  { name: 'publicRedirect к пути статьи', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicRedirect({ path: `/${locale}${leakRedirectPaths(probe.articleNumber).byPath}` })) },
  // --- Веха K3, поток А: кабинет (api/reader.ts) и пути этапа 1 (api/client.ts, api/articles.ts). ---
  { name: 'clientHelpHome', zone: 'help', fetch: (actor, locale) => answer(() => clientHelpHome(help(actor), { locale })) },
  { name: 'clientHelpLatest', zone: 'help', fetch: (actor, locale) => answer(() => clientHelpLatest(help(actor), { locale })) },
  { name: 'clientHelpSection', zone: 'help', fetch: (actor, locale, probe) => answer(() => clientHelpSection(help(actor), { ref: sectionRefOf(probe), locale })) },
  { name: 'clientHelpNav', zone: 'help', fetch: (actor, locale, probe) => answer(async () => Promise.all(['help', 'clients', 'internal'].map((space) => clientHelpNav(help(actor), { space, section: probe.sectionNumber, locale })))) },
  { name: 'clientHelpArticle', zone: 'help', fetch: (actor, locale, probe) => answer(() => clientHelpArticle(help(actor), { ref: articleRefOf(probe), locale })) },
  { name: 'clientHelpArticle по номеру', zone: 'help', fetch: (actor, locale, probe) => answer(() => clientHelpArticle(help(actor), { ref: String(probe.articleNumber), locale })) },
  // Веха K3, поток Б (решение 0231): ссылки-блоки страницы кабинета, только виды для чтения.
  { name: 'clientHelpArticleLinks', zone: 'help', fetch: (actor, locale, probe) => answer(() => clientHelpArticleLinks(help(actor), { numbers: [probe.articleNumber], locale })) },
  { name: 'clientSolutionPage', zone: 'help', fetch: (actor, locale, probe) => answer(() => clientSolutionPage(help(actor), { ref: articleRefOf(probe), locale })) },
  { name: 'readPublishedSolution', zone: 'help', fetch: (actor, locale, probe) => answer(() => readPublishedSolution(help(actor), { number: probe.articleNumber, locale })) },
  { name: 'clientArticleLinks', zone: 'help', fetch: (actor, locale, probe) => answer(() => clientArticleLinks(help(actor), { numbers: [probe.articleNumber], locale })) },
  { name: 'clientSolutionFileResponse', zone: 'help', fetch: (actor, _locale, probe) => answer(() => clientSolutionFileResponse(help(actor), { ref: articleRefOf(probe), fileId: probe.fileId ?? '' })) },
  // --- Веха K4, поток А: поиск и подсказки по справке (api/public.ts, api/kb-search.ts, GET /api/kb/search). Ищут по
  // уникальной фразе пробы; статья попадает в индекс задачей kb.index (тест строит индекс после публикации). ---
  { name: 'publicSearchKb', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicSearchKb({ text: probe.phrase, locale })) },
  // План HDK2, М13: похожие на статью пробы по вектору из индекса, тот же поиск без TEI.
  { name: 'publicSimilarKb', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicSimilarKb({ number: probe.articleNumber, text: probe.phrase, locale })) },
  { name: 'publicSearchForPage', zone: 'public', fetch: (_actor, locale, probe) => searchPage(locale, probe) },
  { name: 'publicSuggestTitles', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicSuggestTitles({ prefix: probe.phrase, locale })) },
  { name: 'GET /api/kb/search zone=site', zone: 'public', fetch: (actor, locale, probe) => kbSearchRoute(actor, locale, probe, 'site', 'search') },
  { name: 'GET /api/kb/search zone=site mode=suggest', zone: 'public', fetch: (actor, locale, probe) => kbSearchRoute(actor, locale, probe, 'site', 'suggest') },
  { name: 'searchKb', zone: 'help', fetch: (actor, locale, probe) => answer(() => searchKb(actor as ClientActor, { text: probe.phrase, locale })) },
  { name: 'searchKb includeUnlisted', zone: 'help', fetch: (actor, locale, probe) => answer(() => searchKb(actor as ClientActor, { text: probe.phrase, locale, includeUnlisted: true })) },
  { name: 'suggestTitles', zone: 'help', fetch: (actor, locale, probe) => answer(() => suggestTitles(actor as ClientActor, { prefix: probe.phrase, locale })) },
  { name: 'GET /api/kb/search zone=portal', zone: 'help', fetch: (actor, locale, probe) => kbSearchRoute(actor, locale, probe, 'portal', 'search') },
  { name: 'GET /api/kb/search zone=portal mode=suggest', zone: 'help', fetch: (actor, locale, probe) => kbSearchRoute(actor, locale, probe, 'portal', 'suggest') },
  // --- Веха K4, поток В: ответ AI по справке (api/public.ts, api/answer.ts). Вопрос фразой пробы, задача ответа и опрос
  // одним путём: publicPrepareAnswer и publicReadAnswer проверяются в нём же. ---
  { name: 'publicAskQuestion', zone: 'public', fetch: (actor, locale, probe) => answerFlow(actor, locale, probe, 'public') },
  { name: 'publicPrepareAnswer', zone: 'public', fetch: (actor, locale, probe) => answerFlow(actor, locale, probe, 'public') },
  { name: 'publicReadAnswer', zone: 'public', fetch: (actor, locale, probe) => answerFlow(actor, locale, probe, 'public') },
  { name: 'publicAskFromChat', zone: 'public', fetch: (_actor, locale, probe) => chatAnswerFlow(locale, probe) },
  { name: 'publicRateFromChat', zone: 'public', fetch: (_actor, locale, probe) => chatAnswerFlow(locale, probe) },
  { name: 'askQuestion и readAnswer', zone: 'help', fetch: (actor, locale, probe) => answerFlow(actor, locale, probe, 'help') },
  // --- Веха K3, поток Г, задача Г2: лента /kb/feed.xml (api/public.ts). Путь без цели: свежие публичные копии языка. Ответ
  // маршрута проверяется целиком (заголовки и XML), тексты канала подставляет маршрут. ---
  { name: 'publicFeed', zone: 'public', fetch: (_actor, locale) => answer(() => publicFeed({ locale })) },
  { name: 'publicReleases', zone: 'public', fetch: (_actor, locale) => answer(() => publicReleases({ locale })) },
  { name: 'publicRelease', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicRelease({ locale, version: probe.releaseVersion })) },
  { name: 'publicReleaseFeed', zone: 'public', fetch: (_actor, locale) => answer(() => publicReleaseFeed({ locale }, { title: 'Релизы', description: 'Обновления Smartup' })) },
  { name: 'clientReleases', zone: 'help', fetch: (actor, locale) => answer(() => clientReleases(help(actor), { locale })) },
  { name: 'clientReleasePreview', zone: 'help', fetch: (actor, locale, probe) => answer(() => clientReleasePreview(help(actor), { locale, version: probe.releaseVersion })) },
  { name: 'publicFeedResponse GET /kb/feed.xml', zone: 'public', fetch: (_actor, locale) => answer(() => publicFeedResponse({ locale }, { title: 'Справка', description: 'Лента' })) },
  // --- Веха K3, поток Г, задача Г3: версия для печати (/kb/a/{ref}/print, /help/a/{ref}/print). Страницы читают те же
  // функции, что страница статьи; сама страница проверена браузерным тестом kb-print.spec.ts. ---
  { name: 'publicArticlePage печать', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicArticlePage({ ref: articleRefOf(probe), locale })) },
  { name: 'clientHelpArticle печать', zone: 'help', fetch: (actor, locale, probe) => answer(() => clientHelpArticle(help(actor), { ref: articleRefOf(probe), locale })) },
  // --- Веха K7: выгрузка статьи и раздела в трёх форматах (K-T2, K-T13, K-I9). Только кабинет: посетитель не выгружает. ---
  { name: 'requestKbExport article markdown', zone: 'help', fetch: (actor, locale, probe) => exportFlow(actor, locale, probe, 'article', 'markdown') },
  { name: 'requestKbExport article docx', zone: 'help', fetch: (actor, locale, probe) => exportFlow(actor, locale, probe, 'article', 'docx') },
  { name: 'requestKbExport article pdf', zone: 'help', fetch: (actor, locale, probe) => exportFlow(actor, locale, probe, 'article', 'pdf') },
  { name: 'requestKbExport section markdown', zone: 'help', fetch: (actor, locale, probe) => exportFlow(actor, locale, probe, 'section', 'markdown') },
  { name: 'requestKbExport section docx', zone: 'help', fetch: (actor, locale, probe) => exportFlow(actor, locale, probe, 'section', 'docx') },
  { name: 'requestKbExport section pdf', zone: 'help', fetch: (actor, locale, probe) => exportFlow(actor, locale, probe, 'section', 'pdf') },
  // --- EXT1-4d (решение 0347): отдельная справка. Тест кладёт на время вызова справку LEAK_SITE поверх пространства
  // открытой статьи (строки из LEAK_SITE_PATHS): справка отдаёт открытую статью и не отдаёт закрытые. ---
  { name: 'publicHelpSite', zone: 'public', fetch: (_actor, locale) => answer(() => publicHelpSite({ code: LEAK_SITE, locale })) },
  { name: 'publicSiteSitemap', zone: 'public', fetch: () => answer(() => publicSiteSitemap(LEAK_SITE)) },
  { name: 'publicSiteLlms', zone: 'public', fetch: () => answer(() => publicSiteLlms(LEAK_SITE)) },
  { name: 'publicSearchKb справка', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicSearchKb({ text: probe.phrase, locale, site: LEAK_SITE })) },
  { name: 'publicSearchForPage справка', zone: 'public', fetch: (_actor, locale, probe) => searchPage(locale, probe, LEAK_SITE) },
  { name: 'publicSuggestTitles справка', zone: 'public', fetch: (_actor, locale, probe) => answer(() => publicSuggestTitles({ prefix: probe.phrase, locale, site: LEAK_SITE })) },
  { name: 'publicPopular справка', zone: 'public', fetch: (_actor, locale) => answer(() => publicPopular({ locale, site: LEAK_SITE })) },
  // --- HDK1 К1: справка по месту, подсказка, помощник, "Что нового" и виджет. Читатель клиент (зона help). Обработчики
  // виджета и встраивания получают актора только из токена виджета (embedRequest); пути, которые ищут, ищут фразой пробы. ---
  { name: 'clientContextHelp', zone: 'help', fetch: (actor, locale) => answer(() => clientContextHelp(help(actor), { locale })) },
  { name: 'clientHelpSearch', zone: 'help', fetch: (actor, locale, probe) => answer(() => clientHelpSearch(help(actor), { locale, q: probe.phrase })) },
  { name: 'selectClientSuggestions', zone: 'help', fetch: (actor, locale, probe) => answer(() => selectClientSuggestions(help(actor).actor, { text: `Памятка ${probe.phrase}`, moduleId: null, locale })) },
  { name: 'suggestForClient', zone: 'help', fetch: (actor, locale, probe) => answer(() => suggestForClient(help(actor), { text: `Памятка ${probe.phrase}`, sessionId: suggestSession(), locale })) },
  { name: 'suggestForWidget', zone: 'help', fetch: (actor, locale, probe) => answer(() => suggestForWidget(help(actor), { text: `Памятка ${probe.phrase}`, sessionId: suggestSession(), locale })) },
  // Поиск подсказки со всеми аудиториями в запросе: внутреннюю статью клиенту не отдаёт политика RLS, а не вызывающий.
  { name: 'searchSolutions', zone: 'help', fetch: (actor, locale, probe) => answer(() => searchSolutions(actor as ClientActor, { text: `Памятка ${probe.phrase}`, signature: null, moduleId: null, locale, audiences: KB_AUDIENCES })) },
  { name: 'clientAssistantArticle', zone: 'help', fetch: (actor, locale, probe) => answer(() => clientAssistantArticle(help(actor), { number: probe.articleNumber, locale })) },
  { name: 'assistantSolution', zone: 'help', fetch: (actor, locale, probe) => answer(() => assistantSolution(actor as ClientActor, { number: probe.articleNumber, locale })) },
  { name: 'clientSolutionRefs', zone: 'help', fetch: (actor, locale, probe) => answer(() => clientSolutionRefs(actor as ClientActor, { articleIds: [probe.articleId], locale })) },
  { name: 'clientRelease', zone: 'help', fetch: (actor, locale, probe) => answer(() => clientRelease(help(actor), { locale, version: probe.releaseVersion })) },
  { name: 'handleEmbedHelp', zone: 'help', fetch: (actor, locale) => answer(async () => handleEmbedHelp(await embedRequest(actor, `/api/embed/help?locale=${locale}`))) },
  { name: 'handleEmbedHelp поиск', zone: 'help', fetch: (actor, locale, probe) => answer(async () => handleEmbedHelp(await embedRequest(actor, `/api/embed/help?${new URLSearchParams({ locale, q: probe.phrase })}`))) },
  {
    name: 'handleEmbedHelpArticle',
    zone: 'help',
    fetch: (actor, locale, probe) => answer(async () => handleEmbedHelpArticle(await embedRequest(actor, `/api/embed/help/${probe.articleNumber}?locale=${locale}`), String(probe.articleNumber))),
  },
  {
    name: 'handleEmbedHelpMedia',
    zone: 'help',
    fetch: (actor, _locale, probe) =>
      answer(async () => handleEmbedHelpMedia(await embedRequest(actor, `/api/embed/help/${probe.articleNumber}/media/${probe.fileId ?? ''}`), String(probe.articleNumber), probe.fileId ?? '')),
  },
  {
    name: 'handleEmbedSolution',
    zone: 'help',
    fetch: (actor, locale, probe) => answer(async () => handleEmbedSolution(await embedRequest(actor, `/api/embed/solutions/${articleRefOf(probe)}?locale=${locale}`), articleRefOf(probe))),
  },
  {
    name: 'handleWidgetSuggest',
    zone: 'help',
    fetch: (actor, locale, probe) => answer(async () => handleWidgetSuggest(await embedRequest(actor, '/api/suggest', { text: `Памятка ${probe.phrase}`, sessionId: suggestSession(), locale }))),
  },
  { name: 'handleWidgetReleases', zone: 'help', fetch: (actor, locale) => answer(async () => handleWidgetReleases(await embedRequest(actor, `/api/embed/whats-new?locale=${locale}`))) },
  {
    name: 'handleWidgetReleases open',
    zone: 'help',
    fetch: (actor, locale, probe) => answer(async () => handleWidgetReleases(await embedRequest(actor, '/api/embed/whats-new', { action: 'open', version: probe.releaseVersion, locale }))),
  },
  { name: 'handleKbAnswerRequest zone=widget', zone: 'help', fetch: (actor, locale, probe) => widgetAnswerFlow(actor, locale, probe) },
];

/** Адрес отдельной справки в пробах утечки (EXT1-4d) и строки реестра, которым она нужна на время вызова. */
export const LEAK_SITE = 'leak-site';
export const LEAK_SITE_PATHS = new Set(['publicHelpSite', 'publicSiteSitemap', 'publicSiteLlms', 'publicSearchKb справка', 'publicSearchForPage справка', 'publicSuggestTitles справка', 'publicPopular справка']);
