import { expect, test } from '@playwright/test';
import { clientTicket, keysReady, noSideScroll, seriousViolations } from './helpers/agent-workplace';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { openSettledTicket } from './helpers/ticket-page';

test.use({ storageState: storageStateOf('l1') });
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'Ширину рабочего места меняет сам сценарий');
  test.setTimeout(120_000);
});

test('ZC1. История не меняет адресата, черновик и режим, не выдаёт заметки и не записывает визит', async ({ page, browser, baseURL }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  const seed = await clientTicket(browser, `Перестали выгружаться заказы ${Date.now()}`);
  // Отдельный автор, чтобы другие потоки с обращениями ACME не вытеснили нужную запись из пятёрки.
  const [user] = await dbRows<{ id: string }>(
    `insert into auth."user" (name,email,"emailVerified") values ('Алия Каримова',$1,true) returning id`, [`zc1-${seed}@users.invalid`],
  );
  await dbRows(`insert into hdu_memberships(org_id,user_id,role,source) select org_id,$1,'client_user','smartup' from hdt_tickets where number=$2`, [user!.id, seed]);
  async function create(title: string, description: string) {
    const [created] = await dbRows<{ number: string }>(
      `insert into hdt_tickets(org_id,author_id,type,impact,priority,visibility,title,description,locale,source,first_response_due_on,resolution_due_on)
       select org_id,$1,type,impact,priority,visibility,$2,$3,locale,source,first_response_due_on,resolution_due_on
       from hdt_tickets where number=$4 returning number`, [user!.id, title, description, seed],
    );
    return Number(created!.number);
  }
  const number = await create('Снова не выгружаются заказы', 'Повторилась ошибка при обмене с тремя складами.');
  const query = '?queue=all&sort=updated&q=SUP-' + number;
  await openSettledTicket(page, number, { query });
  await keysReady(page);
  const trigger = page.getByRole('button', { name: 'Другие обращения' });
  const dialog = page.getByRole('dialog', { name: /Другие обращения/ });
  const composer = page.locator('form[data-mode][data-ready]');
  const field = composer.locator('textarea[name="body"]');
  const url = page.url();
  await trigger.click();
  await expect(dialog).toContainText('нет других доступных обращений');
  await expect(dialog.getByRole('link')).toBeFocused();
  await expect(dialog.getByRole('link')).toHaveAttribute('href', await page.getByTestId('ticket-all-channels').getAttribute('href') as string);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await create('Настройка доступа к выгрузке', 'Как выдать права на выгрузку руководителю?');
  await create('Остатки в отчёте по складам', 'В отчёте не хватает двух позиций.');
  const prior = await create('Ошибка обмена заказами', 'После обновления заказы не попали на склад.');
  const solution = 'Обновите справочник складов и повторите обмен для SKU-412.';
  const hidden = 'Только для сотрудников ZC1-private';
  await dbRows(
    `insert into hdt_ticket_messages(org_id,ticket_id,author_id,author_type,body,is_internal)
     select org_id,ticket_id,author_id,'client','Проблема только на трёх складах.',false from hdt_tickets where number=$1`, [prior],
  );
  await dbRows(
    `insert into hdt_ticket_messages(org_id,ticket_id,author_id,author_type,body,is_internal)
     select org_id,ticket_id,(select user_id from hdu_staff where role='agent_l1' limit 1),'staff',$2,false from hdt_tickets where number=$1`, [prior, solution],
  );
  await dbRows(
    `insert into hdt_ticket_messages(org_id,ticket_id,author_id,author_type,body,is_internal)
     select org_id,ticket_id,null,'system',$2,true from hdt_tickets where number=$1`, [prior, hidden],
  );
  const row = dialog.getByRole('button', { name: new RegExp('SUP-' + prior) });
  for (const mode of ['reply', 'note']) {
    if (mode === 'note') await composer.getByRole('radio', { name: 'Внутренняя заметка' }).check();
    await expect(composer).toHaveAttribute('data-mode', mode);
    const draft = mode === 'reply' ? 'Уточните время последней выгрузки' : 'Проверить справочник складов';
    await field.fill(draft);
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(row).toBeVisible();
    await expect(dialog).not.toContainText(solution);
    // Рядом может идти автосохранение. В сетевом ответе ищем артикул из решения и метку заметки:
    // у text/x-component без charset браузер может декодировать кириллицу иначе.
    const [response] = await Promise.all([
      page.waitForResponse(async (r) =>
        r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/tickets/SUP-' + number) && (await r.text()).includes('SKU-412'),
      { timeout: 20_000 }),
      row.click(),
    ]);
    await expect(dialog).toContainText(solution);
    const incoming = dialog.locator('[data-side="client"]');
    await expect(incoming).toHaveCount(2);
    await expect(incoming.first()).toContainText('После обновления заказы не попали на склад.');
    await expect(incoming.first()).toContainText('Алия Каримова');
    await expect(incoming.last()).toContainText('Проблема только на трёх складах.');
    const outgoing = dialog.locator('[data-side="staff"]');
    await expect(outgoing).toContainText(solution);
    await expect(dialog.locator('[data-side] time[datetime]')).toHaveCount(3);
    await expect(dialog.locator('[data-side="note"], textarea')).toHaveCount(0);
    await expect(incoming.first()).toHaveCSS('flex-direction', 'row');
    await expect(outgoing).toHaveCSS('flex-direction', 'row-reverse');
    expect(await response.text()).not.toContain('ZC1-private');
    await expect(dialog).not.toContainText(hidden);
    await expect(dialog.getByRole('link')).toHaveAttribute('href', '/ru/agent/tickets/SUP-' + prior);
    await expect(dialog.getByRole('link')).toHaveAttribute('target', '_blank');
    await page.keyboard.press('Control+Enter');
    await expect(dialog).toContainText(solution);
    expect(await noSideScroll(page)).toBe(true);
    if (mode === 'reply') {
      expect(await seriousViolations(page)).toEqual([]);
      await dialog.getByRole('button', { name: 'Более раннее' }).click();
      await expect(dialog).toContainText('Остатки в отчёте по складам');
      await dialog.getByRole('button', { name: 'Более новое' }).click();
      await expect(dialog).toContainText(solution);
      await dialog.getByRole('button', { name: 'К списку' }).click();
      await expect(row).toBeFocused();
    }
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(field).toHaveValue(draft);
    await expect(composer).toHaveAttribute('data-mode', mode);
    await expect(composer.locator('input[name="number"]')).toHaveValue(String(number));
    expect(page.url()).toBe(url);
  }
  expect(await dbRows(`select 1 from hdt_ticket_messages m join hdt_tickets t using(ticket_id) where t.number=$1`, [number])).toEqual([]);
  await expectNoVisit(prior);
  await trigger.click();
  await expect(row).toBeVisible();
  await dbRows("update hdt_tickets set source='email',sender_unconfirmed=true where number=$1", [prior]);
  await row.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog).not.toContainText(solution);
  await dbRows("update hdt_tickets set source='portal',sender_unconfirmed=false where number=$1", [prior]);
  await dialog.getByRole('button', { name: 'Повторить' }).click();
  await expect(dialog).toContainText(solution);
  // Пока сотрудник читал карточку, она исчезла из доступной пятёрки.
  await dbRows("update hdt_tickets set source='email',sender_unconfirmed=true where number=$1", [prior]);
  await dialog.getByRole('button', { name: 'К списку' }).click();
  await expect(row).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /Остатки в отчёте по складам/ })).toBeFocused();
  await dbRows("update hdt_tickets set source='portal',sender_unconfirmed=false where number=$1", [prior]);
  await page.keyboard.press('Escape');
  await expect(composer).toHaveAttribute('data-mode', 'note');
  await page.context().addCookies([{ name: 'hub_theme', value: 'dark', url: baseURL! }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await keysReady(page);
  await trigger.click();
  await row.click();
  await expect(dialog).toContainText(solution);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const next = page.waitForEvent('popup');
  await dialog.getByRole('link').click();
  const full = await next;
  await expect(full).toHaveURL(new RegExp('/agent/tickets/SUP-' + prior + '$'));
  await full.close();
  await expect(dialog).toContainText(solution);
  expect(errors).toEqual([]);
});

