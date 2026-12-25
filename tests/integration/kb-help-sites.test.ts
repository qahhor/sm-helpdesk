import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { createStubPurger, MemoryJobQueue, setCdnPurgerForTests, setJobQueueForTests } from '@/modules/hdc/testing';
import { absoluteUrl, publicSiteLlmsPath } from '@/modules/hdk/urls';
import { runCdnPurgeJob } from '@/worker/cdn-jobs';
import { type AnswerDeps, offeredParts } from '@/modules/hdk/api/answer';
import { runAnswerJob } from '@/modules/hdk/api/answer-jobs';
import { saveSolutionMeta } from '@/modules/hdk/api/editor';
import { helpSiteChoices } from '@/modules/hdk/api/help-sites';
import {
  publicAskQuestion,
  publicDiscoveryPages,
  publicFeed,
  publicHelpSite,
  publicHome,
  publicLlmsArticles,
  publicPopular,
  publicReadAnswer,
  publicSearchKb,
  publicSection,
  publicSiteCodes,
  publicSiteLlms,
  publicSiteSitemap,
  publicSuggestTitles,
} from '@/modules/hdk/api/public';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { helpSiteOfSpace, saveHelpSite, saveSpace } from '@/modules/hdk/api/spaces';
import { setBotCheckForTests } from '@/security/bot-check';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import type { Draft } from './helpers/kb-flow';
import { article, docWith, type ReaderStaff, readerStaff, section } from './helpers/kb-reader';

// Отдельные справки (EXT1-4d, KX-2; миграция 0327, решение 0347). Справка партнёров это открытое пространство со своей
// главной /{язык}/kb/{адрес}: её главная, поиск, подсказки, ответ AI, карта сайта и llms.txt только из её статей, а
// общая справка их не показывает. Статья клиентского пространства в справку партнёров не попадает (критерий плана).

const INDEX: SystemActor = { type: 'system', job: 'kb.index' };
let staff: ReaderStaff;

beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  setAiClientForTests(new StubAiClient());
  staff = await readerStaff();
  await pools.root.query(`delete from hdc_rate_limits`);
});
afterEach(() => {
  setJobQueueForTests(null);
  setAiClientForTests();
  setBotCheckForTests(null);
});

/** Открытое пространство партнёров со справкой partners (управляющий со свежим входом, как экраном). */
async function partnersSite(accent: 'brand' | 'teal' = 'teal') {
  const admin = staffCtx(staff.admin);
  await saveSpace(admin, { code: 'partners', names: { ru: 'Партнёры', en: 'Partners' }, maxAudience: 'public' });
  await saveHelpSite(admin, { code: 'partners', site: { code: 'partners', accent } });
}

/** Открытая статья Справки, перенесённая в пространство партнёров публикующим обоих пространств (Customer Care). */
async function partnerArticle(title: string, text: string, sectionId?: string): Promise<Draft> {
  const d = await article(staff, { title, doc: docWith({ text }) });
  await saveSolutionMeta(staffCtx(staff.care), { number: d.number, moduleId: staff.moduleId, audience: 'public', spaceCode: 'partners', ...(sectionId ? { sectionId } : {}) });
  await runIndexJob(INDEX, { articleId: d.articleId });
  return d;
}

async function mainArticle(title: string, text: string, options: { audience?: 'public' | 'clients'; space?: 'help' | 'clients'; sectionId?: string } = {}): Promise<Draft> {
  const d = await article(staff, { title, doc: docWith({ text }), ...options });
  await runIndexJob(INDEX, { articleId: d.articleId });
  return d;
}

