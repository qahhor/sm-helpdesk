import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount } from './helpers/staff';

// Раздел "AI-помощник" настроек (план M5b, задача 1; FR-ADM-09, FR-AI-17). Администратор со свежим входом меняет
// пределы и модели; после смены модели видит просьбу прогнать проверочный набор. Общий переключатель здесь не
// включается: браузерные тесты идут параллельно, и включённый помощник забрал бы новые обращения других тестов.

// Настройки меняет только свежий вход администратора: тест входит сам, без сохранённой сессии.
test.use({ storageState: { cookies: [], origins: [] } });

const main = (page: Page) => page.getByRole('main');

// Настройки AI общие для всей базы браузерных тестов (проверка качества, Q6): тест идёт в одном проекте, а не в трёх
// параллельно, и возвращает значения по умолчанию до и после себя, в том числе при падении посередине.
const AI_SETTINGS = ['ai.models', 'ai.user_daily_limit', 'ai.org_daily_limit', 'ai.min_score', 'ai.monthly_budget_usd', 'ai.cutoff_share', 'ai.triage_enabled', 'ai.triage_fields_off'];
const resetAiSettings = () => dbRows(`delete from hdc_settings where code = any($1)`, [AI_SETTINGS]);

test.beforeEach(async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'общие настройки меняет один проект; три ширины проверяет сам тест');
  await resetAiSettings();
});
test.afterEach(resetAiSettings);

test('администратор задаёт пределы и модели; смена модели просит прогнать набор; доступность и ширина экрана', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/ai');
  await expect(main(page).getByRole('heading', { name: 'Расход за месяц' })).toBeVisible();
  await expect(main(page).getByTestId('ai-spend')).toContainText('Израсходовано');
  // Помощник по умолчанию выключен (решение 4: включает администратор).
  await expect(main(page).getByLabel('Помощник отвечает первым')).not.toBeChecked();

  await main(page).getByLabel('Вызовов в сутки на пользователя').fill('25');
  await main(page).getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(main(page).getByText('Настройки AI сохранены.')).toBeVisible();
  await expect(main(page).getByLabel('Вызовов в сутки на пользователя')).toHaveValue('25');

  // Разделы AI по вкладкам с одной полосой "Сохранить" (решение 0305): модели на своей вкладке.
  await main(page).getByRole('navigation', { name: 'Разделы AI-помощника' }).getByRole('link', { name: 'Модели' }).click();
  await expect(page).toHaveURL(/tab=models/);
  const firstLine = main(page).getByLabel('Ответ первой линии');
  await expect(firstLine).toHaveValue('claude-sonnet-5-5');
  await firstLine.selectOption('claude-opus-5-5');
  await main(page).getByRole('button', { name: 'Сохранить модели' }).click();
  await expect(main(page).getByText('После смены модели прогоните проверочный набор.')).toBeVisible();
  await expect(main(page).getByLabel('Ответ первой линии')).toHaveValue('claude-opus-5-5');

  expect((await new AxeBuilder({ page }).include('main').analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  // Содержимое страницы не шире экрана на телефоне, в узком окне и на ноутбуке.
  for (const width of [360, 1100, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await main(page).evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `ширина ${width}`).toBe(true);
  }
});

test('MR3 П: "Снять" отключение организации спрашивает подтверждение; отмена ничего не меняет', async ({ page }) => {
  const [org] = await dbRows<{ org_id: string; name: string }>(`select org_id, name from hdu_organizations order by name limit 1`);
  if (!org) throw new Error('нет организации');
  const [{ cutoff_id: cutoffId }] = await dbRows<{ cutoff_id: string }>(
    `insert into hda_org_cutoffs (org_id, month, reason) values ($1, date_trunc('month', now() at time zone 'Asia/Tashkent')::date, 'budget_share') returning cutoff_id`,
    [org.org_id],
  );
  try {
    await signInStaff(page, staffAccount('admin'));
    await page.goto('/ru/agent/settings/ai');
    const row = main(page).getByRole('listitem').filter({ hasText: org.name });
    await row.getByRole('button', { name: 'Снять' }).click();
    const dialog = page.getByRole('dialog', { name: 'Снять отключение?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Отмена' }).click();
    await expect(dialog).toBeHidden();
    expect((await dbRows(`select lifted_on from hda_org_cutoffs where cutoff_id = $1`, [cutoffId]))[0]?.lifted_on).toBeNull();

    await row.getByRole('button', { name: 'Снять' }).click();
    await page.getByRole('dialog', { name: 'Снять отключение?' }).getByRole('button', { name: 'Снять отключение' }).click();
    await expect(main(page).getByText('Отключение снято.')).toBeVisible();
    expect((await dbRows(`select lifted_on from hda_org_cutoffs where cutoff_id = $1`, [cutoffId]))[0]?.lifted_on).not.toBeNull();
  } finally {
    await dbRows(`delete from hda_org_cutoffs where cutoff_id = $1`, [cutoffId]);
  }
});
