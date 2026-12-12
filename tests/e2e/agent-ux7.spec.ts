import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';

// Рабочее место, UX7-г (аудит удобства 06.12.2026, П4; решения 0291, 0319, 0320): заготовка загрузки строк очереди
// под границей Suspense вместо loading.tsx. Заготовка видна только при смене списка; смена ?open= (обращение рядом) её
// не показывает и строки не пересоздаёт. У страницы обращения заготовки нет (с ней действия сервера с перенаправлением
// и переходы снова не доходили до конца); тесты страницы обращения держат поведение, которое должно остаться при любой
// будущей версии заготовки (решение 0319, "Что не сделано и почему").

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место проверяется на компьютере');
});
test.use({ storageState: storageStateOf('l1') });

const main = (page: Page) => page.getByRole('main');
const keysReady = (page: Page) => expect(page.locator('html[data-hotkeys="ready"]')).toHaveCount(1);

/** Следит, появлялась ли заготовка с этим именем (data-skeleton) с момента вызова. */
async function watchSkeleton(page: Page, name: string): Promise<() => Promise<boolean>> {
  await page.evaluate((selector) => {
    const flag = window as unknown as { __skeletonSeen?: boolean };
    flag.__skeletonSeen = document.querySelector(selector) !== null;
    new MutationObserver(() => {
      if (document.querySelector(selector)) flag.__skeletonSeen = true;
    }).observe(document.body, { childList: true, subtree: true });
  }, `[data-skeleton="${name}"]`);
  return () => page.evaluate(() => (window as unknown as { __skeletonSeen?: boolean }).__skeletonSeen === true);
}

test('очередь на широком экране: стрелки держат фокус строки, рядом соседнее обращение, список не перезагружается', async ({ page, browser }) => {
  const stamp = `Заготовка ${Date.now()}`;
  const first = await createClientTicket(browser, `${stamp} одно`);
  const second = await createClientTicket(browser, `${stamp} другое`);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`/ru/agent/queues?queue=all&sort=updated&q=${encodeURIComponent(stamp)}`);
  await keysReady(page);
  const pane = page.getByRole('complementary', { name: 'Обращение рядом со списком' });
  await expect(pane).toHaveCount(0);
  const listSkeleton = await watchSkeleton(page, 'queue-list');

  await page.keyboard.press('ArrowDown');
  await expect(pane).toContainText(`SUP-${second}`);
  await expect(main(page).locator(`tr[data-number="${second}"] [data-row-link]`)).toBeFocused();
  await expect(main(page).locator(`tr[data-number="${second}"]`)).toHaveAttribute('data-selected', '');

  await page.keyboard.press('ArrowDown');
  await expect(pane).toContainText(`SUP-${first}`);
  await expect(main(page).locator(`tr[data-number="${first}"] [data-row-link]`)).toBeFocused();

  // Нажатие на строку открывает её рядом, фокус клавиатуры и строки на месте.
  await main(page).locator(`tr[data-number="${second}"] td`).nth(2).click();
  await expect(pane).toContainText(`SUP-${second}`);
  await page.keyboard.press('ArrowUp');
  await expect(main(page).locator(`tr[data-number="${second}"] [data-row-link]`)).toBeFocused();

  // Смена ?open= меняет только панель: строки списка не уходили в заготовку.
  expect(await listSkeleton()).toBe(false);
  await keysReady(page);
});

test('действие на странице обращения возвращает на ту же страницу: текст ответа и итог на месте', async ({ page, browser }) => {
  const number = await createClientTicket(browser, 'Заготовка: действие');
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  const composer = main(page).getByRole('form', { name: 'Ответ по обращению' });
  await expect(composer).toHaveAttribute('data-ready', '');
  await keysReady(page);
  await composer.getByLabel('Текст ответа').fill('Проверяем остатки по складу');
  // Черновик сохранён: поле вернёт текст, даже если форма пересоздастся по новой версии обращения.
  await expect(composer.getByText('Черновик сохранён')).toBeVisible();

  await main(page).getByRole('button', { name: 'Взять себе' }).click();
  await expect(main(page).getByRole('status').filter({ hasText: 'Обращение у вас' })).toBeVisible();
  // Итог на той же странице без перехода (решение 0321): адрес не меняется.
  await expect(page).toHaveURL(new RegExp(`/ru/agent/tickets/SUP-${number}(\\?|$)`));
  expect(new URL(page.url()).searchParams.get('done')).toBeNull();
  await expect(main(page).getByLabel('Текст ответа')).toHaveValue('Проверяем остатки по складу');

  // Клавиши страницы работают сразу после отметки готовности.
  await keysReady(page);
  // После действия страница обновляется потоком: клавиша нажимается повторно, пока обработчики не встали на место.
  await expect(async () => {
    await main(page).getByRole('heading', { level: 1 }).click();
    await page.keyboard.press('r');
    await expect(main(page).getByLabel('Текст ответа')).toBeFocused({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
});

test('переход к похожему обращению показывает новое обращение, клавиши готовы после перехода', async ({ page, browser }) => {
  const older = await createClientTicket(browser, 'Заготовка: похожее раньше');
  const current = await createClientTicket(browser, 'Заготовка: похожее сейчас');
  const signature = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  await dbRows(`update hdt_tickets set error_signature = $1 where number = any($2)`, [signature, [older, current]]);

  await page.goto(`/ru/agent/tickets/SUP-${current}`);
  await keysReady(page);
  const row = page.getByTestId('similar-tickets').getByRole('listitem').filter({ hasText: `SUP-${older}` });
  await row.getByRole('link', { name: `SUP-${older}`, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/ru/agent/tickets/SUP-${older}$`));
  await expect(main(page).getByRole('heading', { level: 1 })).toContainText(`SUP-${older}`);
  await expect(page.getByTestId('similar-tickets').getByRole('link', { name: `SUP-${current}`, exact: true })).toBeVisible();
  // У нового обращения своё поле ответа и свои клавиши.
  await keysReady(page);
  await page.keyboard.press('r');
  await expect(main(page).getByLabel('Текст ответа')).toBeFocused();
  await expect(main(page).getByLabel('Текст ответа')).toHaveValue('');
});

test('из очереди в обращение и обратно: клавиши страницы действуют после отметки готовности', async ({ page, browser }) => {
  const number = await createClientTicket(browser, 'Заготовка: из очереди');
  await page.goto(`/ru/agent/queues?queue=all&q=SUP-${number}`);
  await keysReady(page);
  await page.keyboard.press('ArrowDown');
  await expect(main(page).locator(`tr[data-number="${number}"] [data-row-link]`)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/ru/agent/tickets/SUP-${number}\\?queue=all`));
  await keysReady(page);
  await page.keyboard.press('r');
  await expect(main(page).getByLabel('Текст ответа')).toBeFocused();

  // Назад в очередь по пути над заголовком: строки на месте, стрелка ставит фокус в строку.
  await main(page).getByRole('navigation', { name: 'Путь' }).getByRole('link', { name: 'Очереди' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/queues\?/);
  await expect(main(page).locator(`tr[data-number="${number}"]`)).toBeVisible();
  await keysReady(page);
  await page.keyboard.press('ArrowDown');
  await expect(main(page).locator(`tr[data-number="${number}"] [data-row-link]`)).toBeFocused();
});
