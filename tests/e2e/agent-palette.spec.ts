import { expect, test } from '@playwright/test';
import { keysReady, noSideScroll } from './helpers/agent-workplace';
import { storageStateOf } from './helpers/staff';

test.use({ storageState: storageStateOf('l1') });

test('IME, быстрый ввод и запоздавший ответ не подменяют результат в другой вкладке', async ({ page, context }) => {
  const second = await context.newPage();
  const sent: string[] = [];
  const hold = Promise.withResolvers<void>();
  const late = Promise.withResolvers<void>();
  await page.route('**/api/agent/palette', async route => {
    const { q } = route.request().postDataJSON();
    sent.push(q);
    if (q === 'касса') await hold.promise;
    await route.fulfill({ json: { groups: [{ kind: 'people', partial: true,
      items: [{ label: q, href: '/agent/organizations/1/members/1', rank: 0 }] }] } });
    if (q === 'касса') late.resolve();
  });
  await second.goto('/ru/agent');
  await keysReady(second);
  await second.keyboard.press('Control+k');
  const other = second.getByRole('dialog').getByRole('combobox');
  await other.fill('ок');
  await page.goto('/ru/agent');
  await keysReady(page);
  await page.keyboard.press('F2');
  const dialog = page.getByRole('dialog');
  const field = dialog.getByRole('combobox');
  await field.dispatchEvent('compositionstart');
  await field.fill('черновик');
  await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(dialog).toBeVisible();
  await field.fill('касса');
  await field.dispatchEvent('compositionend');
  await expect.poll(() => sent).toEqual(['касса']);
  try {
    await field.fill('тов');
    await field.fill('товар');
    await expect(dialog.getByRole('option', { name: 'товар', exact: true })).toBeVisible();
    await expect(dialog.getByRole('status')).toContainText('Неполные результаты: Люди');
    expect(sent).toEqual(['касса', 'товар']);
  } finally {
    hold.resolve();
  }
  await late.promise;
  await expect(dialog.getByRole('option', { name: 'касса', exact: true })).toHaveCount(0);
  await expect(field).toHaveValue('товар');
  await expect(other).toHaveValue('ок');
  await second.close();
});

test('Без исправлений заново ищет за первой пятёркой и сбрасывает продолжение', async ({ page }) => {
  const calls: { original?: boolean; page?: { kind: string; after?: string } }[] = [];
  await page.route('**/api/agent/palette', route => {
    const body = route.request().postDataJSON();
    calls.push(body);
    const items = body.original
      ? [{ label: 'rfccf', href: '/agent/organizations/6', rank: 0 }]
      : Array.from({ length: 5 }, (_, i) => ({ label: 'Касса ' + i, href: '/agent/organizations/' + i, rank: 4 }));
    return route.fulfill({ json: { groups: [{ kind: 'organizations', items,
      more: !body.page, next: body.page && !body.page.after ? 'cursor' : undefined }] } });
  });
  await page.goto('/ru/agent');
  await keysReady(page);
  await page.keyboard.press('F2');
  const dialog = page.getByRole('dialog');
  const field = dialog.getByRole('combobox');
  await field.fill('rfccf');
  await expect(dialog.getByRole('option', { name: /Касса/ })).toHaveCount(5);
  await dialog.getByRole('option', { name: 'Показать все' }).click();
  await dialog.getByRole('button', { name: 'Дальше' }).click();
  await expect(dialog.getByRole('button', { name: 'Назад' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Без исправлений' }).click();
  await expect(dialog.getByRole('option', { name: 'rfccf' })).toBeVisible();
  await expect(dialog.getByRole('option', { name: /Касса/ })).toHaveCount(0);
  expect(calls.at(-1)).toMatchObject({ original: true, page: { kind: 'organizations' } });
  expect(calls.at(-1)?.page?.after).toBeUndefined();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('rfccf');
  await dialog.getByRole('button', { name: 'С исправлениями' }).click();
  await expect(dialog.getByRole('option', { name: /Касса/ })).toHaveCount(5);
});

test('частичная прямая выдача обращений разделяет продолжение и переход в очередь', async ({ page }) => {
  await page.route('**/api/agent/palette', route => {
    const { original, page: expanded } = route.request().postDataJSON();
    const items = Array.from({ length: expanded ? 6 : 5 }, (_, i) => ({
      label: (original ? 'rfccf ' : 'Касса ') + i, href: '/agent/tickets/SUP-' + (1000 + i), rank: original ? 0 : 4,
    }));
    return route.fulfill({ json: { groups: [{ kind: 'tickets', items, partial: original, more: !expanded }] } });
  });
  await page.goto('/ru/agent');
  await keysReady(page);
  await page.keyboard.press('F2');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox').fill('rfccf');
  await dialog.getByRole('button', { name: 'Без исправлений' }).click();
  await expect(dialog.getByRole('status')).toContainText('Неполные результаты');
  await dialog.getByRole('option', { name: 'Показать все' }).click();
  await expect(dialog.getByRole('option', { name: 'rfccf 5' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Открыть все обращения без фильтров' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/queues\?queue=all$/);
});

test('F2, поиск организации и переход с клавиатуры на языке сотрудника', async ({ page }) => {
  await page.goto('/en/agent');
  await keysReady(page);
  await page.keyboard.press('F2');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const field = palette.getByRole('combobox');
  await expect(field).toBeFocused();
  await field.evaluate(input => input.addEventListener('input', () => {
    const start = performance.now();
    const check = () => {
      const option = document.querySelector('#palette-list [aria-label="Organizations"] [role="option"]');
      if (option?.getClientRects().length && option.textContent?.includes('ACME Trade')) {
        performance.measure('srch1-palette', { start });
      } else if (performance.now() - start < 10000) requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  }, { once: true }));
  await field.fill('ACME Trade');
  const org = palette.getByRole('group', { name: 'Organizations' }).getByRole('option', { name: /ACME Trade/ }).first();
  await expect(org).toBeVisible();
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName('srch1-palette').length)).toBe(1);
  const elapsed = await page.evaluate(() => performance.getEntriesByName('srch1-palette')[0]!.duration);
  test.info().annotations.push({ type: 'srch1-palette-ms', description: String(Math.round(elapsed)) });
  expect(await noSideScroll(page)).toBe(true);
  await field.press('ArrowDown');
  await field.press('ArrowUp');
  await expect(org).toHaveAttribute('aria-selected', 'true');
  await field.press('Enter');
  await expect(page).toHaveURL(/\/en\/agent\/organizations\/[\da-f-]+$/);
});

test('отказ, повтор и Escape возвращают фокус на инициатор', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  let calls = 0;
  await page.route('**/api/agent/palette', route => {
    calls++;
    if (calls === 1) return route.fulfill({ status: 429 });
    return route.fulfill({ json: { groups: [
      { kind: 'articles', unavailable: true, items: [] },
      { kind: 'organizations', items: [{ label: 'Проверка', href: '/agent/organizations/1' }] },
    ] } });
  });
  await page.goto('/ru/agent');
  await keysReady(page);
  const button = page.getByRole('banner').getByRole('button', { name: 'Поиск и команды' });
  await button.focus();
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Палитра команд' });
  const input = palette.getByRole('combobox');
  await input.fill('Проверка');
  await expect(palette.getByRole('status')).toContainText('Повторите позже');
  await palette.getByRole('button', { name: 'Повторить' }).click();
  await expect(input).toHaveValue('Проверка');
  await expect(palette.getByRole('status')).toContainText('Статьи');
  await expect(palette.getByRole('option', { name: /Проверка/ }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  await expect(button).toBeFocused();
});