test('главная справки показывает только её пространство, общая главная и "Популярное" его не показывают', async () => {
  await partnersSite();
  const partnerSection = await section(staff, 'partners', { ru: 'Для партнёров' });
  const helpSection = await section(staff, 'help', { ru: 'Касса' });
  const partner = await partnerArticle('Подключение партнёра zqpartner', 'Партнёр подключает клиента zqpartner', partnerSection.sectionId);
  const main = await mainArticle('Закрытие смены zqmain', 'Смена закрывается zqmain', { sectionId: helpSection.sectionId });

  const site = await publicHelpSite({ code: 'partners', locale: 'ru' });
  expect(site?.site).toMatchObject({ code: 'partners', name: 'Партнёры', accent: 'teal' });
  expect(site!.home.spaces).toHaveLength(1);
  expect(site!.home.spaces[0]!.sections.map((s) => s.name)).toEqual(['Для партнёров']);
  expect(await publicHelpSite({ code: 'nosuch', locale: 'ru' })).toBeNull();
  expect(await publicHelpSite({ code: 'Bad Code', locale: 'ru' })).toBeNull();

  const home = await publicHome({ locale: 'ru' });
  const names = home.spaces.flatMap((space) => space.sections.map((s) => s.name));
  expect(names).toContain('Касса');
  expect(names).not.toContain('Для партнёров');

  // Раздел справки знает свою справку (полоса на странице), раздел общей нет.
  const sectionOf = async (number: number) => {
    const first = await publicSection({ ref: `${number}`, locale: 'ru' });
    const found = first?.kind === 'moved' ? await publicSection({ ref: first.to.split('/').pop()!, locale: 'ru' }) : first;
    return found?.kind === 'section' ? found.site : undefined;
  };
  expect(await sectionOf(partnerSection.number)).toMatchObject({ code: 'partners', accent: 'teal' });
  expect(await sectionOf(helpSection.number)).toBeNull();

  await pools.root.query(`insert into hdk_article_views (article_id, locale, zone, day, count) values ($1, 'ru', 'public', current_date - 1, 50), ($2, 'ru', 'public', current_date - 1, 40)`, [partner.articleId, main.articleId]);
  const mainPopular = (await publicPopular({ locale: 'ru' })).map((card) => card.number);
  const sitePopular = (await publicPopular({ locale: 'ru', site: 'partners' })).map((card) => card.number);
  expect(mainPopular).not.toContain(partner.number);
  expect(sitePopular).not.toContain(main.number);
  expect(await publicPopular({ locale: 'ru', site: 'nosuch' })).toEqual([]);
});

test('поиск и подсказки: справка ищет только в себе, общая справка без её статей, чужого адреса справки нет', async () => {
  await partnersSite();
  const partner = await partnerArticle('Договор партнёра zqdeal', 'Договор партнёра zqdeal подписывается в кабинете');
  const main = await mainArticle('Договор клиента zqdeal', 'Договор клиента zqdeal в разделе Документы');

  const inSite = (await publicSearchKb({ text: 'zqdeal', locale: 'ru', site: 'partners' })).articles.map((a) => a.number);
  expect(inSite).toEqual([partner.number]);
  const inMain = (await publicSearchKb({ text: 'zqdeal', locale: 'ru' })).articles.map((a) => a.number);
  expect(inMain).toContain(main.number);
  expect(inMain).not.toContain(partner.number);
  expect((await publicSearchKb({ text: 'zqdeal', locale: 'ru', site: 'nosuch' })).articles).toEqual([]);

  const suggestSite = (await publicSuggestTitles({ prefix: 'Договор', locale: 'ru', site: 'partners' })).map((s) => s.number);
  expect(suggestSite).toEqual([partner.number]);
  const suggestMain = (await publicSuggestTitles({ prefix: 'Договор', locale: 'ru' })).map((s) => s.number);
  expect(suggestMain).not.toContain(partner.number);
});

test('статья клиентского пространства не попадает в открытую справку партнёров ни поиском, ни картой сайта', async () => {
  await partnersSite();
  const partner = await partnerArticle('Тариф партнёра zqtariff', 'Тариф партнёра zqtariff');
  const clientOnly = await mainArticle('Тариф клиента zqtariff', 'Тариф клиента zqtariff', { space: 'clients', audience: 'clients' });
  const inSite = (await publicSearchKb({ text: 'zqtariff', locale: 'ru', site: 'partners' })).articles.map((a) => a.number);
  expect(inSite).toEqual([partner.number]);
  expect(inSite).not.toContain(clientOnly.number);
  const map = (await publicSiteSitemap('partners'))!;
  expect(map).toContain(`/kb/a/${partner.number}-`);
  expect(map).not.toContain(`/kb/a/${clientOnly.number}-`);
});

