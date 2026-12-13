import { randomInt } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signInAs, withOwnAddress } from './helpers/client';
import { dbRows } from './helpers/db';
import { dropKbSections, indexed, kbArticle, kbSection, paragraph, runMark } from './helpers/kb-reader';

// Открытая справка, первая очередь исправлений (план KB1, части а, б, в и д; решение 0327; оценка 11.12.2026):
// - главная по макету 18.9: одно поле поиска, разделы, "Популярное", "Что нового", "Не нашли ответ?";
// - поиск: место ответа над списком с Тезом "Думает", ответ подписан "Тез · AI-ассистент", список при появлении ответа
//   почти не сдвигается (Layout Instability API, не больше 0,1); при "меньше движения" Тез неподвижен;
// - пустой поиск с крупным Тезом "крылья сложены";
// - "Создать обращение" ведёт посетителя на вход и после входа в форму с вопросом; после "Нет" в оценке статьи
//   предложение обращения; после "Да" один взмах Теза;
// - подвал с контактами на поиске и "не найдено".
// Каждая страница без нарушений доступности (axe) на телефоне 360 px и ноутбуке 1280 px.

/** Метка из букв: цифры маска журнала поиска заменила бы на ***. */
const letters = () => Array.from({ length: 7 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('');

test.beforeEach(({}, info) => {
  test.skip(info.project.name === 'narrow', 'открытая справка проверяется на телефоне и ноутбуке');
});

async function noAxeViolations(page: Page, where: string): Promise<void> {
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), where).toEqual([]);
}

async function enableAnswers(): Promise<void> {
  await dbRows(`insert into hdc_settings (code, value) values ('kb.answer_enabled', 'true'::jsonb) on conflict (code) do update set value = excluded.value`);
}

/** Подвал справки: постоянная часть с контактами видна, блок "Не нашли ответ?" подвала скрыт, когда он есть в теле. */
async function footerWithContacts(page: Page, ownAsk: boolean): Promise<void> {
  const footer = page.getByTestId('reader-footer');
  await expect(footer).toBeVisible();
  await expect(footer.getByRole('link', { name: '+998 71 203-03-05' })).toHaveAttribute('href', 'tel:+998712030305');
  await expect(footer.getByRole('link', { name: 'smartup24.com' })).toHaveAttribute('href', 'https://smartup24.com');
  await expect(footer.getByRole('link', { name: 'Что нового' })).toHaveAttribute('href', '/ru/releases');
  if (ownAsk) await expect(page.getByTestId('reader-ask')).toBeHidden();
  else await expect(page.getByTestId('reader-ask')).toBeVisible();
}

