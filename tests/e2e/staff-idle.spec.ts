import { type Browser, expect, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount } from './helpers/staff';
import { chooseImpact } from './helpers/tickets';

// Срок бездействия сотрудника 24 часа (план M9, задача 4, решение 8, решение 0512; ASVS V7.3.1): после простоя страница ведёт на
// вход с возвратом на ту же страницу, черновик ответа после повторного входа на месте. Время на сервере не
// подменить, поэтому простой задаётся в базе: последнее действие сессии больше 24 часов назад.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});

async function clientTicket(browser: Browser, description: string): Promise<number> {
  const context = await browser.newContext({ storageState: CLIENT_STATE });
  const page = await context.newPage();
  await page.goto('/ru/tickets/new');
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  await page.getByLabel('Что случилось?').fill(description);
  await chooseImpact(page);
  await dbRows(`delete from hdc_rate_limits where code like 'ticket-create:user:%'`);
  await page.getByRole('button', { name: 'Отправить обращение' }).click();
  await expect(page).toHaveURL(/\/ru\/tickets\/SUP-\d+/);
  const number = Number(/SUP-(\d+)/.exec(page.url())?.[1]);
  await context.close();
  return number;
}

test('31 минута без действий: вход с возвратом на обращение, черновик на месте', async ({ browser }) => {
  const number = await clientTicket(browser, `Срок бездействия ${Date.now()}`);
  const context = await browser.newContext();
  const page = await context.newPage();
  const account = staffAccount('l1');
  await signInStaff(page, account);
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  const composer = page.getByRole('main').getByRole('form', { name: 'Ответ по обращению' });
  await expect(composer).toHaveAttribute('data-ready', '');
  await composer.getByLabel('Текст ответа').fill('Черновик до перерыва на обед');
  await expect(composer.getByText('Черновик сохранён')).toBeVisible();

  // Простой: последнее действие этой сессии больше 24 часов назад (сессии из файлов .auth не трогаются).
  const cookies = await context.cookies();
  const token = decodeURIComponent(cookies.find((c) => c.name.endsWith('session_token'))?.value ?? '').split('.')[0];
  await dbRows(`update auth.session set "staffActiveAt" = now() - interval '24 hours 1 minute', "secondFactorAt" = now() - interval '25 hours' where token = $1`, [token]);

  await page.reload();
  await expect(page).toHaveURL(/\/ru\/staff\/login\?next=/);
  expect(decodeURIComponent(new URL(page.url()).searchParams.get('next') ?? '')).toBe(`/ru/agent/tickets/SUP-${number}`);
  expect(await dbRows(`select 1 from auth.session where token = $1`, [token])).toEqual([]);

  await signInStaff(page, account, { startAt: page.url() });
  await expect(page).toHaveURL(new RegExp(`/ru/agent/tickets/SUP-${number}$`));
  await expect(page.getByRole('main').getByLabel('Текст ответа')).toHaveValue('Черновик до перерыва на обед');
  await context.close();
});

test('обновление страницы без действия человека отметку активности не шлёт (независимая проверка M9, M1)', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signInStaff(page, staffAccount('l1'));
  // Отметка открытия страницы уходит через SETTLE_MS (1,5 с; план IMP2, решение 3): ждётся сам её ответ, а не затишье
  // сети, иначе поздняя отметка перезаписала бы время ниже.
  const opened = page.waitForResponse((response) => response.url().includes('/api/agent/activity') && response.request().frame().url().includes('/agent/queues'));
  await page.goto('/ru/agent/queues?queue=all');
  const cookies = await context.cookies();
  const token = decodeURIComponent(cookies.find((c) => c.name.endsWith('session_token'))?.value ?? '').split('.')[0];
  // Отметка при открытии страницы ушла (сразу после входа в базу она не пишется: шаг минута); после неё последнее
  // действие сессии 10 минут назад, следующая отметка записалась бы в базу.
  await opened;
  await dbRows(`update auth.session set "staffActiveAt" = now() - interval '10 minutes' where token = $1`, [token]);
  // F7 обновляет список через router.refresh(); нажатие в пределах минуты после отметки новую отметку не шлёт, и
  // перерисовка страницы её тоже не шлёт.
  const refreshed = page.waitForResponse((response) => response.request().headers()['rsc'] === '1');
  await page.keyboard.press('F7');
  await refreshed;
  await page.waitForTimeout(2_000);
  const [row] = await dbRows<{ stale: boolean }>(`select "staffActiveAt" < now() - interval '9 minutes' as stale from auth.session where token = $1`, [token]);
  expect(row?.stale).toBe(true);
  await context.close();
});
