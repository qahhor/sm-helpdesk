import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Locale } from '@/i18n/locales';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { createStubScanner } from '@/modules/hdc/antivirus/stub';
import { MemoryJobQueue, MemoryStorage, setJobQueueForTests, setScannerForTests, setStorageForTests } from '@/modules/hdc/testing';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { saveTag, setArticleTags } from '@/modules/hdk/api/tags';
import * as publicApi from '@/modules/hdk/api/public';
import * as readerApi from '@/modules/hdk/api/reader';
import { KB_LEAK_PATHS, LEAK_SITE, LEAK_SITE_PATHS, type LeakPath, type LeakProbe, type LeakReader, leakRedirectPaths, setLeakEmbedServer } from '../helpers/kb-leak-paths';
import { rootWithoutTriggers } from './helpers/agent';
import { staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { seedTwoOrgs, type Fixture } from './isolation/fixture';
import { article, docWith, type ReaderStaff, readerStaff, section, SYSTEM, uploadImage, VISITOR } from './helpers/kb-reader';

// Веха K3, задача А3 (K-T2; план K3, "На что смотреть при проверке", пункт 3): обходные пути. Внутренняя и клиентская
// статья несут уникальную фразу в заголовке (и потому в адресе), в "коротко", тексте, подписи изображения и теге. Для
// каждой строки реестра tests/helpers/kb-leak-paths.ts фраза закрытой статьи не встречается у посетителя, фраза
// внутренней не встречается у клиента. Публичная статья с такой же фразой рядом это контроль: путь, который отдаёт
// текст, её фразу отдаёт, иначе проверка ничего бы не значила.

const PHRASE = { internal: 'zxqinternal7k', clients: 'zxqclients9m', public: 'zxqpublic3p' } as const;
const RELEASE = { internal: '7.1', clients: '7.2', public: '7.3' } as const;
type Kind = keyof typeof PHRASE;
const LOCALES_CHECKED: Locale[] = ['ru', 'uz'];

let staff: ReaderStaff;
let client: Fixture['aUser']['actor'];
let storage: MemoryStorage;
let probes: Record<Kind, LeakProbe>;

beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  storage = new MemoryStorage();
  setStorageForTests(storage);
  setScannerForTests(createStubScanner());
  staff = await readerStaff();
  const fixture = await seedTwoOrgs();
  client = fixture.aUser.actor;
  // Виджет у сервера набора включён (как в embed-widget.test.ts): без режима ключей токен виджета не действует. Пути
  // виджета и встраивания (HDK1 К1) получают клиента из токена на этот сервер.
  await pools.root.query(`update hdu_servers set context_key_mode = 'jwks', context_jwks_url = 'https://keys.smartup.example/jwks' where server_id = $1`, [fixture.server.serverId]);
  setLeakEmbedServer(fixture.server.serverId);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
  // Ответ AI (веха K4, поток В) включён, модель это заглушка: путь ответа проходит до вызова модели и сборки блоков.
  await pools.root.query(`delete from hdc_settings where code = 'kb.answer_enabled'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.answer_enabled', 'true'::jsonb)`);
  setAiClientForTests(new StubAiClient());
  const s = await section(staff, 'help', { ru: 'Склад' });
  const made = {} as Record<Kind, LeakProbe>;
  for (const kind of ['public', 'clients', 'internal'] as const) {
    const phrase = PHRASE[kind];
    const image = await uploadImage(staff, storage);
    const d = await article(staff, {
      title: `Памятка ${phrase}`,
      audience: kind,
      sectionId: s.sectionId,
      summary: `Коротко ${phrase}.`,
      doc: docWith({ text: `Текст статьи ${phrase} про остатки`, images: [{ fileId: image.mediaId, caption: `Подпись ${phrase}` }] }),
    });
    const tag = await saveTag(staffCtx(staff.admin), { name: { ru: `Тег ${phrase}` } });
    await setArticleTags(staffCtx(staff.admin), { number: d.number, tagIds: [tag.tagId] });
    for (const [fromPath, articleId, toPath] of [
      [leakRedirectPaths(d.number).byArticle, d.articleId, null],
      [leakRedirectPaths(d.number).byPath, null, `/kb/a/${d.number}`],
    ] as const)
      await asActor(pools.app, SYSTEM, (c) => c.query(`insert into hdk_redirects (from_path, to_article_id, to_path) values ($1, $2, $3)`, [fromPath, articleId, toPath]));
    // Пути поиска (веха K4) читают индекс: строки частей пишет задача kb.index, очередь в тесте её не запускает.
    await runIndexJob({ type: 'system', job: 'kb.index' }, { articleId: d.articleId });
    const version = RELEASE[kind];
    const release = await pools.root.query<{ release_id: string }>(
      'insert into hdk_releases (version, released_at, audience) values ($1, current_date, $2) returning release_id', [version, kind],
    );
    const id = release.rows[0]!.release_id;
    await pools.root.query("insert into hdk_release_translations (release_id, locale, title, intro) values ($1, 'ru', $2, $3)", [id, `Выпуск ${phrase}`, phrase]);
    const item = await pools.root.query<{ item_id: string }>(
      "insert into hdk_release_items (release_id, kind, position, article_id) values ($1, 'new', 0, $2) returning item_id", [id, d.articleId],
    );
    await pools.root.query("insert into hdk_release_item_translations (item_id, locale, text) values ($1, 'ru', $2)", [item.rows[0]!.item_id, phrase]);
    await pools.root.query("update hdk_releases set status = 'published' where release_id = $1", [id]);
    made[kind] = { articleId: d.articleId, articleNumber: d.number, articleSlug: `pamyatka-${phrase}`, sectionNumber: s.number, sectionSlug: 'sklad', fileId: image.mediaId, phrase, releaseVersion: version };
  }
  probes = made;
  // Публичная статья ссылается на обе закрытые блоком-ссылкой: вложенное тоже на пути чтения.
  await article(staff, { title: 'Статья со ссылками', sectionId: s.sectionId, doc: docWith({ links: [made.clients.articleNumber, made.internal.articleNumber] }) });
});
afterEach(() => {
  setStorageForTests(null);
  setScannerForTests(null);
  setJobQueueForTests(null);
  setAiClientForTests();
  setLeakEmbedServer(null);
});

