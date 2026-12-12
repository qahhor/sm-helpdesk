import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import type { AnswerDeps } from '@/modules/hdk/api/answer';
import { saveSolutionMeta } from '@/modules/hdk/api/editor';
import { helpSiteChoices } from '@/modules/hdk/api/help-sites';
import {
  publicAskQuestion,
  publicDiscoveryPages,
  publicHelpSite,
  publicHome,
  publicLlmsArticles,
  publicPopular,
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

  await pools.root.query(`insert into hdk_article_views (article_id, locale, viewed_on, views) values ($1, 'ru', current_date, 50), ($2, 'ru', current_date, 40)`, [partner.articleId, main.articleId]).catch(() => undefined);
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
  expect(await helpSiteOfSpace(admin, { code: 'partners' })).toEqual({ code: 'partners', accent: 'green' });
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
