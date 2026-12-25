import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { formatDateTime } from '../../src/i18n/format';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount, storageStateOf } from './helpers/staff';
import { fillSummary } from './helpers/kb';
import { openStaffSection } from './helpers/staff-nav';

// Согласование (веха K2, задача 7; ТЗ 18.7, 18.9 строки 4562-4580, UX-W-10, UX-W-14, KB-20, KB-43; решение 0214):
// автор отправляет решение на проверку со страницы рецензии, рецензент находит его в "Моих задачах", пишет замечание к
// абзацу с клавиатуры и возвращает, автор видит возврат в задачах и закрывает замечание; управляющий меняет правило
// согласования своего пространства. Страницы проверяются на 360, 768 и 1440 и правилами axe.
//
// Поток Д (встраивание в редактор K1): автор отправляет на проверку из редактора и закрывает замечания там же по одному;
// отказ публикации по правилу Справки назван причиной; публикующий публикует срочную правку, выбрав второго сотрудника.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке; узкие ширины задаёт тест');
});

const MODULE_CODE = 'e2e-kb-warehouse';
const main = (page: Page) => page.getByRole('main');
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const tag = () => Math.random().toString(36).slice(2, 8);
/** Черновик первой линии держит её блокировка (KB-45): другой сотрудник открывает его для правки после снятия. */
const releaseLock = (number: number) => dbRows(`delete from hdk_draft_locks where article_id = (select article_id from hdk_articles where number = $1)`, [number]);

async function axe(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
}

