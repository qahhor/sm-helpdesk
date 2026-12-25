import { expect, test } from '@playwright/test';
import { dropKbSections, kbArticle, kbSection, runMark, step } from './helpers/kb-reader';
import { openArticleTab } from './helpers/kb';
import { signInStaff, staffAccount } from './helpers/staff';

// План HDK3, исправления: привязка ошибки к решению. Отказ не стирает набранное и стоит у поля, отвязка спрашивает.

test('отказ в привязке оставляет введённое, отвязка подтверждается', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'достаточно одной ширины');
  const mark = runMark();
  const section = await kbSection('internal', { ru: `Ошибки ${mark}` });
  try {
    const make = (title: string) => kbArticle({ title: `${title} ${mark}`, section, space: 'internal', audience: 'internal', blocks: [step('Проверьте')] });
    const [first, second] = [await make('Первая'), await make('Вторая')];
    const text = `Не удалось провести документ ${mark}`;
    await signInStaff(page, staffAccount('l2'));
    const panel = page.getByTestId('solution-signatures');
    const open = async (number: number) => {
      await page.goto(`/ru/agent/solutions/${number}`);
      if (!(await panel.isVisible())) await openArticleTab(page, 'Связи');
    };
    await open(first.number);
    // Пустая форма: причина у поля.
    await panel.getByRole('button', { name: 'Добавить', exact: true }).click();
    await expect(panel.getByRole('alert')).toHaveText('Введите код или текст ошибки.');
    await panel.getByLabel('Текст ошибки').fill(text);
    await panel.getByRole('button', { name: 'Добавить', exact: true }).click();
    await expect(panel).toContainText('Сигнатура привязана к решению.');

    await open(second.number);
    await panel.getByLabel('Код ошибки, если есть').fill('');
    await panel.getByLabel('Текст ошибки').fill(text);
    await panel.getByRole('button', { name: 'Добавить', exact: true }).click();
    await expect(panel.getByRole('alert')).toContainText(`решению ${first.number}`);
    await expect(panel.getByLabel('Текст ошибки')).toHaveValue(text);
    await expect(panel.getByLabel('Текст ошибки')).toHaveAttribute('aria-invalid', 'true');

    await open(first.number);
    await panel.getByRole('button', { name: /Отвязать сигнатуру/ }).click();
    await expect(panel.locator('[data-signature]')).toHaveCount(1);
    await panel.getByRole('button', { name: 'Отвязать', exact: true }).click();
    await expect(panel).toContainText('Сигнатура отвязана.');
    await expect(panel.locator('[data-signature]')).toHaveCount(0);
  } finally {
    await dropKbSections([section]);
  }
});
