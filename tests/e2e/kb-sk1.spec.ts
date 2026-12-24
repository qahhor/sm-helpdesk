import { type Browser, expect, type Page, test } from '@playwright/test';
import { formatDateTime } from '../../src/i18n/format';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { fillSummary } from './helpers/kb';
import { staffAccount, storageStateOf } from './helpers/staff';
import { openStaffSection } from './helpers/staff-nav';

// Сценарий SK1 "Новая статья: от черновика до публикации" (ТЗ 18.6, строки 4257-4265; вехи K1 и K2, задача 9 плана K2;
// волна W15, B2.1) одним проходом в публичном пространстве "Справка": правило два шага, последний утверждает и
// публикует Customer Care (ТЗ 18.5, решение 0211).
//
// Шаг 1: автор (первая линия) нажимает "Новая статья", выбирает пространство, вид и шаблон. Шаг 2: пишет текст, черновик
// сохраняется сам, панель готовности называет, чего не хватает. Шаг 4: "На проверку" с выбором рецензента; рецензент
// получает уведомление и задачу в "Моих задачах". Шаг 5: рецензент пишет замечание к абзацу и возвращает; автор правит,
// закрывает замечание и отправляет снова; вторая линия утверждает шаг 1, Customer Care шаг 2. Шаг 6: публикующий
// назначает дату. Шаг 7: в назначенное время фоновый процесс публикует, клиент видит страницу и находит статью
// подсказкой по описанию.
//
// Шаг 3 (веха K5, поток В): проверка качества Claude на заглушке модели, замечания со второго блока; автор применяет
// предложение к первому абзацу, отклоняет замечание к заголовку и сам правит шаг: замечание к шагу изменено после
// проверки. Вне сценария: сброс кеша адреса из шага 7 это K3; задачи перевода из шага 7 это K5, поток А.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'сценарий рабочего места на ноутбуке');
});

type Role = 'l1' | 'l2' | 'care';
const main = (page: Page) => page.getByRole('main');
const notice = (page: Page) => main(page).locator('[data-focus-notice]');
/** Метка из букв: уникальное слово заголовка для поиска, без длинных чисел (они находка проверки текста). */
const word = () =>
  Array.from({ length: 8 }, () => 'бвгджзклмнпрстфхцчшщ'[Math.floor(Math.random() * 20)])
    .join('')
    .replace(/^./, (c) => c.toUpperCase());
const userId = async (key: Role) => (await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [staffAccount(key).email]))[0]!.id;
async function staffPage(browser: Browser, key: Role): Promise<Page> {
  const context = await browser.newContext({ storageState: storageStateOf(key) });
  return context.newPage();
}
const version = async (number: number) =>
  (
    await dbRows<{ state: string; at: Date | null }>(
      `select v.state, v.scheduled_at as at from hdk_article_versions v join hdk_articles a using (article_id) where a.number = $1 and v.locale = 'ru' order by v.number desc limit 1`,
      [number],
    )
  )[0]!;
const copies = async (number: number) => (await dbRows<{ n: number }>(`select count(*)::int as n from hdk_published where article_number = $1`, [number]))[0]!.n;

