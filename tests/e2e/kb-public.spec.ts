import { type APIResponse, expect, type Page, request, test } from '@playwright/test';
import { CLIENT_STATE, signInAs } from './helpers/client';
import { dbRows } from './helpers/db';
import { kbArticle, kbSection, runMark } from './helpers/kb-reader';
import { storageStateOf } from './helpers/staff';

// Открытая справка /{язык}/kb (веха K3, задача Б1; ТЗ 18.9, 18.10; KB-42, KB-64, K-I16; решения 4, 6, 12, 14 плана K3 и
// 0231). Посетитель читает без входа, закрытая статья неотличима от несуществующей, прежний адрес отвечает 308, ответ
// одинаков для всех и кук не ставит, имя вошедшего подставляет браузер после /api/me.

test.beforeEach(({}, info) => {
  test.skip(info.project.name === 'narrow', 'открытая справка проверяется на телефоне и ноутбуке');
});

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3100';

/** Заголовки set-cookie ответа (их может быть несколько). */
const setCookies = (response: APIResponse) =>
  response
    .headersArray()
    .filter((h) => h.name.toLowerCase() === 'set-cookie')
    .map((h) => h.value);

/** Тело страницы без одноразового кода CSP: он у каждого ответа свой и стоит и в атрибутах, и в данных маршрутизатора. */
function withoutNonce(html: string): string {
  const nonce = /nonce="([^"]+)"/.exec(html)?.[1];
  return nonce ? html.replaceAll(nonce, '') : html;
}

/** Ответы портала, которые получила страница, с их кукам. */
function watchCookies(page: Page): string[] {
  const seen: string[] = [];
  page.on('response', async (response) => {
    if (!response.url().startsWith(BASE)) return;
    for (const header of await response.headersArray()) if (header.name.toLowerCase() === 'set-cookie') seen.push(`${response.url()}: ${header.value}`);
  });
  return seen;
}

test('visitor opens home, section and article without sign-in', async ({ page }) => {
  const mark = runMark();
  const section = await kbSection('help', { ru: `Склад ${mark}` });
  const article = await kbArticle({ title: `Остаток не сходится ${mark}`, section });
  const other = await kbArticle({ title: `Перемещение между складами ${mark}`, section });
  const cookies = watchCookies(page);

  expect((await page.goto('/ru/kb'))!.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: 'Чем помочь?' })).toBeVisible();
  // Шапка без входа: "Войти в кабинет". Строка поиска (K4, поток Д) на главной только под заголовком, в шапке скрыта
  // (макет 18.9; план KB1, решение 7).
  await expect(page.getByTestId('reader-sign-in').first()).toBeAttached();
  await expect(page.getByTestId('reader-hero').locator('[data-slot="kb-search"]')).toBeVisible();
  await expect(page.getByRole('banner').locator('[data-slot="kb-search"]')).toBeHidden();
  const card = page.getByTestId('reader-sections').getByRole('link', { name: new RegExp(`Склад ${mark}`) });
  await expect(card).toContainText('2 статьи');
  await card.click();

  await expect(page).toHaveURL(`/ru/kb/s/${section.ref}`);
  await expect(page.getByRole('heading', { level: 1, name: `Склад ${mark}` })).toBeVisible();
  await expect(page.getByTestId('reader-articles').getByRole('link')).toHaveCount(2);
  await page.getByTestId('reader-articles').getByRole('link', { name: new RegExp(article.title) }).click();

  await expect(page).toHaveURL(`/ru/kb/a/${article.ref}`);
  await expect(page.getByRole('heading', { level: 1, name: article.title })).toBeVisible();
  await expect(page.getByTestId('reader-summary')).toContainText(`Коротко: ${article.title}`);
  await expect(page.getByTestId('reader-article')).toContainText(`Текст статьи ${article.title}`);
  await expect(page.getByTestId('reader-breadcrumbs').getByRole('link', { name: `Склад ${mark}` })).toHaveAttribute('href', `/ru/kb/s/${section.ref}`);
  await expect(page.getByTestId('reader-related-list').getByRole('link', { name: new RegExp(other.title) })).toHaveAttribute('href', `/ru/kb/a/${other.ref}`);
  expect(cookies).toEqual([]);
  expect((await page.context().cookies()).map((c) => c.name)).toEqual([]);
});