const has = (text: string, kind: Kind) => text.toLowerCase().includes(PHRASE[kind]);

/**
 * Вызов строки реестра. Путям отдельной справки (EXT1-4d, решение 0347) на время вызова справка LEAK_SITE поверх
 * Справки, где лежит открытая статья: справка отдаёт её и не отдаёт статьи клиентского и внутреннего пространств.
 * Справка у Справки бывает только здесь (экран её не даёт), чтобы проба открытой статьи была той же.
 */
async function fetchPath(path: LeakPath, reader: LeakReader, locale: Locale, probe: LeakProbe): Promise<string> {
  if (!LEAK_SITE_PATHS.has(path.name)) return path.fetch(reader, locale, probe);
  await pools.root.query(`insert into hdk_help_sites (space_id, code) select space_id, $1 from hdk_spaces where code = 'help'`, [LEAK_SITE]);
  try {
    return await path.fetch(reader, locale, probe);
  } finally {
    await pools.root.query(`delete from hdk_help_sites where code = $1`, [LEAK_SITE]);
  }
}

test('closed article phrase never reaches a visitor, internal phrase never reaches a client', async () => {
  // Фраза действительно лежит в копии во всех пяти местах: иначе тест проверял бы пустоту.
  const copy = (await pools.root.query(`select title, slug, summary, body_text, doc::text as doc, tag_ids from hdk_published where article_number = $1`, [probes.internal.articleNumber])).rows[0];
  for (const field of ['title', 'slug', 'summary', 'body_text'] as const) expect(copy[field], field).toContain(PHRASE.internal);
  expect(copy.doc).toContain(`Подпись ${PHRASE.internal}`);
  expect(copy.tag_ids).toHaveLength(1);

  expect(KB_LEAK_PATHS.length).toBeGreaterThan(0);
  for (const locale of LOCALES_CHECKED) {
    for (const path of KB_LEAK_PATHS) {
      const reader = path.zone === 'public' ? VISITOR : client;
      for (const kind of ['internal', 'clients'] as const) {
        const out = await fetchPath(path, reader, locale, probes[kind]);
        const label = `${path.name}, ${locale}, проба ${kind}`;
        expect(has(out, 'internal'), `${label}: фраза внутренней статьи`).toBe(false);
        if (path.zone === 'public') expect(has(out, 'clients'), `${label}: фраза клиентской статьи`).toBe(false);
      }
    }
  }
});

// Пути, которые текста статьи не отдают и при открытой статье: у них контроль свой.
const HOME = new Set(['publicHome', 'clientHelpHome', 'publicSectionLocations', 'publicLocations section', 'publicHelpSite']);
const FILE = new Set(['publicArticleFileResponse', 'clientSolutionFileResponse', 'handleEmbedHelpMedia']);
// Ссылки на решения в обращении (clientSolutionRefs) берут только копии с аудиторией clients: открытую для всех статью
// путь не отдаёт по замыслу, контроль только клиентской пробой.
const CLIENTS_ONLY = new Set(['clientSolutionRefs']);
// Адрес без slug отвечает перенаправлением на действующий адрес раздела: в нём только адрес раздела.
const MOVED = new Set(['publicSection по номеру']);

