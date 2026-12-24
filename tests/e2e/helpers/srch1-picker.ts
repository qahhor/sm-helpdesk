import { expect, type Locator } from '@playwright/test';

type Selection = {
  saved?: (id: string) => Promise<void>;
  // В зависимых формах сброс проверяется внешним действием, например сменой модуля.
  keep?: boolean;
  // Привязки передают код из состояния строки, без атрибута name.
  rowState?: boolean;
};

export async function pickBeyondFirstPage(field: Locator, value: string, label: string, excluded: string, { saved, keep, rowState }: Selection = {}) {
  await expect(field).toBeVisible();
  await expect(field.locator('option').filter({ hasText: excluded })).toHaveCount(0);
  const before = await field.inputValue();
  const open = field.locator('..').getByRole('button', { name: 'Быстрый подбор' });
  const dialog = field.page().getByRole('dialog', { name: 'Быстрый подбор' });
  const input = dialog.getByRole('combobox');
  const options = dialog.getByRole('option');
  await open.click();
  await expect(options).toHaveCount(40);
  await expect(options.filter({ hasText: label })).toHaveCount(0);
  await input.fill(excluded);
  await expect(options).toHaveCount(0);
  await input.fill(label);
  await expect(options).toHaveCount(1);
  await expect(options).toContainText(label);
  await expect(field).toHaveValue(before);
  await input.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(field).toHaveValue(value);
  await expect(field.locator('option:checked')).toContainText(label);
  if (!rowState) expect(await field.evaluate((select: HTMLSelectElement) => new FormData(select.form!).get(select.name))).toBe(value);
  await saved?.(value);
  await open.click();
  await expect(input).toHaveValue('');
  await input.press('Escape');
  await expect(field).toHaveValue(value);
  if (keep) return;
  await field.selectOption(before);
  await expect(field).toHaveValue(before);
  await saved?.(before);
}