test('K-I16: client article by the public address is not found and offers sign-in', async ({ page }) => {
  const mark = runMark();
  const section = await kbSection('help', { ru: `Банк ${mark}` });
  const closed = await kbArticle({ title: `Сверка банка ${mark}`, section, audience: 'clients' });

  for (const path of [`/ru/kb/a/${closed.ref}`, `/ru/kb/a/${closed.number}`, `/ru/kb/a/${closed.number}-drugoy`, `/ru/kb/s/${section.ref}`, '/ru/kb/a/999999999']) {
    const response = await page.request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(404);
    // "В кеш ничего не попадает" со стороны портала: ответ не разрешён к общему хранению и не ставит куки. Граница
    // кеширует только ответ 200 по правилу Cloudflare (docs/ops/cloudflare-kb-cache.md): это проверяет проба
    // cdn-probe после запуска на домене (приёмка KA, решение 0260).
    expect(response.headers()['cache-control'] ?? '', path).not.toMatch(/public|s-maxage/);
    expect(setCookies(response), path).toEqual([]);
    const body = await response.text();
    expect(body, path).not.toContain(closed.title);
    expect(body, path).not.toContain(`Банк ${mark}`);
    // Адрес запроса страница повторяет сама; по номеру slug закрытой статьи не выдаётся.
    if (!path.includes(closed.slug)) expect(body, path).not.toContain(closed.slug);
  }

  expect((await page.goto(`/ru/kb/a/${closed.ref}`))!.status()).toBe(404);
  const notFound = page.getByTestId('reader-not-found');
  await expect(notFound.getByRole('heading', { level: 1, name: 'Страница не найдена' })).toBeVisible();
  // Посетитель создаёт обращение через вход с возвратом в форму, под кнопкой строка о входе (план KB1, решение 6).
  await expect(notFound.getByRole('link', { name: 'Создать обращение' })).toHaveAttribute('href', `/ru/login?next=${encodeURIComponent('/ru/tickets/new')}`);
  await expect(notFound.getByText('Нужен вход в кабинет Smartup')).toBeVisible();
  // Блок "Создать обращение" на странице один: подвал оболочки скрыт (находка U-M12).
  await expect(page.getByRole('link', { name: 'Создать обращение' })).toHaveCount(1);
  const signIn = notFound.getByRole('link', { name: 'Войти в кабинет' });
  await expect(signIn).toHaveAttribute('href', `/ru/login?next=${encodeURIComponent(`/ru/help/a/${closed.ref}`)}`);

  // Клиент входит по этой ссылке и читает статью в кабинете.
  await signInAs(page, 'alisher', { startAt: (await signIn.getAttribute('href'))! });
  await expect(page).toHaveURL(`/ru/help/a/${closed.ref}`);
  await expect(page.getByRole('heading', { level: 1, name: closed.title })).toBeVisible();
});