test('home by layout 18.9: one search field, sections, popular, what is new, ask block', async ({ page }) => {
  const mark = runMark();
  const section = await kbSection('help', { ru: `Заказы ${mark}` });
  const article = await kbArticle({ title: `Как создать заказ с телефона ${mark}`, section });
  // Популярное: просмотров за 30 полных дней у статьи теста больше, чем у любой другой статьи базы тестов. Вчера:
  // сегодняшние просмотры не считаются (решение 0327).
  // Такие же просмотры статей прошлых прогонов ещё в окне 30 дней: равные числа делили бы первое место, и после
  // полуночи статья теста выпадала из списка (сигнал треда VC1, 13.12.2026). Убираются до вставки своих.
  await dbRows(`delete from hdk_article_views where count = 2000000000 and article_id <> $1`, [article.articleId]);
  await dbRows(`insert into hdk_article_views (article_id, locale, zone, day, count) values ($1, 'ru', 'public', current_date - 1, 2000000000)`, [article.articleId]);
  // Что нового: два выпуска позже любых других в базе тестов.
  const versions = [`97.${randomInt(100, 1000)}.${randomInt(1000, 10000)}`, `97.${randomInt(100, 1000)}.${randomInt(1000, 10000)}`];
  const releases = await dbRows<{ release_id: string }>(
    `insert into hdk_releases (version, released_at, status, audience)
     select v, current_date + 3650 - o::int, 'published', 'public' from unnest($1::text[]) with ordinality as x(v, o) returning release_id`,
    [versions],
  );
  for (const [i, r] of releases.entries()) await dbRows(`insert into hdk_release_translations (release_id, locale, title, intro) values ($1, 'ru', $2, '')`, [r.release_id, `Выпуск ${versions[i]}`]);
  try {
    await withOwnAddress(page);
    await page.goto('/ru/kb');
    await expect(page.getByRole('heading', { level: 1, name: 'Чем помочь?' })).toBeVisible();
    // Поле поиска одно: в теле страницы; строка шапки на главной скрыта.
    await expect(page.getByRole('combobox', { name: 'Поиск по справке' })).toHaveCount(1);
    await expect(page.getByTestId('reader-hero').getByRole('combobox', { name: 'Поиск по справке' })).toBeVisible();
    await expect(page.getByRole('search')).toHaveCount(1);
    await expect(page.getByTestId('reader-sections').getByRole('link', { name: new RegExp(`Заказы ${mark}`) })).toBeVisible();
    const popular = page.getByTestId('reader-popular');
    await expect(popular.getByRole('heading', { level: 2, name: 'Популярное' })).toBeVisible();
    await expect(popular.getByRole('link', { name: new RegExp(article.title) })).toHaveAttribute('href', `/ru/kb/a/${article.ref}`);
    expect(await popular.getByRole('listitem').count()).toBeLessThanOrEqual(6);
    const news = page.getByTestId('reader-whats-new');
    await expect(news.getByRole('heading', { level: 2, name: 'Что нового' })).toBeVisible();
    // Свежий выпуск первым, ровно два, и ссылка на все релизы.
    await expect(news.getByRole('listitem')).toHaveCount(2);
    await expect(news.getByRole('listitem').first().getByRole('link')).toHaveAttribute('href', `/ru/releases/${versions[0]}`);
    await expect(news.getByRole('listitem').first()).toContainText(`Версия ${versions[0]} от`);
    await expect(news.getByRole('link', { name: 'Все релизы' })).toHaveAttribute('href', '/ru/releases');
    // "Не нашли ответ?" в теле, блок подвала скрыт; контакты подвала видны.
    await expect(page.getByTestId('reader-home-ask').getByRole('link', { name: 'Создать обращение' })).toHaveAttribute('href', `/ru/login?next=${encodeURIComponent('/ru/tickets/new')}`);
    await expect(page.getByTestId('reader-home-ask')).toContainText('Нужен вход в кабинет Smartup');
    await footerWithContacts(page, true);
    await expect(page.getByRole('link', { name: 'Создать обращение' })).toHaveCount(1);
    await noAxeViolations(page, 'главная');
  } finally {
    await dbRows(`delete from hdk_article_views where article_id = $1`, [article.articleId]);
    await dbRows(`delete from hdk_releases where release_id = any($1::uuid[])`, [releases.map((r) => r.release_id)]);
    await dropKbSections([section]);
  }
});

