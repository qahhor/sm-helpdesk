import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signInAsCustom, uniqueSub } from './helpers/client';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';

// Обращение за клиента, UX8-в (аудит удобства 06.12.2026, Р-8; план UX8, решение 7): после звонка известен человек, а не
// организация. Сотрудник первой линии находит организацию по телефону участника, выбирает автора явно (первый участник
// не подставляется, без выбора форма не уходит и говорит об этом у поля) и создаёт обращение без прокрутки на 1366x768:
// главное сверху, остальные поля под "Подробнее". У каждого запуска своя организация с двумя участниками: номер
// принадлежит одному пользователю, а проекты могут идти параллельно.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место проверяется на компьютере');
});

const main = (page: Page) => page.getByRole('main');
const seriousAxe = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);

test('организация по телефону участника, явный выбор автора, обращение без прокрутки', async ({ browser }) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  const tail = String(1_000_000 + Math.floor(Math.random() * 8_999_999));
  const company = String(9_000_000 + Math.floor(Math.random() * 1_000_000));
  const orgName = `Звонок клиента ${company}`;
  const caller = `Звонящий ${stamp}`;
  const colleague = `Коллега ${stamp}`;
  // Два участника одной организации: входом через Smartup, как настоящие клиенты.
  for (const name of [caller, colleague]) {
    const context = await browser.newContext();
    await signInAsCustom(await context.newPage(), { sub: uniqueSub(), name, company_id: company, company_name: orgName });
    await context.close();
  }
  const members = await dbRows<{ user_id: string; org_id: string; name: string }>(
    `select m.user_id, m.org_id, u.name from hdu_memberships m join hdu_organizations o on o.org_id = m.org_id join auth."user" u on u.id = m.user_id
      where o.name = $1`,
    [orgName],
  );
  const callerRow = members.find((m) => m.name === caller);
  expect(callerRow).toBeTruthy();
  // Номер звонящего, как его записал бы сотрудник в карточке организации.
  await dbRows(
    `insert into hdu_contact_identities (user_id, kind, external_id, verified, verified_on, source) values ($1, 'phone', $2, 'linked', now(), 'staff')`,
    [callerRow!.user_id, `+99890${tail}`],
  );

  const context = await browser.newContext({ storageState: storageStateOf('l1'), viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  await page.goto('/ru/agent/tickets/new');
  // Номер набран так, как его продиктовали: с пробелами и дефисами.
  await main(page).getByLabel('Организация или участник').fill(`+998 90 ${tail.slice(0, 3)}-${tail.slice(3, 5)}-${tail.slice(5)}`);
  await main(page).getByRole('button', { name: 'Найти' }).click();
  await main(page).getByRole('list', { name: 'Найденные организации' }).getByRole('link', { name: orgName }).click();
  await expect(main(page)).toContainText(orgName);

  // Автор не подставлен: в списке выбрана пустая строка.
  const author = main(page).getByLabel('От чьего имени');
  await expect(author).toHaveValue('');
  const submit = main(page).getByRole('button', { name: 'Создать обращение' });
  // Главное помещается в первый экран: кнопка видна без прокрутки, поля под "Подробнее" свёрнуты.
  await expect(submit).toBeInViewport({ ratio: 1 });
  await expect(main(page).getByLabel('Приоритет')).toBeHidden();
  expect(await seriousAxe(page)).toEqual([]);

  await main(page).getByLabel('Откуда пришло').selectOption('phone');
  await main(page).getByLabel('Что случилось').fill(`Звонок: не проводится накладная ${stamp}`);
  await submit.click();
  // Без автора форма не уходит: ошибка у поля, связана с ним, фокус на поле.
  await expect(page).toHaveURL(/\/ru\/agent\/tickets\/new\?org=/);
  await expect(author).toHaveAttribute('aria-invalid', 'true');
  await expect(author).toHaveAccessibleDescription('Выберите, от чьего имени обращение.');
  await expect(author).toBeFocused();

  // Поиск по уже загруженному списку участников: остаётся только подходящий.
  await main(page).getByRole('searchbox', { name: 'Поиск участника' }).fill('звонящ');
  await expect(author.locator('option:not([disabled])')).toHaveCount(1);
  await expect(author.locator('option:not([disabled])')).toContainText(caller);
  await author.selectOption(callerRow!.user_id);
  await expect(author).not.toHaveAttribute('aria-invalid', 'true');
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(await seriousAxe(page)).toEqual([]);

  const assignee = main(page).getByLabel('Исполнитель', { exact: true });
  await expect(assignee).toHaveValue('');
  await main(page).getByRole('button', { name: 'Назначить себе' }).click();
  const assigned = await assignee.inputValue();
  expect(assigned).toBeTruthy();
  await submit.click();
  await expect(page).toHaveURL(/\/ru\/agent\/tickets\/SUP-\d+\?done=created/);
  const number = Number(/SUP-(\d+)/.exec(page.url())?.[1]);
  const [ticket] = await dbRows<{ author_id: string; org_id: string; intake_channel: string; assignee_id: string }>(`select author_id, org_id, intake_channel, assignee_id from hdt_tickets where number = $1`, [number]);
  expect(ticket).toEqual({ author_id: callerRow!.user_id, org_id: callerRow!.org_id, intake_channel: 'phone', assignee_id: assigned });
  await context.close();
});

test('поля под "Подробнее" раскрываются и сохраняют значения по умолчанию', async ({ browser }) => {
  const [org] = await dbRows<{ org_id: string }>(`select org_id from hdu_organizations where name = 'ACME Trade' limit 1`);
  const context = await browser.newContext({ storageState: storageStateOf('l1'), viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  await page.goto(`/ru/agent/tickets/new?org=${org!.org_id}`);
  await main(page).getByText('Подробнее', { exact: true }).click();
  await expect(main(page).getByLabel('Тип')).toHaveValue('bug');
  await expect(main(page).getByLabel('Влияние на работу')).toHaveValue('minor');
  await expect(main(page).getByLabel('Приоритет')).toHaveValue('');
  await expect(main(page).getByLabel('Кто видит')).toHaveValue('org');
  await expect(main(page).getByLabel('Язык ответов клиенту')).toHaveValue('ru');
  await main(page).getByLabel('Влияние на работу').selectOption('blocker');
  await expect(main(page).locator('[data-priority="p1"]')).toBeVisible();
  await main(page).getByLabel('Приоритет').selectOption('p2');
  await expect(main(page).locator('[data-priority="p2"]')).toBeVisible();
  await main(page).getByText('Подробнее', { exact: true }).click();
  await main(page).getByRole('button', { name: /Доступ клиента/ }).click();
  await expect(main(page).getByLabel('Кто видит')).toBeFocused();
  await main(page).getByLabel('Кто видит').selectOption('private');
  await expect(main(page).getByRole('button', { name: /Доступ клиента/ })).toContainText('Автор и администраторы организации');
  expect(await seriousAxe(page)).toEqual([]);
  await context.close();
});