test('wrong slug answers 308 to the current address', async ({ page }) => {
  const mark = runMark();
  const section = await kbSection('help', { ru: `Касса ${mark}` });
  const article = await kbArticle({ title: `Чек не печатается ${mark}`, section });
  const old = `/kb/kassa-staraya-${mark}`;
  await dbRows(`insert into hdk_redirects (from_path, to_path) values ($1, $2)`, [old, `/kb/s/${section.number}`]);

  const moves: [string, string][] = [
    [`/ru/kb/a/${article.number}-staryy-adres`, `/ru/kb/a/${article.ref}`],
    [`/ru/kb/a/${article.number}`, `/ru/kb/a/${article.ref}`],
    [`/ru/kb/s/${section.number}`, `/ru/kb/s/${section.ref}`],
    [`/ru/kb/s/${section.number}-drugoe`, `/ru/kb/s/${section.ref}`],
    // Прежний адрес из таблицы перенаправлений (решение 0230, пункты 7 и 8).
    [`/ru${old}`, `/ru/kb/s/${section.ref}`],
    // Markdown статьи (веха K8, решение 0256): адрес без slug ведёт на действующий адрес копии .md, как HTML.
    [`/ru/kb/a/${article.number}.md`, `/ru/kb/a/${article.ref}.md`],
  ];
  for (const [from, to] of moves) {
    const response = await page.request.get(from, { maxRedirects: 0 });
    expect(response.status(), from).toBe(308);
    expect(new URL(response.headers().location!, BASE).pathname, from).toBe(to);
    expect(setCookies(response), from).toEqual([]);
  }
  for (const path of [`/ru/kb/net-takoy-${mark}`, `/ru/kb/a/0-${mark}`, `/ru/kb/a/${article.number}-${mark}%2Fx`, `/ru/kb/a/0.md`]) {
    const response = await page.request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(404);
  }
  await page.goto(`/ru/kb/a/${article.number}-staryy-adres`);
  await expect(page).toHaveURL(`/ru/kb/a/${article.ref}`);
});

test('public response sets no cookie and does not change with a staff session', async ({ page }) => {
  const mark = runMark();
  const section = await kbSection('help', { ru: `Отчёты ${mark}` });
  const article = await kbArticle({ title: `Отчёт по остаткам ${mark}`, section });
  const guest = await request.newContext({ baseURL: BASE });
  const staff = await request.newContext({ baseURL: BASE, storageState: storageStateOf('admin') });
  const client = await request.newContext({ baseURL: BASE, storageState: CLIENT_STATE });
  try {
    // Сессии настоящие: та же кука открывает рабочее место и кабинет.
    expect((await staff.get('/ru/agent', { maxRedirects: 0 })).status()).toBe(200);
    for (const path of ['/ru/kb', `/ru/kb/s/${section.ref}`, `/ru/kb/a/${article.ref}`]) {
      // Главную меняют параллельные тесты (новые разделы): сравнение повторяется, пока ответы посетителя до и после
      // ответов с сессиями совпадают, то есть пока данные между запросами не менялись.
      for (let attempt = 1; ; attempt++) {
        const read = async (context: typeof guest) => {
          const response = await context.get(path, { maxRedirects: 0 });
          expect(response.status(), path).toBe(200);
          expect(setCookies(response), path).toEqual([]);
          return withoutNonce(await response.text());
        };
        const before = await read(guest);
        const withSession = [await read(staff), await read(client)];
        const after = await read(guest);
        // Под нагрузкой полного прогона поток ответа иногда кладёт в <head> лишний тег скрипта границы ошибок: это порядок
        // отдачи, а не другая страница. Повтор и тогда, когда разошёлся ответ с сессией; постоянное различие падает на
        // пятой попытке.
        if ((before !== after || withSession.some((body) => body !== before)) && attempt < 5) continue;
        expect(after, path).toBe(before);
        for (const body of withSession) expect(body, path).toBe(before);
        break;
      }
    }
  } finally {
    await Promise.all([guest.dispose(), staff.dispose(), client.dispose()]);
  }
  await page.goto(`/ru/kb/a/${article.ref}`);
  await expect(page.getByRole('heading', { level: 1, name: article.title })).toBeVisible();
});