test('search: the answer takes the reserved place over the list, Tez thinks, the list does not jump', async ({ page }) => {
  test.setTimeout(120_000);
  const mark = letters();
  await enableAnswers();
  const section = await kbSection('help', { ru: `Смены ${mark}` });
  const article = await kbArticle({
    title: `Как закрыть кассовую смену ${mark}`,
    section,
    type: 'instruction',
    blocks: [paragraph(`Смена ${mark} закрывается в разделе Касса.`), paragraph(`Откройте Кассу ${mark} и нажмите Закрыть.`)],
  });
  const other = await kbArticle({ title: `Отчёт по кассовой смене ${mark}`, section, blocks: [paragraph(`Отчёт смены ${mark} строится после закрытия.`)] });
  await Promise.all([indexed(article), indexed(other)]);
  try {
    await withOwnAddress(page);
    // Все сдвиги вёрстки страницы с моментом и признаком ввода (Layout Instability API).
    await page.addInitScript(() => {
      const w = window as unknown as { __shifts: { t: number; v: number; input: boolean }[] };
      w.__shifts = [];
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as unknown as { startTime: number; value: number; hadRecentInput: boolean }[]) w.__shifts.push({ t: e.startTime, v: e.value, input: e.hadRecentInput });
      }).observe({ type: 'layout-shift', buffered: true });
    });
    // Выдача отвечает с задержкой: место ответа с Тезом "Думает" стоит с первой отрисовки.
    await page.route((url) => url.pathname === '/api/kb/search', async (route) => {
      await new Promise((done) => setTimeout(done, 1500));
      await route.continue();
    });
    await page.goto(`/ru/kb/search?${new URLSearchParams({ q: `закрыть кассовую смену ${mark}` })}`);
    const slot = page.getByTestId('kb-answer-slot');
    const thinking = slot.getByTestId('tez-thinking');
    await expect(thinking).toBeVisible();
    await expect(thinking.locator('[data-tez][data-pose="vzmah"]')).toBeVisible();
    await expect(thinking).toContainText('Тез готовит ответ');
    // Единственный цикл движения Теза, пока готовится ответ (UX-B-03).
    expect(await thinking.locator('[data-tez]').evaluate((el) => getComputedStyle(el).animationName)).toBe('tez-flap');
    await noAxeViolations(page, 'поиск, ожидание');

    const list = page.getByTestId('kb-search-articles');
    await expect(list).toBeVisible({ timeout: 30_000 });
    const t0 = await page.evaluate(() => performance.now());
    const top0 = await list.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);

    const answer = page.getByTestId('kb-answer');
    await expect(answer).toBeVisible({ timeout: 40_000 });
    await expect(answer.getByTestId('kb-answer-assistant')).toHaveText('Тез · AI-ассистент');
    await expect(answer.getByTestId('kb-answer-badge')).toHaveText('подготовлен по статьям');
    await expect(answer.locator('[data-testid="kb-answer-head"] [data-tez="icon"]')).toBeVisible();
    await expect(page.getByTestId('tez-thinking')).toHaveCount(0);
    await page.waitForTimeout(1000);
    const shifts = await page.evaluate((from) => (window as unknown as { __shifts: { t: number; v: number; input: boolean }[] }).__shifts.filter((s) => s.t >= from && !s.input), t0);
    const score = shifts.reduce((sum, s) => sum + s.v, 0);
    const top1 = await list.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    test.info().annotations.push({ type: 'layout-shift', description: `CLS ${score.toFixed(4)}, список ${Math.round(top1 - top0)} px` });
    expect(score).toBeLessThanOrEqual(0.1);
    expect(Math.abs(top1 - top0)).toBeLessThan(100);
    await noAxeViolations(page, 'поиск, ответ');

    // "Ответ помог?" - "Да": один взмах Теза 24, без цикла.
    await answer.getByRole('button', { name: 'Да' }).click();
    const rated = answer.getByTestId('kb-answer-rated');
    await expect(rated).toHaveText('Спасибо за оценку.');
    const wave = await rated.locator('[data-tez]').evaluate((el) => ({ name: getComputedStyle(el).animationName, count: getComputedStyle(el).animationIterationCount }));
    expect(wave).toEqual({ name: 'tez-flap', count: '1' });

    // Подвал поиска: контакты видны, "Не нашли ответ?" только в теле страницы.
    await footerWithContacts(page, true);
    await expect(page.getByRole('link', { name: 'Создать обращение' })).toHaveCount(1);
  } finally {
    await dropKbSections([section]);
  }
});