async function createReviewedArticle(browser: Browser) {
  const unique = word();
  const title = `Сверка ${unique} не закрывает период на складе`;
  const [l2Id, careId] = [await userId('l2'), await userId('care')];

  // Шаг 1: "Новая статья" из списка базы знаний: пространство, вид и шаблон.
  const author = await staffPage(browser, 'l1');
  await author.goto('/ru/agent');
  await openStaffSection(author, 'Знания', 'База знаний');
  await author.getByRole('navigation', { name: 'Пространства и разделы' }).getByRole('link', { name: 'Все статьи' }).click();
  await author.getByRole('link', { name: 'Новая статья' }).click();
  await expect(author).toHaveURL(/\/ru\/agent\/kb\/new$/);
  const form = author.getByTestId('kb-new');
  await form.getByLabel('Заголовок').fill(title);
  await form.getByLabel('Пространство').selectOption({ label: 'Справка' });
  await form.getByLabel('Вид статьи').selectOption({ label: 'Инструкция' });
  await expect(form.getByLabel('Шаблон').locator('option:checked')).toHaveText('Инструкция');
  await form.getByRole('button', { name: 'Создать статью' }).click();
  await expect(author).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  const number = Number(/solutions\/(\d+)/.exec(author.url())?.[1]);

  // Шаг 2: в редакторе блоки шаблона; автор пишет текст, черновик сохраняется сам.
  const editor = author.locator('.doc-editor');
  await expect(editor).toContainText('Что понадобится');
  await expect(editor).toContainText('Что сделать');
  await expect(editor).toContainText('Что получится');
  // Панель готовности называет, чего не хватает: поля "Коротко" ещё нет.
  const readiness = author.getByTestId('solution-review');
  await expect(readiness).toHaveAttribute('data-ready', 'no');
  await editor.locator(':scope > p').first().click();
  await author.keyboard.type(`Доступ к разделу Склад и документ сверки ${unique}`);
  await editor.locator('.node-step p').first().click();
  await author.keyboard.type('Откройте раздел Склад и проведите сверку');
  await editor.locator(':scope > p').nth(1).click();
  await author.keyboard.type('Период закрывается без ошибки');
  await expect(author.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  await fillSummary(author, number, 'Сверка закрывает период после проведения документа.');
  await expect(readiness).toHaveAttribute('data-ready', 'yes', { timeout: 15_000 });
  // Автосохранение записало текст в черновик: после перезагрузки он на месте.
  await author.reload();
  await expect(author.locator('.doc-editor')).toContainText('Откройте раздел Склад и проведите сверку');

  // Шаг 3: проверка качества Claude из панели "Замечания Теза" рядом с редактором; модель ничего не меняет сама.
  const quality = author.getByTestId('quality-panel');
  await quality.getByRole('button', { name: 'Проверить с Тезом' }).click();
  const findings = quality.locator('li[data-finding]');
  await expect(findings).toHaveCount(3, { timeout: 60_000 });
  await expect(findings.nth(0)).toContainText('AI, не проверено');
  await expect(findings.nth(0)).toContainText(`Доступ к разделу Склад и документ сверки ${unique}. Так понятнее.`);
  await findings.nth(0).getByRole('button', { name: 'Применить' }).click();
  await expect(findings.nth(0)).toHaveAttribute('data-status', 'applied');
  await expect(author.locator('.doc-editor > p').first()).toHaveText(`Доступ к разделу Склад и документ сверки ${unique}. Так понятнее.`);
  await expect(author.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  await findings.nth(1).getByRole('button', { name: 'Отклонить' }).click();
  await expect(findings.nth(1)).toHaveAttribute('data-status', 'rejected');
  await author.locator('.doc-editor .node-step p').first().click();
  await author.keyboard.press('End');
  await author.keyboard.type(' в конце дня');
  await expect(author.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  await findings.nth(2).getByRole('button', { name: 'Применить' }).click();
  await expect(findings.nth(2)).toContainText('Блок изменён после проверки');

  // Автор не публикует сам: в "Справке" у первой линии уровень автора, кнопки публикации у него нет.
  const flow = author.getByTestId('kb-flow-bar');
  await expect(flow).toHaveAttribute('data-state', 'draft');
  await expect(author.getByRole('main').getByRole('button', { name: /Опубликовать/ })).toHaveCount(0);

  // Шаг 4: "На проверку" с выбором рецензента.
  await flow.getByLabel('Рецензент').selectOption(l2Id);
  await flow.getByRole('button', { name: 'На проверку' }).click();
  await expect(notice(author)).toContainText('Статья отправлена на проверку');
  await expect(author.getByTestId('solution-in-flow')).toHaveAttribute('data-state', 'in_review');

  // Рецензент получил уведомление и задачу "Шаг 1 из 2" в "Моих задачах".
  const reviewer = await staffPage(browser, 'l2');
  await reviewer.goto('/ru/agent/notifications');
  await expect(reviewer.getByRole('link', { name: `Статья ${number} ждёт вашей проверки` }).first()).toBeVisible();
  await reviewer.goto('/ru/agent');
  await openStaffSection(reviewer, 'Знания', 'Мои задачи');
  const waiting = reviewer.locator('section[data-group="waitingReview"]');
  await expect(waiting.locator(`[data-task="${number}"]`)).toContainText('Шаг 1 из 2');
  await waiting.getByRole('link', { name: title }).click();
  await expect(reviewer).toHaveURL(new RegExp(`/ru/agent/kb/review/${number}\\?locale=ru$`));

  // Шаг 5: замечание к абзацу и возврат автору.
  await reviewer.getByRole('button', { name: 'Замечание к абзацу 2', exact: true }).click();
  await reviewer.getByLabel('Текст замечания').nth(1).fill('Назовите документ сверки полностью');
  await reviewer.getByRole('button', { name: 'Добавить замечание' }).click();
  await expect(notice(reviewer)).toContainText('Замечание добавлено');
  await reviewer.getByTestId('review-decision').getByRole('button', { name: 'Вернуть автору' }).click();
  await expect(notice(reviewer)).toContainText('Статья возвращена автору');

  // Автор видит возврат в задачах, правит абзац, закрывает замечание и отправляет снова.
  await author.goto('/ru/agent/kb/tasks');
  await expect(author.locator('section[data-group="returned"]').locator(`[data-task="${number}"]`)).toContainText('1 открытое замечание');
  await author.goto(`/ru/agent/solutions/${number}`);
  const notes = author.getByTestId('review-notes');
  await expect(notes.locator('[data-comment][data-open="yes"]')).toHaveCount(1);
  await expect(notes).toContainText('Назовите документ сверки полностью');
  await author.locator('.doc-editor > p').first().click();
  await author.keyboard.press('End');
  await author.keyboard.type(' "Акт сверки остатков"');
  await expect(author.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  await notes.getByRole('button', { name: 'Закрыть замечание к абзацу 2' }).click();
  await expect(notice(author)).toContainText('Замечание закрыто');
  await expect(author.getByTestId('review-notes').locator('[data-comment][data-open="yes"]')).toHaveCount(0);
  await expect(author.getByTestId('save-status')).toBeVisible();
  await author.getByTestId('kb-flow-bar').getByLabel('Рецензент').selectOption(l2Id);
  await author.getByTestId('kb-flow-bar').getByRole('button', { name: 'На проверку' }).click();
  await expect(notice(author)).toContainText('Статья отправлена на проверку');
  await author.context().close();

  // Шаг 1 из 2: вторая линия видит правку и утверждает, выбрав рецензента последнего шага из Customer Care.
  await reviewer.goto(`/ru/agent/kb/review/${number}`);
  await expect(reviewer.getByTestId('review-now')).toContainText('"Акт сверки остатков"');
  const decision = reviewer.getByTestId('review-decision');
  await decision.getByLabel('Следующий рецензент').selectOption(careId);
  await decision.getByRole('button', { name: 'Утвердить' }).click();
  await expect(notice(reviewer)).toContainText('Шаг утверждён');
  // Один шаг из двух пройден: статья ещё на проверке, копии для читателей нет.
  await expect(reviewer.getByTestId('kb-flow-bar')).toHaveAttribute('data-state', 'in_review');
  expect(await copies(number)).toBe(0);
  await reviewer.context().close();

  // Шаг 2 из 2: Customer Care находит задачу и утверждает.
  const publisher = await staffPage(browser, 'care');
  await publisher.goto('/ru/agent/kb/tasks');
  const careTask = publisher.locator('section[data-group="waitingReview"]').locator(`[data-task="${number}"]`);
  await expect(careTask).toContainText('Шаг 2 из 2');
  await careTask.getByRole('link', { name: title }).click();
  const finalDecision = publisher.getByTestId('review-decision');
  await expect(finalDecision.getByLabel('Следующий рецензент')).toHaveCount(0);
  // Последний шаг пространства, открытого всем: рецензент отмечает, что данных клиентов в статье нет (ТЗ 18.8).
  await finalDecision.getByLabel('В статье нет данных клиентов').check();
  await finalDecision.getByRole('button', { name: 'Утвердить' }).click();
  await expect(notice(publisher)).toContainText('Шаг утверждён');
  const publishBar = publisher.getByTestId('kb-flow-bar');
  await expect(publishBar).toHaveAttribute('data-state', 'approved');
  return { publisher, publishBar, number, title, unique };
}

test('first public publication opens the approved copy to visitors from the review page', async ({ browser }) => {
  test.setTimeout(240_000);
  const { publisher, publishBar, number, title } = await createReviewedArticle(browser);
  await publishBar.getByLabel('Открыть статью всем', { exact: false }).check();
  await publishBar.getByRole('button', { name: 'Опубликовать' }).click();
  await expect(publishBar).toHaveAttribute('data-state', 'published');
  const link = publisher.getByRole('link', { name: 'Открыть опубликованную статью' });
  await expect(link).toHaveAttribute('href', new RegExp(`^/ru/kb/a/${number}-`));
  const path = (await link.getAttribute('href'))!;
  const visitor = await browser.newPage({ storageState: { cookies: [], origins: [] } });
  await visitor.goto(path);
  await expect(visitor.getByRole('heading', { level: 1 })).toHaveText(title);
  expect(await (await visitor.request.get(path + '.md')).text()).toContain(title);
  expect(await (await visitor.request.get('/sitemap-ru.xml')).text()).toContain(path);
  await visitor.close();
  await publisher.context().close();
});

test('SK1: author creates from a template, sends to a reviewer, reviewer comments a paragraph, author resolves, two steps approve, publisher schedules, the article is published at time and found in search', async ({ browser }) => {
  test.setTimeout(420_000);
  const { publisher, publishBar, number, title, unique } = await createReviewedArticle(browser);

  // Шаг 6: публикующий назначает дату. До неё клиент статьи не видит.
  const day = new Date(Date.now() + 3 * 24 * 3600_000 + 5 * 3600_000).toISOString().slice(0, 10);
  const at = new Date(`${day}T10:30:00+05:00`);
  await publishBar.getByLabel('Дата и время по Ташкенту').fill(`${day}T10:30`);
  await expect(publishBar.getByLabel('По дате')).toBeChecked();
  await expect(publishBar.locator('input[name="makePublic"]')).toHaveCount(0);
  await expect(publishBar.getByText('Для первой публичной публикации выберите «Сразу».', { exact: false })).toBeVisible();
  await publishBar.getByRole('button', { name: 'Опубликовать' }).click();
  await expect(notice(publisher)).toContainText(`Публикация назначена на ${formatDateTime(at, 'ru')}`);
  await expect(publishBar).toHaveAttribute('data-state', 'scheduled');
  expect(await version(number)).toMatchObject({ state: 'scheduled' });
  expect(await copies(number)).toBe(0);
  const client = await browser.newContext({ storageState: CLIENT_STATE });
  const clientPage = await client.newPage();
  expect((await clientPage.request.get(`/ru/kb/a/${number}.md`)).status()).toBe(404);
  expect((await clientPage.goto(`/ru/help/a/${number}`))?.status()).toBe(404);

  // Шаг 7: назначенное время наступило (в базе оно сдвинуто в прошлое), задача kb.publish_due фонового процесса
  // публикует сама, раз в минуту.
  await dbRows(
    `update hdk_article_versions set scheduled_at = now() - interval '1 minute' where state = 'scheduled' and article_id = (select article_id from hdk_articles where number = $1)`,
    [number],
  );
  await expect.poll(async () => (await version(number)).state, { timeout: 180_000, intervals: [2000] }).toBe('published');
  expect(await copies(number)).toBe(1);
  await publisher.reload();
  await expect(publisher.getByTestId('kb-flow-bar')).toHaveAttribute('data-state', 'published');
  await expect(notice(publisher)).not.toContainText('Публикация назначена');
  await expect(publisher.getByRole('link', { name: 'Открыть опубликованную статью' })).toHaveCount(0);
  expect((await clientPage.request.get(`/ru/kb/a/${number}.md`)).status()).toBe(404);
  expect(await (await clientPage.request.get('/sitemap-ru.xml')).text()).not.toContain(`/a/${number}-`);
  await publisher.context().close();

  // Портал построил страницу: клиент читает статью.
  await clientPage.goto(`/ru/help/a/${number}`);
  await expect(clientPage.getByRole('heading', { level: 1 })).toHaveText(title);
  await expect(clientPage.getByTestId('solution-summary')).toContainText('Сверка закрывает период после проведения документа.');
  await expect(clientPage.getByTestId('solution-page')).toContainText('Откройте раздел Склад и проведите сверку');
  await expect(clientPage.getByTestId('solution-page')).toContainText('"Акт сверки остатков"');
  // Замечаний рецензента на странице клиента нет.
  await expect(clientPage.getByRole('main')).not.toContainText('Назовите документ сверки полностью');

  // Поисковый индекс обновлён: строку пишет фоновый процесс, клиент находит статью подсказкой по описанию.
  await expect
    .poll(async () => (await dbRows<{ n: number }>(`select count(*)::int as n from hdk_search_documents d join hdk_articles a on a.article_id = d.ref_id where a.number = $1`, [number]))[0]?.n, { timeout: 30_000 })
    .toBeGreaterThan(0);
  await clientPage.goto('/ru/tickets/new');
  await expect(clientPage.locator('form[data-ready]')).toBeVisible();
  await clientPage.getByLabel('Что случилось?').fill(`Сверка ${unique} не закрывает период на складе, что делать`);
  const suggestions = clientPage.getByTestId('suggestions');
  await expect(suggestions.getByRole('link', { name: title })).toBeVisible({ timeout: 15_000 });
  await client.close();

  // Журнал: две отправки, возврат, два утверждения, назначение даты и публикация задачей записаны (проверка W15, M6).
  const actions = (
    await dbRows<{ action: string }>(
      `select l.action from hdc_audit_log l
        where ((l.diff->>'number')::bigint = $1 or l.object_id = (select article_id::text from hdk_articles where number = $1))
          and (l.action like 'kb.%' or l.action like 'solution.%') order by l.created_on`,
      [number],
    )
  ).map((r) => r.action);
  const count = (action: string) => actions.filter((a) => a === action).length;
  expect({ requested: count('kb.review_requested'), returned: count('kb.review_returned'), approved: count('kb.review_approved'), scheduled: count('kb.version_scheduled'), published: count('solution.published') }, actions.join(', ')).toEqual({
    requested: 2,
    returned: 1,
    approved: 2,
    scheduled: 1,
    published: 1,
  });
});