test('карта сайта и llms.txt: у справки только свои статьи и главная, общие без статей справки; индекс знает адрес', async () => {
  await partnersSite();
  const partner = await partnerArticle('Обмен с партнёром zqswap', 'Обмен zqswap');
  const main = await mainArticle('Обмен с банком zqswap', 'Обмен с банком zqswap');

  const map = (await publicSiteSitemap('partners'))!;
  expect(map).toContain('<urlset');
  expect(map).toContain('/ru/kb/partners</loc>');
  expect(map).toContain(`/ru/kb/a/${partner.number}-`);
  expect(map).not.toContain(`/kb/a/${main.number}-`);
  expect(await publicSiteSitemap('nosuch')).toBeNull();

  const llms = (await publicSiteLlms('partners'))!;
  expect(llms.startsWith('# Партнёры')).toBe(true);
  expect(llms).toContain('Обмен с партнёром zqswap');
  expect(llms).not.toContain('Обмен с банком zqswap');
  expect(llms).not.toContain('llms-full.txt');
  expect(await publicSiteLlms('nosuch')).toBeNull();

  const pages = JSON.stringify(await publicDiscoveryPages());
  expect(pages).toContain(`"/ru/kb/a/${main.number}-`);
  expect(pages).not.toContain(`/kb/a/${partner.number}-`);
  const general = (await publicLlmsArticles()).map((a) => a.title);
  expect(general).toContain('Обмен с банком zqswap');
  expect(general).not.toContain('Обмен с партнёром zqswap');
  expect(await publicSiteCodes()).toEqual(['partners']);
});

test('ответ AI справки ищет только в её пространстве, общий ответ без её пространства', async () => {
  await partnersSite();
  setBotCheckForTests({ enabled: true, verify: async () => 'passed' });
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.answer_enabled', 'true'::jsonb) on conflict (code) do update set value = excluded.value`);
  const seen: unknown[] = [];
  const deps: AnswerDeps = {
    findParts: async (_reader, input) => {
      seen.push(input.spaces);
      return { parts: [] };
    },
  };
  const spaceId = (await pools.root.query(`select space_id from hdk_spaces where code = 'partners'`)).rows[0].space_id as string;
  await publicAskQuestion({ question: 'Как подключить партнёра?', locale: 'ru' }, { rateKey: 'kb-site:a', botToken: 'ok' }, deps, 'partners');
  await publicAskQuestion({ question: 'Как подключить партнёра?', locale: 'ru' }, { rateKey: 'kb-site:b', botToken: 'ok' }, deps);
  expect(seen).toEqual([{ only: [spaceId] }, { except: [spaceId] }]);
  // Справки нет: ответа нет, поиск частей не вызывается.
  expect(await publicAskQuestion({ question: 'Как подключить партнёра?', locale: 'ru' }, { rateKey: 'kb-site:c', botToken: 'ok' }, deps, 'nosuch')).toEqual({ status: 'no_answer', articles: [] });
  expect(seen).toHaveLength(2);
  await expect(publicAskQuestion({ question: 'Как подключить партнёра?', locale: 'ru' }, { rateKey: 'kb-site:d', botToken: 'ok' }, deps, 'Bad Code')).rejects.toMatchObject({ code: 'invalid_input' });
});