test('fallback language shows the note, canonical and noindex', async ({ page }) => {
  const mark = runMark();
  const section = await kbSection('help', { ru: `Цены ${mark}`, uz: `Narxlar ${mark}` });
  const article = await kbArticle({ title: `Цена не меняется ${mark}`, section });
  const both = await kbArticle({ title: `Скидка не считается ${mark}`, section, copies: { ru: `Скидка не считается ${mark}`, uz: `Chegirma hisoblanmaydi ${mark}` } });

  // Статья без узбекской копии открывается по узбекскому адресу русской копией с пометкой.
  const moved = await page.request.get(`/uz/kb/a/${article.number}`, { maxRedirects: 0 });
  expect(moved.status()).toBe(308);
  const path = new URL(moved.headers().location!, BASE).pathname;
  expect(path).toBe(`/uz/kb/a/${article.ref}`);
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: article.title })).toBeVisible();
  await expect(page.getByTestId('reader-fallback-note')).toBeVisible();
  await expect(page.getByTestId('reader-article')).toHaveAttribute('data-fallback', 'true');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${BASE}/ru/kb/a/${article.ref}`);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);

  // Статья с узбекской копией: своя страница, canonical на себя, индексируется.
  const uz = await page.request.get(`/uz/kb/a/${both.number}`, { maxRedirects: 0 });
  const uzPath = new URL(uz.headers().location!, BASE).pathname;
  await page.goto(uzPath);
  await expect(page.getByRole('heading', { level: 1, name: `Chegirma hisoblanmaydi ${mark}` })).toBeVisible();
  await expect(page.getByTestId('reader-fallback-note')).toHaveCount(0);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${BASE}${uzPath}`);
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);

  // Переключатель языка: ссылка на тот же номер на другом языке, страница сама находит действующий адрес.
  // На телефоне языки в меню шапки (план IMP2, решение 13): сначала раскрыть меню.
  const languageMenu = page.getByTestId('reader-language-menu');
  if (await languageMenu.isVisible()) await languageMenu.locator('summary').click();
  await page.getByTestId('reader-languages').filter({ visible: true }).locator('a[hreflang="ru"]').click();
  await expect(page).toHaveURL(`/ru/kb/a/${both.ref}`);
});

// KB-63 (веха K5, поток А, задача 2; решение 3 плана K5): машинный перевод в открытой зоне виден с пометкой, ссылкой на
// оригинал и noindex; публикующий подтверждает его на экране "перевод рядом", и страница индексируется без пометки.
test('machine translation is marked and not indexed until a publisher confirms it', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'подтверждение одно на прогон: страница статьи меняется');
  const mark = runMark();
  const section = await kbSection('help', { ru: `Склад ${mark}`, uz: `Ombor ${mark}` });
  const article = await kbArticle({ title: `Остаток не списывается ${mark}`, section, type: 'faq', copies: { ru: `Остаток не списывается ${mark}`, uz: `Qoldiq hisobdan chiqarilmaydi ${mark}` }, machine: ['uz'] });
  const moved = await page.request.get(`/uz/kb/a/${article.number}`, { maxRedirects: 0 });
  const path = new URL(moved.headers().location!, BASE).pathname;
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: `Qoldiq hisobdan chiqarilmaydi ${mark}` })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  // Пометка "машинный перевод" и ссылка на оригинал в шапке статьи.
  await expect(page.getByTestId('reader-article')).toContainText('Maşina tarjimasi.');
  await expect(page.getByRole('link', { name: 'Asl nusxa: rus tili' })).toHaveAttribute('href', `/ru/kb/a/${article.number}`);

  // Публикующий Справки (Customer Care) подтверждает опубликованный машинный перевод рядом с оригиналом.
  const care = await browser.newContext({ storageState: storageStateOf('care') });
  const staff = await care.newPage();
  await staff.goto(`/ru/agent/solutions/${article.number}?locale=uz`);
  const side = staff.getByTestId('solution-original');
  await expect(side).toContainText('Оригинал (RU, версия 1)');
  await side.getByRole('button', { name: 'Подтвердить и опубликовать' }).click();
  await expect(staff.getByText('Перевод подтверждён и опубликован.')).toBeVisible({ timeout: 15_000 });
  await expect(staff.getByTestId('solution-languages').locator('[data-locale="uz"]')).toContainText('Проверен');
  await care.close();

  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: `Qoldiq hisobdan chiqarilmaydi ${mark}` })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  await expect(page.getByTestId('reader-article')).not.toContainText('Maşina tarjimasi.');
});

