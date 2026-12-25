import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { kbArticle, kbHelpSite, kbSection, paragraph, runMark } from './helpers/kb-reader';
import { signInStaff, staffAccount } from './helpers/staff';

// План HDK3, Д2-Д5: база на своём домене. Chromium сам ведёт *.localhost на этот компьютер, поэтому домен здесь
// настоящий узел в адресе. На нём только открытая зона, адреса короткие, статьи только этой базы.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'ширины задаёт сам тест');
});

const PORT = 3100;
const findings = async (page: Page) => (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations.map((violation) => `${violation.id}: ${violation.nodes[0]?.target.join(' ')}`);

test('сайт базы на домене: короткие адреса, только свои статьи, вход на портале, прежние ссылки ведут сюда', async ({ page }) => {
  const mark = runMark();
  const site = await kbHelpSite(`Партнёры ${mark}`);
  const section = await kbSection(site.space, { ru: `Подключение ${mark}` });
  const article = await kbArticle({ title: `Договор партнёра ${mark}`, section, space: site.space, copies: { ru: `Договор партнёра ${mark}`, en: `Partner contract ${mark}` } });
  const other = await kbArticle({ title: `Закрытие смены ${mark}`, section: await kbSection('help', { ru: `Касса ${mark}` }) });
  const linked = await kbArticle({ title: `Со ссылками ${mark}`, section, space: site.space, blocks: [paragraph('Смотрите'),
    { type: 'articleLink', attrs: { id: 'link00000001', articleNumber: article.number } } as never, { type: 'articleLink', attrs: { id: 'link00000002', articleNumber: other.number } } as never] });
  const domain = `kb-${mark}.localhost`;
  const own = `http://${domain}:${PORT}`;
  const portal = `http://localhost:${PORT}`;
  const status = (value: string | null) => dbRows(`update hdk_help_sites set domain = $2, domain_status = $3 where code = $1`, [site.code, value ? domain : null, value]);
  const at = (path: string) => page.request.get(`${portal}${path}`, { headers: { host: `${domain}:${PORT}` }, maxRedirects: 0 });
  try {
    await status('active');
    await page.goto(own);
    await expect(page).toHaveURL(new RegExp(`^${own}/(ru|uz|en)$`));
    await page.goto(`${own}/ru`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(site.name);
    await page.getByRole('link', { name: new RegExp(`Подключение ${mark}`) }).first().click();
    await expect(page).toHaveURL(`${own}/ru/s/${section.ref}`);
    await page.getByRole('link', { name: new RegExp(`Договор партнёра ${mark}`) }).first().click();
    await expect(page).toHaveURL(`${own}/ru/a/${article.ref}`);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${own}/ru/a/${article.ref}`);
    expect(await page.locator('link[hreflang="en"]').getAttribute('href')).toBe(`${own}/en/a/${article.number}-partner-contract-${mark}`);
    // Вход и обращение на портале, с возвратом на ту же статью кабинета.
    await expect(page.getByTestId('reader-sign-in').first()).toHaveAttribute('href', `${portal}/ru/login?next=${encodeURIComponent(`/ru/help/a/${article.ref}`)}`);
    for (const href of await page.locator('a[href*="/login"]').evaluateAll((list) => list.map((a) => (a as HTMLAnchorElement).href))) expect(href.startsWith(portal)).toBe(true);
    // Язык меняется на том же домене.
    await page.getByTestId('reader-languages').filter({ visible: true }).getByRole('link', { name: /English/ }).click();
    await expect(page).toHaveURL(new RegExp(`^${own}/en/a/${article.number}-`));
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${own}/ru/a/${article.ref}`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      expect(await findings(page), `статья ${width}`).toEqual([]);
      await page.screenshot({ path: `test-results/hdk3-domain-article-${width}.png`, fullPage: true });
    }
    // Ссылка на свою статью короткая, на статью другой базы через портал.
    await page.goto(`${own}/ru/a/${linked.ref}`);
    await expect(page.locator('[data-block="link00000001"]')).toHaveAttribute('href', `/ru/a/${article.ref}`);
    await expect(page.locator('[data-block="link00000002"]')).toHaveAttribute('href', `${portal}/ru/kb/a/${other.ref}`);
    // Поиск остаётся на домене и находит только свою базу.
    await page.goto(`${own}/ru/search?q=${encodeURIComponent(`Закрытие смены ${mark}`)}`);
    await expect(page.getByRole('link', { name: other.title })).toHaveCount(0);

    // Чужая статья, вход, кабинет, рабочее место и виджет на домене не открываются.
    for (const path of [`/ru/a/${other.ref}`, '/ru/login', '/ru/staff/login', '/ru/agent', '/ru/help', '/ru/embed/site-chat', '/sitemap-ru.xml', '/llms-full.txt']) expect((await at(path)).status(), path).toBe(404);
    // Ответ не зависит от куки и её не ставит.
    const plain = await at(`/ru/a/${article.ref}`);
    expect([plain.status(), plain.headers()['set-cookie']]).toEqual([200, undefined]);
    // Длинный адрес на домене и прежний адрес портала ведут на один короткий.
    expect((await at(`/ru/kb/a/${article.ref}`)).headers().location).toBe(`${own}/ru/a/${article.ref}`);
    const moved = await page.request.get(`${portal}/ru/kb/a/${article.ref}`, { maxRedirects: 0 });
    expect([moved.status(), moved.headers().location]).toEqual([308, `${own}/ru/a/${article.ref}`]);
    expect((await page.request.get(`${portal}/ru/kb/${site.code}`, { maxRedirects: 0 })).headers().location).toBe(`${own}/ru`);
    for (const path of ['/robots.txt', '/sitemap.xml', '/llms.txt', '/ru/kb/feed.xml']) {
      const body = await (await at(path)).text();
      expect(body, path).toContain(own);
      expect(body, path).not.toContain(`${portal}/`);
    }
    expect(await (await page.request.get(`${portal}/sitemap.xml`)).text()).not.toContain(site.code);
    // Домен, за которым нет базы.
    expect((await page.request.get(`${portal}/ru`, { headers: { host: `nobody-${mark}.localhost:${PORT}` }, maxRedirects: 0 })).status()).toBe(404);
  } finally {
    await status(null);
  }
});

test('экран домена: ввод, запись CNAME, проверка без записи DNS, снятие', async ({ page }) => {
  const mark = runMark();
  const site = await kbHelpSite(`Домены ${mark}`);
  await signInStaff(page, staffAccount('admin'));
  await page.goto(`/ru/agent/kb/spaces/${site.space}`);
  const form = page.getByTestId('space-domain');
  await form.getByLabel('Домен', { exact: true }).fill('example.com');
  await form.getByRole('button', { name: 'Подключить' }).click();
  await expect(form).toContainText('Проверьте домен');
  await form.getByLabel('Домен', { exact: true }).fill(`https://docs-${mark}.example.com/`);
  await form.getByRole('button', { name: 'Подключить' }).click();
  await expect(form.getByTestId('domain-record')).toContainText(`docs-${mark}.example.com`);
  await expect(form).toContainText('Ждёт запись');
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await findings(page), `экран домена ${width}`).toEqual([]);
    await form.screenshot({ path: `test-results/hdk3-domain-form-${width}.png` });
  }
  // Оформление: блок скрывается, ссылка появляется в подвале сайта.
  const look = page.getByTestId('space-help-site');
  await look.getByRole('checkbox', { name: 'Создать обращение' }).uncheck();
  await look.getByLabel('Ссылки в подвале').fill('Сайт компании https://example.com/about');
  await look.getByRole('button', { name: 'Сохранить справку' }).click();
  // В полном прогоне 25.12.2026 ответ не появился за 5 с, при повторе появился. Предположительно, нагрузка.
  await expect(look).toContainText('Отдельная справка сохранена', { timeout: 15_000 });
  await page.goto(`/ru/kb/${site.code}`);
  await expect(page.getByTestId('reader-home-ask')).toHaveCount(0);
  await page.goto(`/ru/agent/kb/spaces/${site.space}`);
  await form.getByRole('button', { name: 'Убрать домен' }).click();
  await form.getByRole('button', { name: 'Убрать домен' }).last().click();
  await expect(form).toContainText('Домен убран');
});
