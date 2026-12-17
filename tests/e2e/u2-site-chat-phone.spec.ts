import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';

// Веха U2, шаг U2-8 (docs/archive/plans/U2.md): окно чата на сайте по холсту на телефоне 360 px. Шапка с Тезом сверху, поле
// ввода и "Нужен сотрудник" закреплены внизу и не уходят за край экрана, сколько бы реплик ни было (находка Н1
// решения 0402), последняя реплика видна над полем.

const letters = () => Array.from({ length: 10 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('');

test('чат сайта на телефоне: поле ввода закреплено внизу, переписка прокручивается над ним', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'раскладка телефона');
  test.setTimeout(120_000);
  await dbRows(
    `insert into hdh_accounts (kind, name, webhook_key_hash, is_primary) values ('webchat_site', 'Сайт Smartup', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), true)
     on conflict do nothing`,
  );
  await dbRows(`update hdh_accounts set status = 'active' where kind = 'webchat_site' and is_primary`);
  await page.goto('/ru/embed/site-chat');
  await expect(page.locator('header')).toContainText('Чат');
  await page.getByLabel('Как к вам обращаться').fill(`Посетитель ${letters()}`);
  await page.getByLabel('Телефон').fill('+998 90 765 43 21');
  await page.getByRole('button', { name: 'Начать чат' }).click();

  const composer = page.locator('[data-site-chat-composer]');
  const log = page.getByRole('log');
  for (let i = 1; i <= 6; i++) {
    const text = `Вопрос ${i} ${letters()} ${letters()}`;
    await page.getByLabel('Ваш вопрос').fill(text);
    await page.getByRole('button', { name: 'Отправить' }).click();
    await expect(log.getByText(text)).toBeVisible({ timeout: 20_000 });
  }
  const viewport = page.viewportSize()!;
  // Поле, кнопка отправки и "Нужен сотрудник" на экране без прокрутки.
  for (const target of [page.getByLabel('Ваш вопрос'), page.getByRole('button', { name: 'Отправить' }), page.getByTestId('site-chat-need-staff')])
    await expect(target).toBeInViewport();
  const box = await composer.boundingBox();
  expect(box && box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
  // Поле в одну строку рядом с "Отправить", под ним "Нужен сотрудник": переписке остаётся почти весь экран
  // (находка треда UI/UX 13.12, решение 0389 п.17; было около 200 px).
  expect(box?.height ?? 0).toBeLessThanOrEqual(140);
  // Страница длиннее экрана, но вбок не прокручивается.
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeGreaterThan(viewport.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  // Последняя реплика посетителя над полем, а не под ним.
  const last = log.locator('li').filter({ hasText: 'Вопрос 6' });
  await expect(last).toBeInViewport();
  const lastBox = await last.boundingBox();
  expect(lastBox && box && lastBox.y + lastBox.height).toBeLessThanOrEqual((box?.y ?? 0) + 1);
});