test('every path returns the phrase of an article open to the reader', async () => {
  for (const path of KB_LEAK_PATHS) {
    const reader = path.zone === 'public' ? VISITOR : client;
    // Открытая читателю статья: публичная для обеих зон, клиентская ещё и для кабинета.
    const open = path.zone === 'public' ? (['public'] as const) : CLIENTS_ONLY.has(path.name) ? (['clients'] as const) : (['public', 'clients'] as const);
    for (const kind of open) {
      const out = await fetchPath(path, reader, 'ru', probes[kind]);
      const label = `${path.name}, проба ${kind}`;
      if (HOME.has(path.name)) expect(out, label).toContain('Склад');
      else if (FILE.has(path.name)) expect(out.startsWith('200\n'), label).toBe(true);
      else if (MOVED.has(path.name)) expect(out, label).toContain('"kind":"moved"');
      else expect(has(out, kind), `${label}: ${out.slice(0, 200)}`).toBe(true);
    }
  }
});

// План HDK3, Ж2 (решение 0677): архив базы. Открытая статья лежит в отдельной базе со своим сайтом; после архива ни один путь
// реестра не отдаёт её фразу, в том числе ответ из кеша и файл, запрошенный до архива. После возврата пути снова её отдают.
test('an archived base disappears from every path and comes back after restoring', async () => {
  const { articleId, sectionNumber } = probes.public;
  await pools.root.query(`delete from hdk_releases`);
  await pools.root.query(`insert into hdk_spaces (code, max_audience, approval_policy, position) values ('dilery', 'public', '{"steps":1,"self_publish":false}', 40)`);
  await pools.root.query(`insert into hdk_space_translations (space_id, locale, name) select space_id, 'ru', 'Дилеры' from hdk_spaces where code = 'dilery'`);
  await pools.root.query(`insert into hdk_help_sites (space_id, code) select space_id, $1 from hdk_spaces where code = 'dilery'`, [LEAK_SITE]);
  const target = `(select space_id from hdk_spaces where code = 'dilery')`;
  for (const [table, key] of [['hdk_articles', 'article_id'], ['hdk_published', 'article_id'], ['hdk_search_documents', 'ref_id']] as const)
    await rootWithoutTriggers(`update ${table} set space_id = ${target} where ${key} = $1`, [articleId]);
  await rootWithoutTriggers(`update hdk_sections set space_id = ${target} where number = $1`, [sectionNumber]);
  const open = async () => {
    await pools.root.query(`delete from hdc_rate_limits`);
    const found = new Set<string>();
    for (const path of KB_LEAK_PATHS) if (has(await path.fetch(path.zone === 'public' ? VISITOR : client, 'ru', probes.public), 'public')) found.add(path.name);
    return found;
  };
  const before = await open();
  // Контроль: до архива фразу отдаёт большинство путей (релизы удалены, файлы и адреса разделов фразы не содержат).
  expect(before.size).toBeGreaterThan(40);
  await pools.root.query(`update hdk_spaces set archived_on = now() where code = 'dilery'`);
  expect([...(await open())]).toEqual([]);
  for (const path of KB_LEAK_PATHS.filter((row) => FILE.has(row.name))) expect((await path.fetch(path.zone === 'public' ? VISITOR : client, 'ru', probes.public)).startsWith('200\n'), path.name).toBe(false);
  await pools.root.query(`update hdk_spaces set archived_on = null where code = 'dilery'`);
  expect([...(await open())].sort()).toEqual([...before].sort());
});

