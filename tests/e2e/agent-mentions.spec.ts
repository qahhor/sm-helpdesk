import { expect, test } from '@playwright/test';
import { clientTicket, main, noSideScroll } from './helpers/agent-workplace';
import { storageStateOf } from './helpers/staff';
import { dbRows } from './helpers/db';
import { NOTICE_TIMEOUT, openSettledTicket, ticketAction } from './helpers/ticket-page';

test.use({ storageState: storageStateOf('l1') });

test('SRCH1: тёзки в черновике, отказ после блокировки и одно уведомление после восстановления доступа', async ({ page, browser }, info) => {
  test.setTimeout(90_000);
  const mark = Date.now() + '-' + info.workerIndex;
  const name = 'Камила ' + mark;
  const create = async (role: string) => {
    const [user] = await dbRows<{ id: string }>(`insert into auth."user"(name,email,"emailVerified")
      values($1,$2,true) returning id`, [name, role + mark + '@e2e.invalid']);
    await dbRows('insert into hdu_staff(user_id,role) values ($1,$2)', [user!.id, role]);
    return user!.id;
  };
  await create('care');
  const chosen = await create('product');
  const number = await clientTicket(browser, 'Не отображаются реквизиты при печати накладной. Как их добавить?');
  await openSettledTicket(page, number);
  const form = main(page).locator('form[data-mode][data-ready]');
  const field = form.locator('#composer-body');
  const submit = form.getByRole('button', { name: 'Сохранить заметку' });
  const notices = () => dbRows(`select user_id from hdn_notifications n join hdt_tickets t using (ticket_id)
    where t.number = $1 and n.kind = 'mention'`, [number]);
  await form.getByRole('radio', { name: 'Внутренняя заметка' }).check();
  await field.fill('@' + name);
  const options = form.getByRole('option').filter({ hasText: name });
  await expect(options).toHaveCount(2);
  const target = options.filter({ hasText: 'Продукт' });
  if (info.project.name === 'phone') await target.tap();
  else await target.click();
  await field.press('Control+Home');
  await page.keyboard.insertText('a@b.invalid, ');
  await field.press('Control+End');
  await page.keyboard.insertText('проверьте');
  const note = 'a@b.invalid, @' + name + ' проверьте';
  await expect(field).toHaveValue(note);
  await expect(form.locator('[data-draft="saved"]')).toBeVisible();
  await page.reload();
  await expect(field).toHaveValue(note);
  expect(JSON.parse(await form.locator('input[name="mentionPicks"]').inputValue())).toEqual({ index: 1, userId: chosen, length: name.length });
  expect(await notices()).toEqual([]);
  await dbRows("update hdu_staff set state = 'passive' where user_id = $1", [chosen]);
  for (let attempt = 0; attempt < 2; attempt++) {
    await ticketAction(page, number, () => submit.click());
    await expect(form.getByText(/Не удалось проверить упоминание/)).toBeVisible();
    await expect(field).toHaveValue(note);
    expect(await notices()).toEqual([]);
    await expect(main(page).locator('[data-timeline] [data-internal]').filter({ hasText: note })).toHaveCount(0);
  }
  await dbRows("update hdu_staff set state = 'active' where user_id = $1", [chosen]);
  await submit.click();
  await expect(main(page).locator('[data-timeline] [data-internal]').last()).toContainText(note, { timeout: NOTICE_TIMEOUT });
  expect(await notices()).toEqual([{ user_id: chosen }]);
});

test('подбор коллег в заметке с клавиатуры и касанием, черновик и сохранение', async ({ page, browser }, info) => {
  test.setTimeout(90_000);
  // setup заводит одноимённых сотрудников для каждого воркера. Подбор исключает неразличимых
  // тёзок, поэтому создаём собственную пару и проверяем на ней также повторный запуск.
  const mark = String(Date.now());
  const firstName = 'Жамила ' + mark;
  const secondName = 'Мадина ' + mark;
  for (const [name, role] of [[firstName, 'care'], [secondName, 'product']] as const) {
    const [user] = await dbRows<{ id: string }>(`insert into auth."user"(name,email,"emailVerified")
      values($1,$2,true) returning id`, [name, role + mark + '@e2e.invalid']);
    await dbRows('insert into hdu_staff(user_id,role) values ($1,$2)', [user!.id, role]);
  }
  const number = await clientTicket(browser, 'При печати накладной не видно номера склада. Как его добавить?');
  await openSettledTicket(page, number);
  const form = main(page).locator('form[data-mode][data-ready]');
  const field = form.locator('#composer-body');
  const list = form.getByRole('listbox', { name: 'Сотрудники' });
  await field.fill('@');
  await expect(list).toHaveCount(0);
  await form.getByRole('radio', { name: 'Внутренняя заметка' }).check();
  await field.fill('имя@');
  await expect(list).toHaveCount(0);
  await field.fill('@');
  await expect(list).toBeVisible();
  await expect.poll(() => noSideScroll(page)).toBe(true);
  await expect(list).not.toContainText('@');
  const active = list.locator('[aria-selected="true"]');
  const first = await active.getAttribute('id');
  await field.press('ArrowDown');
  await expect(active).not.toHaveAttribute('id', first!);
  await field.press('ArrowUp');
  await expect(field).toHaveAttribute('aria-activedescendant', first!);
  await field.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(field).toHaveValue('@');
  await expect(field).toBeFocused();
  await field.fill('Нужно , проверьте');
  await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(6, 6));
  await page.keyboard.insertText('@jamila ' + mark);
  await expect(active).toContainText(firstName);
  await field.press('Enter');
  await expect(field).toHaveValue('Нужно @' + firstName + ', проверьте');
  await expect.poll(() => field.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe('Нужно @'.length + firstName.length);
  // На телефоне длинная строка переносится. End оставил бы каретку посередине текста.
  await field.press('Control+End');
  await page.keyboard.insertText(' @Мади ' + mark);
  const person = list.getByRole('option', { name: secondName }).first();
  if (info.project.name === 'phone') await person.tap();
  else await person.click();
  const note = 'Нужно @' + firstName + ', проверьте @' + secondName;
  await expect(field).toHaveValue(note + ' ');
  await expect(form.locator('[data-draft="saved"]')).toBeVisible();
  await page.reload();
  await expect(field).toHaveValue(note);
  await expect(form.locator('input[name="mentionPicks"]')).toHaveCount(2);
  await form.getByRole('button', { name: 'Сохранить заметку' }).click();
  await expect(main(page).locator('[data-timeline] [data-internal]').last()).toContainText(note, { timeout: NOTICE_TIMEOUT });
  const history = main(page).locator('[data-history]').first();
  await history.locator('summary[data-open-search]').click();
  const find = history.getByRole('searchbox', { name: 'Найти в загруженных сообщениях' });
  await find.fill('ghjdthmnt');
  const next = history.getByRole('button', { name: 'Следующее совпадение' });
  await expect(next).toBeEnabled();
  await find.press('Enter');
  await expect(history.locator('[data-search-entry].outline-ring')).toContainText(note);
  await find.press('Escape');
  await expect(find).toBeHidden();
});