test('reduced motion: Tez does not move while thinking', async ({ page }) => {
  const mark = letters();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await withOwnAddress(page);
  // Выдачу поиска рисует сервер (LH1, решение 0470), из браузера идёт только ответ AI: "Думает" держится, пока он ждёт.
  // Без задержки /api/kb/answer состояние сменялось между двумя проверками ниже (RD1 А5, решение 0402).
  await page.route((url) => url.pathname === '/api/kb/search' || url.pathname === '/api/kb/answer', async (route) => {
    await new Promise((done) => setTimeout(done, 3000));
    await route.continue();
  });
  await page.goto(`/ru/kb/search?${new URLSearchParams({ q: `смена ${mark}` })}`);
  const thinking = page.getByTestId('tez-thinking');
  await expect(thinking).toBeVisible();
  expect(await thinking.locator('[data-tez]').evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
  expect(await thinking.locator('[data-dot]').evaluateAll((dots) => dots.map((d) => getComputedStyle(d).animationName))).toEqual(['none', 'none', 'none']);
});

test('empty search: Tez with folded wings, the request goes through sign-in back to the form with the question', async ({ page }) => {
  test.setTimeout(90_000);
  const nothing = `${letters()} ${letters()} ${letters()}`;
  await withOwnAddress(page);
  await page.goto(`/ru/kb/search?${new URLSearchParams({ q: nothing })}`);
  const empty = page.getByTestId('kb-search-empty');
  await expect(empty).toContainText('Ничего не нашлось');
  await expect(empty.locator('[data-tez="main"][data-pose="krylyaSlozheny"]')).toBeVisible();
  // Один крупный Тез на экране (UX-B-04).
  await expect(page.locator('[data-tez="main"]')).toHaveCount(1);
  await expect(page.getByTestId('kb-answer-slot')).toHaveCount(0);
  await footerWithContacts(page, true);
  await noAxeViolations(page, 'пустой поиск');

  const ask = page.getByTestId('kb-search-ask');
  await expect(ask).toContainText('Нужен вход в кабинет Smartup');
  const link = ask.getByRole('link', { name: 'Создать обращение' });
  const href = (await link.getAttribute('href'))!;
  expect(href).toBe(`/ru/login?next=${encodeURIComponent(`/ru/tickets/new?${new URLSearchParams({ q: nothing })}`)}`);
  await link.click();
  await expect(page).toHaveURL(/\/ru\/login\?next=/);
  await signInAs(page, 'alisher', { startAt: href });
  await expect(page).toHaveURL(/\/ru\/tickets\/new\?q=/);
  await expect(page.getByLabel('Что случилось?')).toHaveValue(nothing);
});

test('article: "No" offers a request through sign-in, "Yes" waves Tez once; no Markdown and cabinet export links', async ({ browser }) => {
  const mark = runMark();
  const section = await kbSection('help', { ru: `Склад ${mark}` });
  const article = await kbArticle({ title: `Остаток не сходится ${mark}`, section });
  const other = await kbArticle({ title: `Перемещение товара ${mark}`, section });
  try {
    for (const [target, helpful] of [[article, false], [other, true]] as const) {
      const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
      const page = await context.newPage();
      await withOwnAddress(page);
      await page.goto(`/ru/kb/a/${target.ref}`);
      await expect(page.getByRole('heading', { level: 1, name: target.title })).toBeVisible();
      // Версия для печати есть, "Markdown" и "Скачать через кабинет" нет; Markdown в <link rel="alternate">.
      await expect(page.getByRole('link', { name: 'Версия для печати' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Markdown' })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Скачать через кабинет' })).toHaveCount(0);
      await expect(page.locator('head link[rel="alternate"][type="text/markdown"]')).toHaveAttribute('href', `/ru/kb/a/${target.ref}.md`);
      await footerWithContacts(page, false);
      await noAxeViolations(page, `статья ${target.ref}`);
      const feedback = page.getByTestId('article-feedback');
      if (helpful) {
        await feedback.getByRole('button', { name: 'Да' }).click();
        const done = page.getByTestId('article-feedback-done');
        await expect(done).toHaveText('Спасибо за оценку.');
        expect(await done.locator('[data-tez]').evaluate((el) => [getComputedStyle(el).animationName, getComputedStyle(el).animationIterationCount])).toEqual(['tez-flap', '1']);
      } else {
        await feedback.getByRole('button', { name: 'Нет' }).click();
        await feedback.getByRole('radio', { name: 'Устарела' }).check();
        await feedback.getByRole('button', { name: 'Отправить' }).click();
        const ask = page.getByTestId('article-feedback-ask');
        await expect(ask).toContainText('Не помогло?');
        await expect(ask).toContainText('Нужен вход в кабинет Smartup');
        await expect(ask.getByRole('link', { name: 'Создать обращение' })).toHaveAttribute('href', `/ru/login?next=${encodeURIComponent('/ru/tickets/new')}`);
        await expect(page.getByTestId('article-feedback-done').locator('[data-tez]')).toHaveCount(0);
        await noAxeViolations(page, 'статья после "Нет"');
      }
      await context.close();
    }
    // Раздел: без "Скачать через кабинет".
    // Свой контекст: проверка axe не работает на странице без контекста (browser.newPage).
    const sectionContext = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const page = await sectionContext.newPage();
    await page.goto(`/ru/kb/s/${section.ref}`);
    await expect(page.getByRole('heading', { level: 1, name: `Склад ${mark}` })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Скачать через кабинет' })).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 2, name: 'Статьи' })).toBeVisible();
    await footerWithContacts(page, false);
    await noAxeViolations(page, 'раздел');
    await sectionContext.close();
  } finally {
    await dropKbSections([section]);
  }
});

test('not found: footer with contacts, the request link goes through sign-in', async ({ page }) => {
  expect((await page.goto(`/ru/kb/a/999999999-${runMark()}`))!.status()).toBe(404);
  const notFound = page.getByTestId('reader-not-found');
  await expect(notFound.getByRole('heading', { level: 1, name: 'Страница не найдена' })).toBeVisible();
  await expect(notFound.getByRole('link', { name: 'Создать обращение' })).toHaveAttribute('href', `/ru/login?next=${encodeURIComponent('/ru/tickets/new')}`);
  await expect(notFound).toContainText('Нужен вход в кабинет Smartup');
  await footerWithContacts(page, true);
  await expect(page.getByRole('link', { name: 'Создать обращение' })).toHaveCount(1);
  await noAxeViolations(page, 'не найдено');
});