test('every read function of the public and help api has a row in the registry', () => {
  // Построители адресов текста не читают; publicFeedback пишет оценку. Лента (publicFeed, publicFeedResponse) со строкой
  // реестра потока Г (Г2).
  const NOT_A_READ_PATH = new Set(['absoluteUrl', 'articleRef', 'helpArticlePath', 'helpPrintPath', 'helpSectionPath', 'parseSectionRef', 'publicArticlePath', 'publicFeedPath', 'publicHomePath', 'publicPrintPath', 'publicSectionPath', 'publicFeedback']);
  // These construct URLs, XML or HTTP from their arguments. All discovery queries run above with the public actor.
  // llmsIndex собирает текст llms.txt из переданных строк (их читают publicLlmsArticles и publicSectionLocations с
  // строками реестра); publicSearchPath строит адрес поиска (план IMP2, решения 6 и 9).
  for (const pure of ['discoveryResponse', 'indexHomes', 'languageLinks', 'llmsIndex', 'sitemapIndex', 'sitemapParts', 'publicReleasePath', 'publicReleasesPath', 'publicSearchPath']) NOT_A_READ_PATH.add(pure);
  // Просмотр открытой справки (веха K8, KB-53): отдаёт только идентификатор статьи с публичной копией, текста нет;
  // что клиентская и внутренняя статья дают null, проверяет kb-article-views.test.ts.
  NOT_A_READ_PATH.add('publicViewArticleId');
  // "Часто ищут" (решение 0389 п. 29): фразы администратора из настройки kb.popular_queries, таблицы статей не читает.
  NOT_A_READ_PATH.add('publicPopularQueries');
  // Отдельные справки (EXT1-4d): построители адресов; publicSiteCodes отдаёт только адреса справок, текста статей нет.
  for (const pure of ['publicSitePath', 'publicSiteLlmsPath', 'publicSiteSitemapPath', 'publicSiteCodes']) NOT_A_READ_PATH.add(pure);
  // Домен базы (план HDK3, Д4): siteBaseUrl строит адрес; publicHost и publicSiteByHost отдают код, название, цвет и ссылки
  // подвала базы, открытой посетителю, статей не читают. Закрытая база по домену не находится: hdk3-site-domain.test.ts.
  for (const site of ['siteBaseUrl', 'publicHost', 'publicSiteByHost']) NOT_A_READ_PATH.add(site);
  // Разрешение на сертификат домена базы (план HDK3, Д7, решение 0679): отдаёт только да или нет через publicSiteByHost, статей
  // не читает. Отказ закрытой и архивной базе проверяет hdk3-domain-certs.test.ts.
  NOT_A_READ_PATH.add('domainMayHaveCertificate');
  // Отбор релизов и список справок (план HDK3, Г1, Е3): чистые функции, названия модулей и открытых посетителю справок.
  for (const name of ['filterReleases', 'releaseFilterOf', 'publicReleaseModules', 'publicSites']) NOT_A_READ_PATH.add(name);
  // Будет ли ответ AI посетителю (решение 0470): отдаёт только да или нет по настройке kb.answer_enabled, статей не читает.
  NOT_A_READ_PATH.add('publicAnswerAvailable');
  // Страница поиска (решение 0470): publicSearchPage только читает заголовки запроса Next и вызывает publicSearchForPage,
  // у которой строка реестра есть; вне запроса Next её не вызвать.
  NOT_A_READ_PATH.add('publicSearchPage');
  const names = [...Object.entries(publicApi), ...Object.entries(readerApi)].filter(([name, value]) => typeof value === 'function' && !NOT_A_READ_PATH.has(name)).map(([name]) => name);
  const missing = names.filter((name) => !KB_LEAK_PATHS.some((path) => path.name === name || path.name.startsWith(`${name} `)));
  expect(missing, 'функция чтения без строки в tests/helpers/kb-leak-paths.ts не проверена на утечку (K-T2)').toEqual([]);
});

// HDK1 К1: точки входа клиента, виджета и встраивания в модулях api, которые читают опубликованную копию.
const API_DIR = fileURLToPath(new URL('../../src/modules/hdk/api/', import.meta.url));
// Модуль читает копию сам (таблица hdk_published, kbPublished) или через чтение ядра для читателя.
const READS_PUBLISHED = /kbPublished|hdk_published|from '\.\.\/core\/(reader|search|release-reader|article-links|answers|word-search)'/;
// Параметр функции говорит, что её вызывают для клиента или посетителя: контекст или актор клиента, читатель ответа,
// актор public, запрос маршрута (виджет и встраивание читают актора из токена в запросе).
const READER_PARAM = /\b(ClientContext|ClientActor|PublicActor|AnswerReader|Client|Actor)\b|\bRequest\b/;