/** Черновик решения первой линии вводом в редакторе: "Для клиентов", модуль, симптом и шаг. Возвращает номер. */
async function writeDraft(browser: Browser, title: string): Promise<number> {
  await dbRows(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Склад (решения)", "uz": "Ombor (yechimlar)", "en": "Warehouse (solutions)"}') on conflict (code) do nothing`, [MODULE_CODE]);
  const context = await browser.newContext({ storageState: storageStateOf('l1') });
  const page = await context.newPage();
  await page.goto('/ru/agent/solutions/new');
  await page.getByLabel('Заголовок').fill(title);
  await page.getByLabel('Модуль').selectOption({ label: 'Склад (решения)' });
  await page.getByRole('button', { name: 'Создать' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  const number = Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
  const editor = page.locator('.doc-editor');
  await editor.locator(':scope > p').first().click();
  await page.keyboard.type('Остаток не списывается при проведении');
  await editor.locator('.node-step p').first().click();
  await page.keyboard.type('Откройте раздел Склад и проведите документ');
  await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  // "Коротко" обязательно при публикации (решение владельца 0220, пункт 6): черновик готов к проверке и публикации.
  await fillSummary(page, number);
  await context.close();
  return number;
}

test('reviewer adds a comment to a paragraph with the keyboard and returns the article, author closes it', async ({ browser }) => {
  // Общий предел 30 с мал для полного прогона под нагрузкой (25.12.2026): один в поток сценарий проходит. Ожидания прежние.
  test.setTimeout(90_000);
  const title = `Остаток не списывается ${tag()}`;
  const number = await writeDraft(browser, title);
  const l2 = staffAccount('l2');

  // Автор отправляет черновик на проверку второй линии со страницы рецензии.
  const authorContext = await browser.newContext({ storageState: storageStateOf('l1') });
  const author = await authorContext.newPage();
  await author.goto(`/ru/agent/kb/review/${number}`);
  const flow = author.getByTestId('kb-flow-bar');
  await expect(flow).toHaveAttribute('data-state', 'draft');
  // По идентификатору, а не по имени: прошлые прогоны оставляют сотрудников с тем же именем (helpers/staff.ts).
  const [l2User] = await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [l2.email]);
  await flow.getByLabel('Рецензент').selectOption(l2User!.id);
  await flow.getByRole('button', { name: 'На проверку' }).click();
  await expect(main(author).locator('[data-focus-notice]')).toContainText('Статья отправлена на проверку');
  await expect(flow).toHaveAttribute('data-state', 'in_review');
  // Автор не пишет замечаний и не решает за рецензента.
  await expect(author.getByRole('button', { name: /^Замечание к абзацу/ })).toHaveCount(0);
  await expect(author.getByTestId('review-decision')).toHaveCount(0);

  // Рецензент находит статью в "Моих задачах" через меню.
  const reviewerContext = await browser.newContext({ storageState: storageStateOf('l2') });
  const reviewer = await reviewerContext.newPage();
  await reviewer.goto('/ru/agent');
  await openStaffSection(reviewer, 'Знания', 'Мои задачи');
  await expect(reviewer).toHaveURL(/\/ru\/agent\/kb\/tasks$/);
  const waiting = reviewer.locator('section[data-group="waitingReview"]');
  await expect(waiting.locator(`[data-task="${number}"]`)).toContainText('Шаг 1 из 1');
  await waiting.getByRole('link', { name: title }).click();
  await expect(reviewer).toHaveURL(new RegExp(`/ru/agent/kb/review/${number}\\?locale=ru$`));
  // Новая статья: "было" пусто, все абзацы "стало" отмечены изменёнными.
  await expect(reviewer.getByTestId('review-was')).toContainText('Опубликованной версии нет');
  const blocks = reviewer.getByTestId('review-now').locator('li[data-block-id]');
  await expect(blocks.first()).toHaveAttribute('data-changed', 'yes');

  // Замечание к абзацу с клавиатуры: кнопка раскрывает поле и переводит в него фокус.
  const toggle = reviewer.getByRole('button', { name: 'Замечание к абзацу 2' });
  await toggle.focus();
  await reviewer.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(reviewer.getByLabel('Текст замечания').nth(1)).toBeFocused();
  await reviewer.keyboard.type('Уточните, какой документ проводить');
  await reviewer.keyboard.press('Tab');
  await expect(reviewer.getByRole('button', { name: 'Добавить замечание' })).toBeFocused();
  await reviewer.keyboard.press('Enter');
  await expect(main(reviewer).locator('[data-focus-notice]')).toContainText('Замечание добавлено');
  const comment = blocks.nth(1).locator('[data-comment]');
  await expect(comment).toHaveAttribute('data-open', 'yes');
  await expect(comment).toContainText('Уточните, какой документ проводить');
  await axe(reviewer);
  await reviewer.getByTestId('review-decision').getByRole('button', { name: 'Вернуть автору' }).click();
  await expect(main(reviewer).locator('[data-focus-notice]')).toContainText('Статья возвращена автору');
  const [returned] = await dbRows<{ diff: { number: number; openComments: number } }>(`select diff from hdc_audit_log where action = 'kb.review_returned' and (diff->>'number')::bigint = $1`, [number]);
  expect(returned?.diff.openComments).toBe(1);

  // Автор видит возврат в задачах с открытым замечанием и закрывает его на странице рецензии.
  await author.goto('/ru/agent/kb/tasks');
  await expect(author.locator('section[data-group="returned"]').locator(`[data-task="${number}"]`)).toContainText('1 открытое замечание');
  await expect(author.locator('section[data-group="drafts"]').locator(`[data-task="${number}"]`)).toHaveCount(0);
  await author.goto(`/ru/agent/kb/review/${number}`);
  await author.getByRole('button', { name: 'Ответить на замечание к абзацу 2' }).click();
  await author.getByLabel('Ответ', { exact: true }).fill('Документ "Приход"');
  await author.getByRole('button', { name: 'Отправить ответ' }).click();
  await expect(main(author).locator('[data-focus-notice]')).toContainText('Ответ добавлен');
  await author.getByRole('button', { name: 'Закрыть замечание к абзацу 2' }).click();
  await expect(main(author).locator('[data-focus-notice]')).toContainText('Замечание закрыто');
  const closed = author.getByTestId('review-now').locator('[data-comment]');
  await expect(closed).toHaveAttribute('data-open', 'no');
  await expect(closed).toContainText('Документ "Приход"');
  await authorContext.close();
  await reviewerContext.close();
});

test('author sees open comments in the editor and closes them one by one', async ({ browser }) => {
  // Общий предел 30 с мал для полного прогона под нагрузкой (25.12.2026): один в поток сценарий проходит. Проверки прежние.
  test.setTimeout(90_000);
  const title = `Остаток не пересчитан ${tag()}`;
  const number = await writeDraft(browser, title);
  const [l2User] = await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [staffAccount('l2').email]);

  // Автор отправляет на проверку из редактора: панель "Согласование" стоит рядом с готовностью.
  const authorContext = await browser.newContext({ storageState: storageStateOf('l1') });
  const author = await authorContext.newPage();
  await author.goto(`/ru/agent/solutions/${number}`);
  const flow = author.getByTestId('kb-flow-bar');
  await expect(flow).toHaveAttribute('data-state', 'draft');
  await expect(author.getByTestId('save-status')).toBeVisible();
  await flow.getByLabel('Рецензент').selectOption(l2User!.id);
  await flow.getByRole('button', { name: 'На проверку' }).click();
  // Отметка итога в адресе снимается после показа (план HDK2, У17): ждём сам итог, адрес проверяем без отметки.
  await expect(main(author).locator('[data-focus-notice]')).toContainText('Статья отправлена на проверку');
  await expect(author).toHaveURL(new RegExp(`/ru/agent/solutions/${number}\\?locale=ru$`));
  // Текст на проверке не меняется: редактор только для чтения.
  await expect(author.getByTestId('solution-in-flow')).toHaveAttribute('data-state', 'in_review');
  await expect(author.locator('.doc-editor')).toHaveCount(0);

  // Рецензент пишет два замечания и возвращает статью.
  const reviewerContext = await browser.newContext({ storageState: storageStateOf('l2') });
  const reviewer = await reviewerContext.newPage();
  await reviewer.goto(`/ru/agent/kb/review/${number}`);
  for (const [index, body] of [[1, 'Назовите документ полностью'], [2, 'Где кнопка проведения?']] as const) {
    await reviewer.getByRole('button', { name: `Замечание к абзацу ${index}`, exact: true }).click();
    await reviewer.getByLabel('Текст замечания').nth(index - 1).fill(body);
    // Видна только раскрытая форма: кнопка отправки одна.
    await reviewer.getByRole('button', { name: 'Добавить замечание' }).click();
    await expect(main(reviewer).locator('[data-focus-notice]')).toContainText('Замечание добавлено');
  }
  await reviewer.getByTestId('review-decision').getByRole('button', { name: 'Вернуть автору' }).click();
  await expect(main(reviewer).locator('[data-focus-notice]')).toContainText('Статья возвращена автору');
  await reviewerContext.close();

  // Автор видит в редакторе оба открытых замечания и закрывает их по одному, оставаясь в редакторе.
  await author.goto(`/ru/agent/solutions/${number}`);
  const notes = author.getByTestId('review-notes');
  await expect(notes).toContainText('2 открытых');
  await expect(notes.locator('[data-comment][data-open="yes"]')).toHaveCount(2);
  await expect(author.locator('.doc-editor')).toHaveAttribute('contenteditable', 'true');
  await axe(author);
  await notes.getByRole('button', { name: 'Закрыть замечание к абзацу 1' }).click();
  await expect(main(author).locator('[data-focus-notice]')).toContainText('Замечание закрыто');
  await expect(author).toHaveURL(new RegExp(`/ru/agent/solutions/${number}\\?locale=ru$`));
  await expect(author.getByTestId('review-notes').locator('[data-comment][data-open="yes"]')).toHaveCount(1);
  await expect(author.getByTestId('review-notes')).toContainText('Где кнопка проведения?');
  await author.getByTestId('review-notes').getByRole('button', { name: 'Закрыть замечание к абзацу 2' }).click();
  await expect(main(author).locator('[data-focus-notice]')).toContainText('Замечание закрыто');
  await expect(author.getByTestId('review-notes').locator('[data-comment][data-open="yes"]')).toHaveCount(0);
  await expect(author.getByTestId('review-notes').locator('[data-comment][data-open="no"]')).toHaveCount(2);
  await authorContext.close();
});

test('a publisher who publishes a Help draft from the editor is told to send it for review first', async ({ browser }) => {
  // Решение 0212, п. 1: отказ публикации по правилу пространства назван причиной, а не "текст изменили".
  const title = `Справка без проверки ${tag()}`;
  const number = await writeDraft(browser, title);
  await dbRows(`update hdk_articles set space_id = (select space_id from hdk_spaces where code = 'help'), section_id = null where number = $1`, [number]);
  await releaseLock(number);
  // Публикующий Справки: Customer Care (вторая линия там с K2 рецензент, ТЗ 18.5, решение 0211).
  const context = await browser.newContext({ storageState: storageStateOf('care') });
  const page = await context.newPage();
  await page.goto(`/ru/agent/solutions/${number}`);
  await expect(page.getByTestId('save-status')).toBeVisible();
  await page.getByTestId('solution-review').getByRole('button', { name: 'Опубликовать' }).click();
  await expect(page.getByTestId('solution-review')).toContainText('В этом пространстве статью сначала проверяют: отправьте её на проверку в панели «Согласование».');
  await expect(page.getByTestId('solution-review')).not.toContainText('Текст изменили в другой вкладке');
  const [row] = await dbRows<{ n: number }>(`select count(*)::int as n from hdk_published where article_number = $1`, [number]);
  expect(row?.n).toBe(0);
  await context.close();
});

test('publisher publishes an urgent edit of a published article choosing a second staff member', async ({ browser }) => {
  // Общий предел 30 с мал для полного прогона под нагрузкой (25.12.2026): один в поток сценарий проходит. Проверки прежние.
  test.setTimeout(90_000);
  const title = `Срочная правка ${tag()}`;
  const number = await writeDraft(browser, title);
  await releaseLock(number);
  const context = await browser.newContext({ storageState: storageStateOf('l2') });
  const page = await context.newPage();
  await page.goto(`/ru/agent/solutions/${number}`);
  const review = page.getByTestId('solution-review');
  // Первая публикация срочной не бывает: флажка нет.
  await expect(review.getByTestId('publish-urgent')).toHaveCount(0);
  await review.getByRole('button', { name: 'Опубликовать' }).click();
  await expect(page.getByText('Решение опубликовано.')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Править' }).click();
  const editor = page.locator('.doc-editor');
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await editor.locator('.node-step p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' кнопкой Провести');
  await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  await review.getByLabel('Срочная правка: опубликовать сразу, без проверки до публикации').check();
  // Без второго сотрудника не публикуется.
  await expect(review.getByRole('button', { name: 'Опубликовать' })).toBeDisabled();
  await expect(review.getByLabel('Последующая проверка').locator('option').first()).toHaveText('Выберите сотрудника');
  const [second] = await dbRows<{ id: string }>(`select id::text as id from auth."user" where email = $1`, [staffAccount('care').email]);
  await review.getByLabel('Последующая проверка').selectOption(second!.id);
  await review.getByRole('button', { name: 'Опубликовать' }).click();
  await page.getByTestId('publish-changes').getByRole('button', { name: 'Подтвердить публикацию' }).click();
  // Страница открывается заново с версией 2: "Решение опубликовано." уже было после первой публикации.
  await expect(page.getByTestId('version-history').locator('[data-version="2"]')).toContainText('Опубликована', { timeout: 15_000 });
  const followUp = () =>
    dbRows<{ kind: string; state: string; is_urgent: boolean }>(
      `select r.kind, r.state, v.is_urgent from hdk_reviews r join hdk_article_versions v on v.version_id = r.version_id
        where v.article_id = (select article_id from hdk_articles where number = $1) and r.kind = 'follow_up'`,
      [number],
    );
  expect(await followUp()).toEqual([{ kind: 'follow_up', state: 'requested', is_urgent: true }]);
  // План HDK3, Ж1: проверку закрывает второй сотрудник кнопкой, у публиковавшего её нет.
  await page.goto(`/ru/agent/kb/review/${number}`);
  await expect(page.getByTestId('review-follow-up')).toHaveCount(0);
  const secondContext = await browser.newContext({ storageState: storageStateOf('care') });
  const checker = await secondContext.newPage();
  await checker.goto(`/ru/agent/kb/review/${number}`);
  await checker.getByTestId('review-follow-up').getByRole('button', { name: 'Проверено' }).click();
  await expect(main(checker).locator('[data-focus-notice]')).toContainText('Проверка закрыта.');
  await expect(checker.getByTestId('review-follow-up')).toHaveCount(0);
  expect((await followUp())[0]!.state).not.toBe('requested');
  await secondContext.close();
  await context.close();
});

test('my tasks, the review page and the editor fit 360, 768 and 1440 without serious axe findings', async ({ browser }) => {
  // Общий предел 30 с мал для полного прогона под нагрузкой (25.12.2026): один в поток сценарий проходит. Ожидания прежние.
  test.setTimeout(90_000);
  const title = `Не печатается накладная ${tag()}`;
  const number = await writeDraft(browser, title);
  const context = await browser.newContext({ storageState: storageStateOf('l1') });
  const page = await context.newPage();
  for (const width of [360, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/ru/agent/kb/tasks');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мои задачи');
    await expect(page.locator('section[data-group="drafts"]').locator(`[data-task="${number}"]`)).toBeVisible();
    expect(await fits(page), `tasks ${width}`).toBe(true);
    await axe(page);
    await page.goto(`/ru/agent/kb/review/${number}`);
    await expect(page.getByTestId('kb-flow-bar')).toBeVisible();
    expect(await fits(page), `review ${width}`).toBe(true);
    await axe(page);
    await page.goto(`/ru/agent/solutions/${number}`);
    await expect(page.getByTestId('kb-flow-bar')).toBeVisible();
    await expect(page.getByTestId('save-status')).toBeVisible();
    expect(await fits(page), `editor ${width}`).toBe(true);
    await axe(page);
    await page.goto('/ru/agent/kb?verify=1');
    await expect(page.getByLabel('Требуют проверки')).toBeChecked();
    expect(await fits(page), `list ${width}`).toBe(true);
    await axe(page);
  }
  await context.close();
});

test('manager changes the approval policy of a space with a fresh sign-in', async ({ page }) => {
  const code = `e2e_${tag()}`;
  const [space] = await dbRows<{ space_id: string }>(`insert into hdk_spaces (code, max_audience, position) values ($1, 'internal', 900) returning space_id`, [code]);
  await dbRows(`insert into hdk_space_translations (space_id, locale, name) values ($1, 'ru', $2)`, [space!.space_id, `Пространство ${code}`]);
  try {
    await signInStaff(page, staffAccount('admin'));
    await page.goto(`/ru/agent/kb/spaces/${code}`);
    const form = page.getByTestId('space-policy');
    // План HDK3, У9: один из трёх вариантов вместо шагов и ролей; подробности закрыты.
    await expect(form.getByRole('radio', { name: 'Без проверки' })).toBeChecked();
    await expect(form.getByLabel('Шагов проверки')).toBeHidden();
    await form.getByRole('radio', { name: 'Две проверки' }).check();
    await form.getByLabel('Присылать письма о согласовании').check();
    // Задача 3 (решение 0211): новое пространство закрыто AI-сотруднику, срок актуальности 180 суток.
    await expect(form.getByLabel('Открыто AI-сотруднику')).not.toBeChecked();
    await form.getByLabel('Открыто AI-сотруднику').check();
    await expect(form.getByLabel('Срок актуальности статей, суток')).toHaveValue('180');
    await form.getByLabel('Срок актуальности статей, суток').fill('90');
    await form.getByRole('button', { name: 'Сохранить правило' }).click();
    const notice = form.locator('[data-focus-notice]');
    await expect(notice).toContainText('Правило согласования сохранено');
    await expect(notice).toBeFocused();
    const [row] = await dbRows<{ approval_policy: unknown; ai_visible: boolean; review_period_days: number }>(
      `select approval_policy, ai_visible, review_period_days from hdk_spaces where code = $1`,
      [code],
    );
    expect(row).toEqual({ approval_policy: { steps: 2, self_publish: false, final_roles: ['care'], notify_email: true }, ai_visible: true, review_period_days: 90 });
    // Своя строка журнала на каждую изменённую настройку (задача 3 заменила kb.space_updated на kb.policy_changed).
    const audit = await dbRows<{ action: string }>(`select action from hdc_audit_log where object_id = $1 and action like 'kb.%' order by action`, [space!.space_id]);
    expect(audit.map((r) => r.action)).toEqual(['kb.ai_visibility_changed', 'kb.policy_changed', 'kb.review_period_changed']);
    // Форма показывает сохранённое; страница не шире экрана на телефоне.
    await expect(form.getByRole('radio', { name: 'Две проверки' })).toBeChecked();
    await expect(form.getByLabel('Срок актуальности статей, суток')).toHaveValue('90');
    await page.setViewportSize({ width: 360, height: 800 });
    expect(await fits(page)).toBe(true);
    await axe(page);
  } finally {
    await dbRows(`delete from hdk_space_translations where space_id = $1`, [space!.space_id]);
    await dbRows(`delete from hdk_space_members where space_id = $1`, [space!.space_id]);
    await dbRows(`delete from hdk_spaces where space_id = $1`, [space!.space_id]);
  }
});

/** Черновик первой линии, утверждённый второй линией на странице рецензии (один шаг правила пространства). */
async function approvedDraft(browser: Browser, title: string): Promise<number> {
  const number = await writeDraft(browser, title);
  const [l2User] = await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [staffAccount('l2').email]);
  const authorContext = await browser.newContext({ storageState: storageStateOf('l1') });
  const author = await authorContext.newPage();
  await author.goto(`/ru/agent/kb/review/${number}`);
  await author.getByTestId('kb-flow-bar').getByLabel('Рецензент').selectOption(l2User!.id);
  await author.getByTestId('kb-flow-bar').getByRole('button', { name: 'На проверку' }).click();
  await expect(main(author).locator('[data-focus-notice]')).toContainText('Статья отправлена на проверку');
  await authorContext.close();
  const reviewerContext = await browser.newContext({ storageState: storageStateOf('l2') });
  const reviewer = await reviewerContext.newPage();
  await reviewer.goto(`/ru/agent/kb/review/${number}`);
  await reviewer.getByTestId('review-decision').getByRole('button', { name: 'Утвердить' }).click();
  await expect(main(reviewer).locator('[data-focus-notice]')).toContainText('Шаг утверждён');
  await expect(reviewer.getByTestId('kb-flow-bar')).toHaveAttribute('data-state', 'approved');
  await reviewerContext.close();
  return number;
}

const publishedCount = async (number: number) => (await dbRows<{ n: number }>(`select count(*)::int as n from hdk_published where article_number = $1`, [number]))[0]?.n;

/** Время через три дня в 10:30 по Ташкенту: значение поля datetime-local и тот же момент. */
function threeDaysAhead(): { field: string; at: Date } {
  const day = new Date(Date.now() + 3 * 24 * 3600_000 + 5 * 3600_000).toISOString().slice(0, 10);
  return { field: `${day}T10:30`, at: new Date(`${day}T10:30:00+05:00`) };
}

test('publisher types a date on the review page: the mode switches to "by date" and the notice names the time', async ({ browser }) => {
  // Проверка K1-K2, F1: дата не отбрасывается молча, если радиокнопка осталась на "Сразу".
  const number = await approvedDraft(browser, `Публикация по дате ${tag()}`);
  const context = await browser.newContext({ storageState: storageStateOf('l2') });
  const page = await context.newPage();
  await page.goto(`/ru/agent/kb/review/${number}`);
  const flow = page.getByTestId('kb-flow-bar');
  await expect(flow.getByLabel('Сразу')).toBeChecked();
  const { field, at } = threeDaysAhead();
  await flow.getByLabel('Дата и время по Ташкенту').fill(field);
  await expect(flow.getByLabel('По дате')).toBeChecked();
  await flow.getByRole('button', { name: 'Опубликовать' }).click();
  const notice = main(page).locator('[data-focus-notice]');
  await expect(notice).toContainText(`Публикация назначена на ${formatDateTime(at, 'ru')}`);
  await expect(flow).toHaveAttribute('data-state', 'scheduled');
  expect(await publishedCount(number)).toBe(0);
  // План HDK3, Ж1: дату можно отменить, версия снова утверждённая.
  await flow.getByRole('button', { name: 'Отменить дату' }).click();
  await expect(notice).toContainText('Публикация по дате отменена.');
  await expect(flow).toHaveAttribute('data-state', 'approved');
  await context.close();
});

test('publisher publishes the approved version from the flow bar in the editor', async ({ browser }) => {
  const number = await approvedDraft(browser, `Публикация утверждённой ${tag()}`);
  const context = await browser.newContext({ storageState: storageStateOf('l2') });
  const page = await context.newPage();
  await page.goto(`/ru/agent/solutions/${number}`);
  const flow = page.getByTestId('kb-flow-bar');
  await expect(flow).toHaveAttribute('data-state', 'approved');
  const { field } = threeDaysAhead();
  // Дата введена и снята выбором "Сразу": уходит публикация сейчас, поле даты пустое.
  await flow.getByLabel('Дата и время по Ташкенту').fill(field);
  await flow.getByLabel('Сразу').check();
  await expect(flow.getByLabel('Дата и время по Ташкенту')).toHaveValue('');
  await flow.getByRole('button', { name: 'Опубликовать' }).click();
  await expect(main(page).locator('[data-focus-notice]')).toContainText('Статья опубликована');
  await expect(page).toHaveURL(new RegExp(`/ru/agent/solutions/${number}\\?locale=ru$`));
  expect(await publishedCount(number)).toBe(1);
  await context.close();
});

test('publisher schedules the approved version from the flow bar in the editor', async ({ browser }) => {
  const number = await approvedDraft(browser, `Отложенная из редактора ${tag()}`);
  const context = await browser.newContext({ storageState: storageStateOf('l2') });
  const page = await context.newPage();
  await page.goto(`/ru/agent/solutions/${number}`);
  const flow = page.getByTestId('kb-flow-bar');
  const { field, at } = threeDaysAhead();
  await flow.getByLabel('Дата и время по Ташкенту').fill(field);
  await flow.getByRole('button', { name: 'Опубликовать' }).click();
  await expect(main(page).locator('[data-focus-notice]')).toContainText(`Публикация назначена на ${formatDateTime(at, 'ru')}`);
  const [row] = await dbRows<{ state: string; at: Date }>(
    `select state, scheduled_at as at from hdk_article_versions where article_id = (select article_id from hdk_articles where number = $1) and locale = 'ru' order by number desc limit 1`,
    [number],
  );
  expect(row?.state).toBe('scheduled');
  expect(new Date(row!.at).getTime()).toBe(at.getTime());
  expect(await publishedCount(number)).toBe(0);
  await context.close();
});

test('"Reject version" asks for confirmation before rejecting', async ({ browser }) => {
  // Проверка K1-K2, F12: отказ необратим, одно нажатие ничего не меняет.
  const number = await writeDraft(browser, `Отклонение с подтверждением ${tag()}`);
  const context = await browser.newContext({ storageState: storageStateOf('l1') });
  const page = await context.newPage();
  await page.goto(`/ru/agent/kb/review/${number}`);
  const flow = page.getByTestId('kb-flow-bar');
  await flow.getByRole('button', { name: 'Отклонить версию' }).click();
  const confirm = flow.getByTestId('confirm-submit');
  await expect(confirm).toContainText('Отклонить версию 1?');
  await expect(flow).toHaveAttribute('data-state', 'draft');
  await confirm.getByRole('button', { name: 'Отмена' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(flow.getByRole('button', { name: 'Отклонить версию' })).toBeFocused();
  await flow.getByRole('button', { name: 'Отклонить версию' }).click();
  await flow.getByTestId('confirm-submit').getByRole('button', { name: 'Отклонить', exact: true }).click();
  await expect(main(page).locator('[data-focus-notice]')).toContainText('Версия отклонена');
  const [row] = await dbRows<{ state: string }>(`select state from hdk_article_versions where article_id = (select article_id from hdk_articles where number = $1) and locale = 'ru'`, [number]);
  expect(row?.state).toBe('rejected');
  await context.close();
});

test('"On review" right after typing waits for the save and sends the last text', async ({ browser }) => {
  // Проверка K1-K2, F3 (M1) и F4: пока последняя правка не сохранена, отправить нельзя, причина названа.
  const number = await writeDraft(browser, `Отправка сразу после ввода ${tag()}`);
  const [l2User] = await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [staffAccount('l2').email]);
  const context = await browser.newContext({ storageState: storageStateOf('l1') });
  const page = await context.newPage();
  await page.goto(`/ru/agent/solutions/${number}`);
  const flow = page.getByTestId('kb-flow-bar');
  await flow.getByLabel('Рецензент').selectOption(l2User!.id);
  await page.locator('.doc-editor .node-step p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' ПОСЛЕДНЯЯ ПРАВКА');
  const submit = flow.getByRole('button', { name: 'На проверку' });
  await expect(submit).toBeDisabled();
  await expect(flow).toContainText('Сохраняем последнюю правку');
  await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(main(page).locator('[data-focus-notice]')).toContainText('Статья отправлена на проверку');
  const [row] = await dbRows<{ state: string; doc: unknown }>(
    `select state, doc from hdk_article_versions where article_id = (select article_id from hdk_articles where number = $1) and locale = 'ru'`,
    [number],
  );
  expect(row?.state).toBe('in_review');
  expect(JSON.stringify(row?.doc)).toContain('ПОСЛЕДНЯЯ ПРАВКА');
  await context.close();
});

test('a translation draft has no "On review": the flow bar only rejects the version', async ({ browser }) => {
  // Решение 0567, пункт 2 (план HDK2, Б14): перевод не уходит "На проверку", кнопки и выбора рецензента у него нет.
  // Раньше тест вёл перевод на рецензию и открывал её из колокольчика (проверка K1-K2, F10); отказ сервера проверяет
  // интеграционный тест kb-translations.
  // Четыре ожидания автосохранения (черновик, публикация, перевод, итог) с шагом 5 секунд: в полном прогоне и в
  // отдельном 09.12.2026 тест выходил за предел 30 с на итоге перевода, запас как у соседнего теста (решение 0222).
  test.setTimeout(90_000);
  const number = await writeDraft(browser, `Перевод на рецензию ${tag()}`);
  await releaseLock(number);
  const publisherContext = await browser.newContext({ storageState: storageStateOf('l2') });
  const publisher = await publisherContext.newPage();
  await publisher.goto(`/ru/agent/solutions/${number}`);
  await publisher.getByTestId('solution-review').getByRole('button', { name: 'Опубликовать' }).click();
  await expect(publisher.getByText('Решение опубликовано.')).toBeVisible({ timeout: 15_000 });
  const authorContext = await browser.newContext({ storageState: storageStateOf('l1') });
  const author = await authorContext.newPage();
  await author.goto(`/ru/agent/solutions/${number}?locale=uz`);
  await author.getByRole('button', { name: 'Перевести самому' }).click();
  await expect(author.locator('.doc-editor')).toBeVisible();
  await author.locator('.doc-editor > p').first().click();
  await author.keyboard.press('End');
  await author.keyboard.type(' (uz)');
  await expect(author.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  await fillSummary(author, number, 'Qoldiq hujjat o\'tkazilganda hisobdan chiqmaydi.', 'uz');
  const flow = author.getByTestId('kb-flow-bar');
  await expect(flow).toHaveAttribute('data-state', 'draft');
  await expect(flow.getByRole('button', { name: 'На проверку' })).toHaveCount(0);
  await expect(flow.getByLabel('Рецензент')).toHaveCount(0);
  await expect(flow).toContainText('Отклонить версию');
  const reviews = await dbRows(
    `select 1 from hdk_reviews r join hdk_article_versions v on v.version_id = r.version_id join hdk_articles a on a.article_id = v.article_id where a.number = $1 and v.locale = 'uz'`,
    [number],
  );
  expect(reviews).toHaveLength(0);
  await authorContext.close();
  await publisherContext.close();
});

test('the client page names an article link the client cannot open "Article unavailable"', async ({ browser }) => {
  // Пять ожиданий автосохранения (два черновика по два и правка публикующего, шаг автосохранения 5 секунд): в девяти
  // прогонах тест шёл 27,6-30,0 с при пределе 30 с и под нагрузкой выходил за предел на публикации (решение 0222).
  test.setTimeout(90_000);
  const hidden = await writeDraft(browser, `Скрытая статья ${tag()}`);
  const title = `Статья со ссылкой ${tag()}`;
  const number = await writeDraft(browser, title);
  await releaseLock(number);
  const context = await browser.newContext({ storageState: storageStateOf('l2') });
  const page = await context.newPage();
  page.on('dialog', (dialog) => void dialog.accept(String(hidden)));
  await page.goto(`/ru/agent/solutions/${number}`);
  // Новый пустой абзац после симптома: команда "/" вставляет блок в него.
  await page.locator('.doc-editor > p', { hasText: 'Остаток не списывается' }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/ссылка на статью');
  // Enter только после того, как список команды отобрал пункт: под нагрузкой полного прогона Enter уходил раньше,
  // и вместо блока ссылки в абзаце оставался текст команды.
  const menu = page.getByRole('listbox', { name: 'Вставить блок' });
  await expect(menu.getByRole('option', { selected: true })).toHaveAttribute('data-key', 'articleLink');
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(page.locator('.doc-editor [data-article-link]')).toHaveCount(1);
  await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  await page.getByTestId('solution-review').getByRole('button', { name: 'Опубликовать' }).click();
  await expect(page.getByText('Решение опубликовано.')).toBeVisible({ timeout: 15_000 });
  await context.close();
  const client = await browser.newContext({ storageState: CLIENT_STATE });
  const clientPage = await client.newPage();
  await clientPage.goto(`/ru/help/a/${number}`);
  const article = clientPage.getByTestId('solution-page');
  await expect(article).toContainText('Статья недоступна');
  await expect(article).not.toContainText('Скрытая статья');
  await expect(article.locator(`a[href*="/help/a/${hidden}"]`)).toHaveCount(0);
  await client.close();
});
