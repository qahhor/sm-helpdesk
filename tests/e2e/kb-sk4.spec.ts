import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signInAsCustom, uniqueSub, withOwnAddress } from './helpers/client';
import { dbRows } from './helpers/db';
import { indexed, kbArticle, kbSection, paragraph } from './helpers/kb-reader';
import { signInStaff, staffAccount, storageStateOf } from './helpers/staff';

// Сценарий SK4 "Читатель ищет ответ" (веха K4, поток Д, задача 13; ТЗ 18.6, строки 4281-4287; KB-07, KB-14, KB-26,
// KB-47, KB-65; решения 0234-0236 и 0238):
// 1. посетитель вводит вопрос в строку поиска открытой справки;
// 2. над списком статей показан ответ AI с источником (заглушка модели выбирает первый блок первой части);
// 3. посетитель оценивает ответ и открывает статью (отметка в журнале поиска);
// 4. на запрос без ответа он нажимает "Создать обращение", входит, форма уже содержит вопрос;
// 5. запрос без результата попадает в пробелы в знаниях (ночная задача kb.gaps, здесь её ставит тест).
// Статьи кладутся строками базы (tests/e2e/helpers/kb-reader.ts), индекс строит фоновый процесс задачей kb.index.
// Ответ AI включён настройкой kb.answer_enabled: её же меняет экран настроек (последний тест файла, без выключения).