/** Модули api, читающие копию прямо или через другой такой же модуль api, и их точки входа для читателя. */
function readerExports(): { file: string; name: string }[] {
  const files = readdirSync(API_DIR).filter((name) => /\.tsx?$/.test(name));
  const source = new Map(files.map((name) => [name, readFileSync(join(API_DIR, name), 'utf8')]));
  const reads = new Set(files.filter((name) => READS_PUBLISHED.test(source.get(name)!)));
  for (let grown = true; grown; ) {
    grown = false;
    for (const name of files) {
      if (reads.has(name)) continue;
      const imports = [...source.get(name)!.matchAll(/from '\.\/([\w-]+)'/g)].map((m) => m[1]);
      if (imports.some((i) => reads.has(`${i}.ts`) || reads.has(`${i}.tsx`))) {
        reads.add(name);
        grown = true;
      }
    }
  }
  const found: { file: string; name: string }[] = [];
  const declaration = /export (?:async )?function (\w+)\s*(?:<[^>]*>)?\(([\s\S]*?)\)\s*(?::|\{)|export const (\w+)\s*(?::\s*([\w<>, ]+))?\s*=\s*(?:async\s*)?\(([^)]*)\)\s*(?::[^=]*)?=>/g;
  for (const file of [...reads].sort()) {
    for (const m of source.get(file)!.matchAll(declaration)) {
      const params = `${m[2] ?? ''} ${m[4] ?? ''} ${m[5] ?? ''}`;
      if (READER_PARAM.test(params)) found.push({ file, name: (m[1] ?? m[3])! });
    }
  }
  return found;
}

test('every reader-facing export of an hdk api module that reads the published copy has a row in the registry', () => {
  // Отдают читателю не текст статьи: запись (оценка, просмотр, исход подсказки, подписка, прочтение), хеш, число или да/нет.
  const NOT_A_LEAK_PATH = new Set([
    'answerAvailable', // да или нет по настройке kb.answer_enabled
    'noteArticleView', // пишет просмотр, ничего не возвращает
    'handleArticleViewBeacon', // пишет просмотр, ответ 204 без тела одинаков для любой статьи
    'recordSolutionFeedback', // пишет оценку, возвращает только counted
    'recordFeedbackOf', // пишет оценку клиента
    'recordClientFeedback', // пишет оценку клиента
    'handlePublicFeedback', // пишет оценку посетителя
    'visitorHash', // хеш адреса посетителя
    'readerHash', // хеш читателя
    'handleSearchClick', // пишет переход из выдачи поиска
    'unreadReleaseCount', // только число непрочитанных выпусков
    'markReleaseRead', // пишет прочтение выпуска
    'setReleaseSubscription', // пишет подписку на выпуски
    'recordSuggestNotHelped', // пишет исход подсказки
    'recordSuggestTicket', // пишет исход подсказки
    // Похожие идеи: строки индекса вида idea с текстами модуля hdi (заголовок и описание идеи), статей не читает.
    'searchIdeaDocuments',
    // Импорт статей: только сотрудник (currentStaff), клиенту и посетителю отказ до чтения.
    'handleKbImportRequest',
    // Загрузка спецификации API: только сотрудник (currentStaff), отдаёт перенаправление с кодом итога.
    'handleApiSpecUpload',
  ]);
  // Общие шаги и маршруты, которые проверяет строка реестра под другим именем: имя строки указано рядом.
  const COVERED_BY: Record<string, string> = {
    askAs: 'askQuestion и readAnswer', // общий шаг askQuestion и publicAskQuestion
    readAs: 'askQuestion и readAnswer', // общий шаг readAnswer и publicReadAnswer
    readAnswer: 'askQuestion и readAnswer',
    prepareAnswer: 'publicPrepareAnswer', // задача ответа; для клиента её вызывает runAnswerJob в строке askQuestion
    offeredParts: 'askQuestion и readAnswer', // части ответа (findAnswerParts) в вопросе клиента и посетителя
    handleKbSearchRequest: 'GET /api/kb/search zone=portal', // и строки zone=site
    handleKbExportRequest: 'requestKbExport article markdown', // ставит задачу выгрузки, файл собирает exportFlow
  };
  // Связанные решения сотрудника (relatedSolutions, relatedSolutionsFor в suggest.ts) сюда не попадают: параметр
  // StaffContext, ticketSearchKeyFor отказывает не сотруднику (forbidden); клиенту и посетителю они не отдаются.
  const found = readerExports();
  expect(found.length, 'сверка не нашла ни одной точки входа: изменился вид объявлений в api').toBeGreaterThan(20);
  for (const [name, row] of Object.entries(COVERED_BY)) expect(KB_LEAK_PATHS.some((path) => path.name === row), `${name}: нет строки "${row}"`).toBe(true);
  const missing = found
    .filter(({ name }) => !NOT_A_LEAK_PATH.has(name) && !(name in COVERED_BY))
    .filter(({ name }) => !KB_LEAK_PATHS.some((path) => path.name === name || path.name.startsWith(`${name} `)))
    .map(({ file, name }) => `${file}: ${name}`);
  expect(missing, 'точка входа читателя без строки в tests/helpers/kb-leak-paths.ts не проверена на утечку (HDK1 К1)').toEqual([]);
});