test('saveHelpSite: только управляющий открытого пространства, не у Справки, адрес один, журнал аудита', async () => {
  const admin = staffCtx(staff.admin);
  await saveSpace(admin, { code: 'partners', names: { ru: 'Партнёры' }, maxAudience: 'clients' });
  // Закрытое пространство справкой не становится.
  await expect(saveHelpSite(admin, { code: 'partners', site: { code: 'partners', accent: 'brand' } })).rejects.toMatchObject({ code: 'invalid_input' });
  await saveSpace(admin, { code: 'partners', names: { ru: 'Партнёры' }, maxAudience: 'public' });
  // Общая Справка отдельной справкой не становится, адреса из занятых слов и цвета вне списка нет.
  await expect(saveHelpSite(admin, { code: 'help', site: { code: 'main', accent: 'brand' } })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveHelpSite(admin, { code: 'partners', site: { code: 'search', accent: 'brand' } })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveHelpSite(admin, { code: 'partners', site: { code: 'partners', accent: 'red' } })).rejects.toMatchObject({ code: 'invalid_input' });
  // Не управляющий: отказ.
  const author = staffCtx(staff.author);
  await expect(saveHelpSite(author, { code: 'partners', site: { code: 'partners', accent: 'brand' } })).rejects.toMatchObject({ code: expect.stringMatching(/forbidden|not_found/) });

  await saveHelpSite(admin, { code: 'partners', site: { code: 'partners', accent: 'green' } });
  expect(await helpSiteOfSpace(admin, { code: 'partners' })).toMatchObject({ code: 'partners', accent: 'green' });
  expect((await helpSiteChoices()).map((c) => c.code)).toEqual(['partners']);
  // Второе пространство с тем же адресом: конфликт.
  await saveSpace(admin, { code: 'dealers', names: { ru: 'Дилеры' }, maxAudience: 'public' });
  await expect(saveHelpSite(admin, { code: 'dealers', site: { code: 'partners', accent: 'brand' } })).rejects.toMatchObject({ code: 'conflict' });

  await saveHelpSite(admin, { code: 'partners', site: null });
  expect(await helpSiteOfSpace(admin, { code: 'partners' })).toBeNull();
  const audit = (await pools.root.query(`select diff from hdc_audit_log where action = 'kb.help_site_changed' order by created_on`)).rows.map((r) => r.diff);
  expect(audit).toHaveLength(2);
  expect(audit[0]).toMatchObject({ from: null, to: { code: 'partners', accent: 'green' } });
  expect(audit[1]).toMatchObject({ from: { code: 'partners' }, to: null });
  // Сотрудник без свежего входа: отказ (как у остальных настроек пространства).
  const stale = { ...admin, freshAuthAt: new Date(0) };
  await expect(saveHelpSite(stale, { code: 'partners', site: { code: 'partners', accent: 'brand' } })).rejects.toMatchObject({ code: expect.stringMatching(/stale_session|forbidden/) });
});