test.describe('signed-in reader', () => {
  test.use({ storageState: CLIENT_STATE });

  test('header shows the name only after /api/me', async ({ page }) => {
    const me = await page.request.get('/api/me');
    expect(me.headers()['cache-control']).toBe('private, no-store');
    const data = (await me.json()) as { signedIn: boolean; name: string; kind: string };
    expect(data).toMatchObject({ signedIn: true, kind: 'client' });

    // Разметка сервера одинакова для всех: имени в ней нет, только "Войти в кабинет".
    const html = await (await page.request.get('/ru/kb')).text();
    expect(html).not.toContain(data.name);
    expect(html).toContain('data-testid="reader-sign-in"');

    let answered = false;
    await page.route('**/api/me', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      answered = true;
      await route.continue();
    });
    await page.goto('/ru/kb');
    await expect(page.getByTestId('reader-account-name')).toHaveText(data.name);
    expect(answered).toBe(true);
    await expect(page.getByTestId('reader-account')).toHaveAttribute('href', '/ru/help');
    await expect(page.getByTestId('reader-sign-in')).toHaveCount(0);
  });

  test('without a session /api/me answers signed out', async ({ browser }) => {
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const response = await context.request.get(`${BASE}/api/me`);
    expect(response.headers()['cache-control']).toBe('private, no-store');
    expect(await response.json()).toEqual({ signedIn: false });
    await context.close();
  });
});

/** Слово из восьми русских букв, своё на каждый прогон: слоги согласная и гласная. */
function uniqueWord(): string {
  const consonants = 'бвгдзклмнпрстфх';
  const vowels = 'аеиоу';
  const pick = (letters: string) => letters[Math.floor(Math.random() * letters.length)]!;
  return Array.from({ length: 4 }, () => pick(consonants) + pick(vowels)).join('');
}

test('article shows similar articles found by its title, from other sections too (layout 18.9)', async ({ page }) => {
  // Проход исправлений K3 и K4, находка U-M8: блок "Похожие статьи" ищет по заголовку статьи от имени читателя.
  test.setTimeout(90_000);
  // База браузерных тестов копит статьи прошлых прогонов. Общие слова заголовков у статей теста свои на каждый прогон
  // (не только хвост): иначе одноимённые статьи прошлых прогонов совпадают с запросом не хуже и занимают предел блока.
  const mark = runMark().replace(/\d/g, '');
  const [first, second] = [uniqueWord(), uniqueWord()];
  const a = await kbArticle({ title: `Резерв ${first} ${second} под заказ`, section: await kbSection('help', { ru: `Склад ${mark}` }) });
  const b = await kbArticle({ title: `Снять резерв ${first} ${second}`, section: await kbSection('help', { ru: `Продажи ${mark}` }) });
  for (const article of [a, b]) {
    await dbRows(`insert into pgboss.job (name, data, policy, singleton_key) values ('kb.index', $1::jsonb, 'stately', $2) on conflict do nothing`, [JSON.stringify({ articleId: article.articleId }), article.articleId]);
    await expect.poll(async () => (await dbRows<{ n: number }>(`select count(*)::int as n from hdk_search_documents where ref_id = $1`, [article.articleId]))[0]!.n, { timeout: 30_000 }).toBeGreaterThan(0);
  }
  await page.goto(`/ru/kb/a/${a.ref}`);
  const similar = page.getByTestId('reader-similar');
  await expect(similar.getByRole('heading', { level: 2, name: 'Похожие статьи' })).toBeVisible();
  await expect(similar.getByRole('link', { name: new RegExp(b.title) })).toHaveAttribute('href', `/ru/kb/a/${b.ref}`);
  await expect(similar.getByRole('link', { name: new RegExp(a.title) })).toHaveCount(0);
});