/** Метка прогона только из букв: число из пяти цифр маска журнала поиска заменила бы на ***. */
const letters = () => Array.from({ length: 7 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('');

async function enableAnswers(): Promise<void> {
  await dbRows(`insert into hdc_settings (code, value) values ('kb.answer_enabled', 'true'::jsonb) on conflict (code) do update set value = excluded.value`);
}

const hero = (page: Page) => page.getByTestId('reader-hero');

test.beforeEach(({}, info) => {
  test.skip(info.project.name === 'narrow', 'открытая справка проверяется на телефоне и ноутбуке');
});

test('SK4: question, answer with a source above the list, rating, opening the article, request with the question, a gap', async ({ page }) => {
  test.setTimeout(120_000);
  const mark = letters();
  await enableAnswers();
  const section = await kbSection('help', { ru: `Маршруты ${mark}` });
  const article = await kbArticle({
    title: `Как добавить агента в маршрут ${mark}`,
    section,
    type: 'instruction',
    blocks: [paragraph(`Агент добавляется в карточке маршрута ${mark}.`), paragraph(`Откройте Маршруты ${mark} и выберите маршрут.`)],
  });
  const other = await kbArticle({ title: `Права агента на маршруты ${mark}`, section, blocks: [paragraph(`Права агента ${mark} задаёт администратор.`)] });
  // Статья для клиентов с теми же словами: посетитель не видит её ни в ответе, ни в списке.
  const closed = await kbArticle({ title: `Агент в маршруте для клиентов ${mark}`, section: await kbSection('clients', { ru: `Клиентам ${mark}` }), space: 'clients' });
  await Promise.all([indexed(article), indexed(other), indexed(closed)]);
  await withOwnAddress(page);

  // 1. Вопрос в строке поиска главной; подсказки из заголовков при вводе.
  await page.goto('/ru/kb');
  const box = hero(page).getByRole('combobox', { name: 'Поиск по справке' });
  // Подсказки ищут набранный текст в заголовках статей, видимых посетителю (KB-65).
  await box.fill(`агента в маршрут ${mark}`);
  await expect(hero(page).getByRole('option', { name: article.title })).toBeVisible();
  // Поиск по словам также находит вторую открытую статью. Закрытая не попадает в подсказки.
  await expect(hero(page).getByRole('option')).toHaveText([article.title, other.title]);
  await expect(hero(page).getByRole('option', { name: closed.title })).toHaveCount(0);
  await box.fill(`добавить агента в маршрут ${mark}`);
  await hero(page).getByRole('button', { name: 'Найти' }).click();
  await expect(page).toHaveURL(new RegExp(`/ru/kb/search\\?q=`));
  await expect(page.getByRole('heading', { level: 1, name: 'Поиск по справке' })).toBeVisible();

  // 2. Ответ с источником над списком статей: текст блока статьи дословно, вступление из шаблона, пометка AI.
  const answer = page.getByTestId('kb-answer');
  await expect(answer).toBeVisible({ timeout: 30_000 });
  // Подпись ответа: значок Теза и "Тез · AI-ассистент" рядом с "подготовлен по статьям" (UX-B-02; план KB1, решение 2).
  await expect(answer.getByTestId('kb-answer-assistant')).toHaveText('Тез · AI-ассистент');
  await expect(answer).toContainText('подготовлен по статьям');
  await expect(answer).toContainText('Вот ответ из статьи справки.');
  await expect(answer).toContainText(`Агент добавляется в карточке маршрута ${mark}.`);
  await expect(answer.getByTestId('kb-answer-sources').getByRole('link', { name: article.title })).toBeVisible();
  // "Коротко" главного источника из опубликованной копии (KB-61, веха CA; решение 0313).
  await expect(answer.getByTestId('kb-answer-summary')).toHaveText(`Коротко: Коротко: ${article.title}`);
  const list = page.getByTestId('kb-search-articles');
  await expect(list.getByRole('link', { name: new RegExp(article.title) })).toBeVisible();
  await expect(list).not.toContainText('для клиентов');
  await expect(answer).not.toContainText('для клиентов');
  expect((await answer.boundingBox())!.y).toBeLessThan((await list.boundingBox())!.y);
  // Страница без ошибок доступности.
  expect((await new AxeBuilder({ page }).include('main').analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);

  // 3. Оценка ответа и переход к статье из списка: оба отмечены в журнале поиска без пользователя.
  await answer.getByRole('button', { name: 'Да' }).click();
  await expect(answer.getByTestId('kb-answer-rated')).toHaveText('Спасибо за оценку.');
  await expect(answer.getByTestId('kb-answer-rated')).toBeFocused();
  // Одна живая область на странице, с короткой фразой, а не весь ответ (находка U-I1).
  // Область объявлений переходов Next.js (next-route-announcer) стоит вне main и считается отдельно.
  await expect(page.getByRole('main').locator('[role=status], [aria-live]')).toHaveCount(1);
  await expect(page.getByTestId('kb-search-status')).toHaveText('Спасибо за оценку.');
  // Один блок "Создать обращение" на странице поиска (находка U-M12).
  await expect(page.getByRole('link', { name: 'Создать обращение' })).toHaveCount(1);
  const logOf = async () =>
    (await dbRows<{ ai_answered: boolean | null; ai_rating: boolean | null; clicked_article_id: string | null; rating: boolean | null }>(
      `select l.ai_answered, l.ai_rating, l.clicked_article_id, a.rating from hdk_search_log l left join hdk_answers a on a.search_log_id = l.log_id
        where l.query_clean like '%' || $1 || '%' and l.results_count > 0`,
      [mark],
    ))[0];
  await expect.poll(logOf).toMatchObject({ ai_answered: true, ai_rating: true, rating: true });
  await list.getByRole('link', { name: new RegExp(article.title) }).click();
  await expect(page.getByRole('heading', { level: 1, name: article.title })).toBeVisible();
  await expect.poll(async () => (await logOf())?.clicked_article_id).toBe(article.articleId);

  // Уход со страницы, пока ответ готовится: опрос ответа останавливается (находка U-I3). Новый вопрос с заглушкой модели,
  // которая не отвечает быстрее теста, не нужен: опрос идёт, пока строка ответа pending, поэтому переход делается сразу.
  const polls: string[] = [];
  page.on('request', (req) => {
    if (req.method() === 'GET' && new URL(req.url()).pathname === '/api/kb/answer') polls.push(req.url());
  });
  await page.goto(`/ru/kb/search?${new URLSearchParams({ q: `права агента ${mark}` })}`);
  await expect(page.getByTestId('kb-search-results')).toHaveAttribute('data-answer', /waiting|answered|missing/);
  await page.getByTestId('kb-search-articles').getByRole('link').first().click();
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Поиск по справке');
  const afterLeave = polls.length;
  await page.waitForTimeout(3000);
  expect(polls.length).toBe(afterLeave);

  // 4. Запрос без результата: статей и ответа нет, "Создать обращение" ведёт на вход и в форму с вопросом.
  // Язык профиля общего клиента меняют другие тесты (locales.spec.ts): язык этого устройства закрепляется явно, как во
  // входе helpers/client.ts (решение 0160: выбор на устройстве важнее профиля).
  await page.context().addCookies([{ name: 'hub_locale', value: 'ru', url: new URL(page.url()).origin }]);
  // Только слова, которых нет ни в одной статье базы браузерных тестов: выдача пуста при любых данных других тестов.
  const gap = letters();
  const nothing = `${gap} ${letters()} ${letters()}`;
  await page.goto(`/ru/kb/search?${new URLSearchParams({ q: nothing })}`);
  await expect(page.getByTestId('kb-search-empty')).toContainText('Ничего не нашлось');
  await expect(page.getByTestId('kb-answer')).toHaveCount(0);
  await page.getByTestId('kb-search-ask').getByRole('link', { name: 'Создать обращение' }).click();
  await expect(page).toHaveURL(/\/ru\/login\?next=/);
  await page.getByRole('link', { name: /Войти через Smartup/ }).click();
  await page.getByRole('link', { name: 'alisher', exact: true }).click();
  await expect(page).not.toHaveURL(/localhost:319\d|\/api\/auth\//);
  // Первый вход или шаг о новой редакции политики (решение 0323).
  if (new URL(page.url()).pathname.endsWith('/welcome')) await page.getByRole('button', { name: /^(Пропустить|Понятно)$/ }).click();
  await expect(page).toHaveURL(/\/ru\/tickets\/new\?q=/);
  await expect(page.getByLabel('Что случилось?')).toHaveValue(nothing);

  // 5. Запрос без результата попадает в пробелы в знаниях (источник "поиск") без адреса и пользователя.
  await dbRows(`insert into pgboss.job (name, data, policy) values ('kb.gaps', '{}', 'short') on conflict do nothing`);
  await expect
    .poll(async () => (await dbRows<{ source: string }>(`select source from hdk_gaps where topic like '%' || $1 || '%'`, [gap])).map((r) => r.source), { timeout: 30_000 })
    .toContain('search');
});

// Кабинет: клиент находит статью "Для клиентов". У его организации AI-обработка выключена, поэтому ответа AI нет и
// модель не вызывается (решение 15 плана K4, ТЗ 14.3), а статьи и "Создать обращение" есть. Готовый ответ клиенту
// проверяют тесты с базой (kb-answer-route.test.ts). Клиент и организация свои: AI-обработку общей организации ACME
// Trade включают другие тесты (ai-first-line, solutions-ai и другие), а тесты идут параллельно (решение 0239, Часть 4).

test('client searches in the cabinet: the client article is found, no answer for an organization without AI processing', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'кабинет проверяется на ноутбуке');
  const mark = letters();
  await enableAnswers();
  const article = await kbArticle({
    title: `Выгрузка остатков в кабинете ${mark}`,
    section: await kbSection('clients', { ru: `Склад клиентам ${mark}` }),
    space: 'clients',
    blocks: [paragraph(`Остатки ${mark} выгружаются из раздела Склад.`)],
  });
  await indexed(article);
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  const company = `Без AI ${mark}`;
  await signInAsCustom(page, { sub: uniqueSub(), name: `Клиент ${mark}`, company_id: `noai-${mark}`, company_name: company });
  await dbRows(`update hdu_organizations set is_ai_enabled = false where name = $1`, [company]);
  expect((await dbRows<{ ai: boolean }>(`select is_ai_enabled as ai from hdu_organizations where name = $1`, [company])).map((r) => r.ai)).toEqual([false]);
  await page.goto('/ru/help');
  await hero(page).getByRole('combobox', { name: 'Поиск по справке' }).fill(`выгрузка остатков ${mark}`);
  await hero(page).getByRole('button', { name: 'Найти' }).click();
  await expect(page).toHaveURL(/\/ru\/help\/search\?q=/);
  await expect(page.getByTestId('kb-search-articles').getByRole('link', { name: new RegExp(article.title) })).toHaveAttribute('href', `/ru/help/a/${article.ref}`);
  // Вопрос задан и закрыт без ответа: отметка "AI не ответил" в журнале поиска, на странице нет блока ответа.
  await expect.poll(async () => (await dbRows<{ ai_answered: boolean | null }>(`select ai_answered from hdk_search_log where query_clean like '%' || $1 || '%'`, [mark]))[0]?.ai_answered).toBe(false);
  // Вопрос задан, ответа нет (состояние missing; none значит, что вопрос не задавался вовсе).
  await expect(page.getByTestId('kb-search-results')).toHaveAttribute('data-answer', 'missing');
  await expect(page.getByTestId('kb-answer')).toHaveCount(0);
  await expect(page.getByTestId('kb-search-ask').getByRole('link', { name: 'Создать обращение' })).toHaveAttribute('href', /\/ru\/tickets\/new\?q=/);
  expect(await dbRows(`select 1 from hdk_answers a join hdk_search_log l on l.log_id = a.search_log_id where l.query_clean like '%' || $1 || '%'`, [mark])).toEqual([]);
  await context.close();
});

test('admin sees and saves the help answer settings next to the AI settings', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'настройки рабочего места на ноутбуке');
  await enableAnswers();
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  try {
    await signInStaff(page, staffAccount('admin'));
    await page.goto('/ru/agent/settings/ai?tab=kbAnswer');
    const card = page.getByTestId('kb-answer-settings');
    await expect(card.getByRole('heading', { name: 'Ответы AI в справке' })).toBeVisible();
    await expect(card.getByLabel('Показывать ответ AI в поиске по справке')).toBeChecked();
    await expect(card.getByTestId('kb-answer-spend')).toContainText('Израсходовано на ответы посетителям');
    await card.getByLabel('Месячный предел ответов посетителям, долларов').fill('120');
    await card.getByRole('button', { name: 'Сохранить ответы' }).click();
    await expect(page.getByText('Настройки ответов справки сохранены.')).toBeVisible();
    await expect(page.getByTestId('kb-answer-settings').getByLabel('Месячный предел ответов посетителям, долларов')).toHaveValue('120');
    expect((await dbRows<{ n: number }>(`select count(*)::int as n from hdc_audit_log where object_id = 'ai.kb_public_budget_usd' and diff->>'to' = '120'`))[0]!.n).toBeGreaterThan(0);
  } finally {
    await dbRows(`delete from hdc_settings where code = 'ai.kb_public_budget_usd'`);
    await context.close();
  }
});

// Сотрудник с уровнем 2 видит тему в пробелах (экран проверяет kb-gaps.spec.ts; здесь только связь с поиском).
test('a staff member with level 2 sees a search gap of a visitor on the gaps screen', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'экран рабочего места на ноутбуке');
  const mark = letters();
  const visitor = await browser.newPage();
  await withOwnAddress(visitor);
  const query = `${mark} ${letters()}`;
  await visitor.goto(`/ru/kb/search?${new URLSearchParams({ q: query })}`);
  await expect(visitor.getByTestId('kb-search-empty')).toBeVisible();
  await visitor.context().close();
  await dbRows(`insert into pgboss.job (name, data, policy) values ('kb.gaps', '{}', 'short') on conflict do nothing`);
  await expect.poll(async () => (await dbRows(`select 1 from hdk_gaps where topic like '%' || $1 || '%'`, [mark])).length, { timeout: 30_000 }).toBe(1);
  const context = await browser.newContext({ storageState: storageStateOf('l2') });
  const page = await context.newPage();
  await page.goto('/ru/agent/kb/gaps?source=search');
  await expect(page.getByRole('main').locator('[data-gap]', { hasText: mark })).toContainText('Поиск без результата');
  await context.close();
});