test('HDK1 Б3: ответ отдельной справки не попадает в кеш общей справки, старая запись кеша её статьи не отдаётся', async () => {
  // Решение 0347 п. 6 и разбор hdk-improve Б3 (решение 0513).
  await partnersSite();
  const jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  setBotCheckForTests({ enabled: true, verify: async () => 'passed' });
  await pools.root.query(`delete from hdk_answer_cache`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.answer_enabled', 'true'::jsonb) on conflict (code) do update set value = excluded.value`);
  const partner = await partnerArticle('Подключение партнёра zqcache', 'Партнёр подключается в кабинете zqcache');
  const main = await mainArticle('Подключение клиента zqcache', 'Клиент подключается в разделе Настройки zqcache');
  const blocksOf = async (articleId: string) => ((await pools.root.query(`select doc from hdk_published where article_id = $1 and locale = 'ru'`, [articleId])).rows[0].doc.blocks as { attrs: { id: string } }[]).map((b) => b.attrs.id);
  const deps = (a: Draft): AnswerDeps => ({ findParts: async (reader) => ({ parts: await offeredParts(reader, [{ articleId: a.articleId, locale: 'ru', part: 0, blockIds: await blocksOf(a.articleId) }]) }) });
  const runJobs = async () => {
    for (const job of jobs.sent.filter((j) => j.name === 'kb.answer')) await runAnswerJob({ type: 'system', job: 'kb.answer' }, job.data);
    jobs.sent.length = 0;
  };
  const question = { question: 'Как подключить?', locale: 'ru' as const };
  const inSite = await publicAskQuestion(question, { rateKey: 'kb-cache:a', botToken: 'ok' }, deps(partner), 'partners');
  expect(inSite.status).toBe('pending');
  await runJobs();
  if (inSite.status === 'pending') expect((await publicReadAnswer({ answerId: inSite.answerId, pollToken: inSite.pollToken })).status).toBe('answered');
  expect((await pools.root.query(`select count(*)::int as n from hdk_answer_cache`)).rows[0].n).toBe(0);

  // Запись кеша, оставшаяся до правки, со статьёй справки: общая справка её не отдаёт и спрашивает модель заново.
  const [row] = (await pools.root.query(`select lead_id, block_refs, article_ids from hdk_answers where answer_id = $1`, [inSite.status === 'pending' ? inSite.answerId : null])).rows;
  const { answerCacheKey } = await import('@/modules/hdk/api/answer');
  await pools.root.query(`insert into hdk_answer_cache (question_hash, locale, lead_id, block_refs, article_ids, expires_on) values ($1, 'ru', $2, $3::jsonb, $4::uuid[], now() + interval '1 day')`, [answerCacheKey(question.question, 'ru'), row.lead_id, JSON.stringify(row.block_refs), row.article_ids]);
  const general = await publicAskQuestion(question, { rateKey: 'kb-cache:b', botToken: 'ok' }, deps(main));
  expect(general.status).toBe('pending');
  expect(jobs.sent.filter((j) => j.name === 'kb.answer')).toHaveLength(1);
  await runJobs();
  if (general.status !== 'pending') return;
  const view = await publicReadAnswer({ answerId: general.answerId, pollToken: general.pollToken });
  expect(JSON.stringify(view)).not.toContain(partner.articleId);
  expect((await pools.root.query(`select from_cache from hdk_answers where answer_id = $1`, [general.answerId])).rows[0].from_cache).toBe(false);
});

test('HDK1 Б4: "Популярное" отдельной справки отбирает её статьи до предела 6, а не после', async () => {
  // Разбор hdk-improve Б4 (решение 0513): 6 популярных статей общей справки не вытесняют статьи справки партнёров.
  await partnersSite();
  const partner = await partnerArticle('Подключение партнёра zqpop', 'Партнёр подключается zqpop');
  const mains: Draft[] = [];
  for (let i = 0; i < 6; i += 1) mains.push(await mainArticle(`Общая статья ${i} zqpop`, `Текст ${i} zqpop`));
  const yesterday = `current_date - 1`;
  for (const m of mains) await pools.root.query(`insert into hdk_article_views (article_id, locale, zone, day, count) values ($1, 'ru', 'public', ${yesterday}, 50)`, [m.articleId]);
  await pools.root.query(`insert into hdk_article_views (article_id, locale, zone, day, count) values ($1, 'ru', 'public', ${yesterday}, 5)`, [partner.articleId]);
  expect((await publicPopular({ locale: 'ru', site: 'partners' })).map((card) => card.number)).toEqual([partner.number]);
  const general = (await publicPopular({ locale: 'ru' })).map((card) => card.number);
  expect(general).toHaveLength(6);
  expect(general).not.toContain(partner.number);
});

test('HDK2 Б18: лента общей справки без статей отдельных справок', async () => {
  await partnersSite();
  await partnerArticle('Обмен с партнёром zqfeed', 'Обмен zqfeed');
  await mainArticle('Обмен с банком zqfeed', 'Обмен с банком zqfeed');
  const titles = (await publicFeed({ locale: 'ru' })).map((item) => item.title);
  expect(titles).toContain('Обмен с банком zqfeed');
  expect(titles).not.toContain('Обмен с партнёром zqfeed');
});

test('HDK2 М26: сброс кеша трогает llms.txt только справки пространства статьи', async () => {
  const purger = createStubPurger();
  setCdnPurgerForTests(purger);
  try {
    await partnersSite();
    const admin = staffCtx(staff.admin);
    await saveSpace(admin, { code: 'dealers', names: { ru: 'Дилеры' }, maxAudience: 'public' });
    await saveHelpSite(admin, { code: 'dealers', site: { code: 'dealers', accent: 'teal' } });
    const system = { type: 'system', job: 'kb.cdn_purge' } as const;
    const llms = (code: string) => absoluteUrl(process.env.HUB_URL!, publicSiteLlmsPath(code));
    await runCdnPurgeJob(system);
    purger.calls.length = 0;
    await mainArticle('Обмен с банком zqcdn', 'Обмен с банком zqcdn');
    await runCdnPurgeJob(system);
    const general = new Set(purger.calls.flat());
    expect(general.size).toBeGreaterThan(0);
    expect(general.has(llms('partners'))).toBe(false);
    expect(general.has(llms('dealers'))).toBe(false);
    purger.calls.length = 0;
    await partnerArticle('Обмен с партнёром zqcdn', 'Обмен zqcdn');
    await runCdnPurgeJob(system);
    const partner = new Set(purger.calls.flat());
    expect(partner.has(llms('partners'))).toBe(true);
    expect(partner.has(llms('dealers'))).toBe(false);
  } finally {
    setCdnPurgerForTests(null);
  }
});