test('ZC1. Вопрос клиента и заметка в очереди видны вместе, просмотр не отмечает визит', async ({ page, browser }) => {
  const number = await clientTicket(browser, `Ошибка выгрузки заказов на склады ${Date.now()}`);
  await dbRows(
    'update hdt_tickets set title=$1, description=$2 where number=$3',
    ['На склады не поступают заказы', 'Повторили выгрузку, но документы в учётной системе так и не появились.', number],
  );
  await dbRows(
    `insert into hdt_ticket_messages(org_id,ticket_id,author_id,author_type,body,is_internal)
     select org_id,ticket_id,author_id,'client','Не работают три склада.',false from hdt_tickets where number=$1`, [number],
  );
  await dbRows(
    `insert into hdt_ticket_messages(org_id,ticket_id,author_id,author_type,body,is_internal)
     select org_id,ticket_id,null,'system','Проверяем синхронизацию справочника.',true from hdt_tickets where number=$1`, [number],
  );
  const path = `/ru/agent/queues?queue=all&sort=updated&q=SUP-${number}&open=${number}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path);
  const pane = page.locator('[data-preview-pane]');
  await expect(pane.locator('[data-sla]')).toBeVisible();
  await expect(pane.locator('[data-assignee]')).toContainText('Исполнитель');
  const actionsFit = () => pane.locator('a').evaluateAll((links) =>
    links.slice(0, 2).length === 2 && links.slice(0, 2).every((link) =>
      link.scrollHeight <= link.clientHeight && link.scrollWidth <= link.clientWidth));
  await expect.poll(actionsFit).toBe(true);
  await expect(pane.locator('[data-source]')).toHaveText('Портал');
  await expect(pane.getByText('Не работают три склада.')).toHaveCount(1);
  await expect(pane.locator('[data-internal]')).toContainText('Заметка');
  await expect(pane.locator('[data-internal]')).toContainText('Проверяем синхронизацию');
  expect(await seriousViolations(page)).toEqual([]);
  expect(await noSideScroll(page)).toBe(true);
  const region = page.locator('[data-table-frame] [role="region"]').filter({ has: page.locator('[data-queue-table]') });
  expect(await region.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await expectNoVisit(number);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(pane).toBeHidden();
  for (const width of [1280, 1366, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const peek = page.locator('[data-peek="' + number + '"]:visible');
    await peek.click();
    const dialog = page.getByRole('dialog', { name: /Предпросмотр/ });
    await expect(dialog).toContainText('Не работают три склада.');
    await expect(dialog).toContainText('Проверяем синхронизацию');
    await expect(dialog).toBeInViewport();
    expect(await seriousViolations(page)).toEqual([]);
    if (process.env.HUB_UX_SHOTS) await page.screenshot({ path: `${process.env.HUB_UX_SHOTS}/zc2-peek-${width}.png` });
    expect(await noSideScroll(page)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(peek).toBeFocused();
    await expect(page).not.toHaveURL(/[?&]peek=/);
    await expectNoVisit(number);
  }
  await page.goto(path);
  await page.setViewportSize({ width: 1600, height: 900 });
  await pane.getByRole('link', { name: 'Открыть полностью' }).click();
  await expect(page).toHaveURL((url) => url.pathname.endsWith('/SUP-' + number) && url.searchParams.get('q') === 'SUP-' + number);
  await page.goBack();
  await expect(pane).toContainText('Не работают три склада.');
  await dbRows('update hdt_tickets set title=$1,description=$2 where number=$3', ['SKU'.repeat(35), 'Длинная строка с деталями обмена. '.repeat(120), number]);
  for (const lang of ['en', 'uz']) {
    await page.goto(path.replace('/ru/', '/' + lang + '/'));
    const note = pane.locator('[data-internal]');
    await note.scrollIntoViewIfNeeded();
    await expect(pane.locator('[data-preview-close]')).toBeInViewport();
    await expect(pane.locator('a').first()).toBeInViewport();
    await expect.poll(actionsFit).toBe(true);
    expect(await pane.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
});

test('ZC2. Сигнал о новом обращении не смещает строки и позволяет отложить обновление', async ({ page, browser }) => {
  const number = await clientTicket(browser, `Остатки на складе ${Date.now()}`);
  const created = Promise.withResolvers<void>();
  await page.route('**/api/stream?topic=queue*', async (route) => {
    await created.promise;
    await route.fulfill({ contentType: 'text/event-stream', body: 'event: created\ndata: {}\n\n' });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/ru/agent/queues?queue=all&q=SUP-${number}`);
  const row = page.locator(`[data-queue-table] tr[data-number="${number}"]`);
  await expect(row).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const top = () => row.evaluate((node) => node.getBoundingClientRect().top);
  const before = await top();
  created.resolve();
  const notice = page.locator('[data-queue-fresh]');
  await expect(notice.getByRole('button', { name: 'Обновить список' })).toBeInViewport();
  expect(Math.abs(await top() - before)).toBeLessThan(3);
  if (process.env.HUB_UX_SHOTS) await page.screenshot({ path: `${process.env.HUB_UX_SHOTS}/zc2-queue-fresh.png` });
  await notice.getByRole('button', { name: 'Закрыть' }).click();
  await expect(notice).toHaveCount(0);
  expect(Math.abs(await top() - before)).toBeLessThan(3);
});

async function expectNoVisit(number: number) {
  // Аудит доступа хранит view_logged_on в той же таблице. Только seen_on отмечает прочтение.
  expect(await dbRows('select 1 from hdt_ticket_reads r join hdt_tickets t using(ticket_id) where t.number=$1 and r.seen_on is not null', [number])).toEqual([]);
  expect(await dbRows('select 1 from hdt_ticket_presence p join hdt_tickets t using(ticket_id) where t.number=$1', [number])).toEqual([]);
}
