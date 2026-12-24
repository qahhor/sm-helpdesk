import { expect, test } from '@playwright/test';
import { clientTicket, main, noSideScroll, seriousViolations } from './helpers/agent-workplace';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';

test.use({ storageState: storageStateOf('l1') });

test('живые чаты: поиск, смена диалога с черновиком, обновление списка и ответ с переходом', async ({ page, browser, context, baseURL }) => {
  test.setTimeout(160_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'warning' && message.text() === 'Service Worker registration blocked by Playwright') return;
    if (['warning', 'error'].includes(message.type())) errors.push(message.text());
  });
  const shot = async (name: string) => {
    if (process.env.HUB_UX_SHOTS) await page.screenshot({ path: `${process.env.HUB_UX_SHOTS}/${name}.png` });
  };
  const ref = 'Склад ' + Date.now().toString().slice(-6);
  const first = await clientTicket(browser, 'Как добавить товар в заказ? В каталоге товар есть, а у клиента его не видно.');
  const second = await clientTicket(browser, 'Подскажите, как посмотреть остатки на складе за прошлую неделю?');
  // В кабинете любой незакрытый чат автора открывается вместо формы нового сообщения.
  // Своим диалогам даём отдельных авторов, чтобы не перехватывать чат общего клиента.
  // В рабочие часы chat.tick каждую минуту назначает диалоги свободным сотрудникам.
  // Здесь проверяем именно очередь без исполнителей. В отдельном проекте временно
  // переводим в «Отошёл» только оставшихся на линии участников браузерных проверок.
  const online = await dbRows<{ user_id: string }>(
    `update hdt_agent_availability set status = 'away' where status = 'online' returning user_id`,
  );
  try {
    for (const number of [first, second]) {
      const [author] = await dbRows<{ id: string }>(
        `insert into auth."user" (name,email,"emailVerified") values ('Клиент чата',$1,true) returning id`,
        [`inbox-${number}@users.invalid`],
      );
      await dbRows(
        `insert into hdu_memberships(org_id,user_id,role,source)
         select org_id,$1,'client_user','smartup' from hdt_tickets where number=$2`,
        [author!.id, number],
      );
      await dbRows(
        `update hdt_tickets set mode = 'live', source = 'chat', assignee_id = null, ai_state = 'handed_off',
         author_id = $1, title = $2 || ' · ' || title where number = $3`,
        [author!.id, ref, number],
      );
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/ru/agent/chats');
    await expect(page).toHaveTitle(/Чаты/);
    const inbox = main(page).locator('[data-chat-inbox]');
    const search = inbox.getByRole('searchbox', { name: 'Поиск по чатам' });
    const sort = inbox.getByLabel('Сортировка чатов');
    const row = (n: number) => inbox.locator(`[data-chat="${n}"]`);
    await expect(row(first)).toBeVisible();
    await shot('list');
    await search.fill('SUP-' + first);
    await expect(row(second)).toHaveCount(0);
    await search.fill('SUP-000000000000');
    await expect(inbox.getByText('Совпадений нет')).toBeVisible();
    await search.press('Escape');
    await search.fill(ref);
    await expect(inbox.locator('[data-chat]')).toHaveCount(2);
    await search.fill('клиент  ' + ref + ' #' + first);
    await expect(inbox.locator('[data-chat]')).toHaveCount(1);
    await expect(row(first).locator('mark').first()).toBeVisible();
    await search.fill(ref);
    await inbox.getByRole('link', { name: /^Нужен ответ/ }).click();
    await expect(page).toHaveURL(/view=reply/);
    await expect(inbox.locator('[data-chat]')).toHaveCount(2);
    await sort.selectOption('recent');
    await expect(inbox.locator('[data-chat]').first()).toHaveAttribute('data-chat', String(second));
    await sort.selectOption('waiting');
    await expect(inbox.locator('[data-chat]').first()).toHaveAttribute('data-chat', String(first));
    const waiting = inbox.getByRole('link', { name: /Ждут ответа/ });
    await waiting.click();
    await expect(page).toHaveURL(/view=waiting/);
    await expect(waiting).toHaveAttribute('aria-current', 'true');
    await expect(row(first)).toHaveAttribute('href', /view=waiting/);
    await search.press('ArrowDown');
    await expect(row(first)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(row(second)).toBeFocused();
    await row(first).click();
    await expect(row(first)).toHaveAttribute('aria-current', 'page');
    await expect(search).toHaveValue(ref);
    const editor = main(page).locator('form[data-ready] #composer-body');
    const draft = 'Проверьте, пожалуйста, какой прайс-лист выбран в заказе.';
    const composer = main(page).locator('form[data-ready][data-mode]');
    await page.setViewportSize({ width: 360, height: 800 });
    await expect(composer.locator('[data-chat-attach] button')).toBeVisible();
    await page.route('**/api/uploads/presign', (route) => route.fulfill({ json: { url: '/chat-test-upload', headers: {}, attachmentId: 'test' } }), { times: 1 });
    await page.route('**/chat-test-upload', (route) => route.fulfill({ status: 200 }), { times: 1 });
    await page.route('**/api/uploads/complete', (route) => route.fulfill({ json: { status: 'rejected' } }), { times: 1 });
    await composer.locator('input[type=file]').setInputFiles({ name: 'bad.xyz', mimeType: 'application/octet-stream', buffer: Buffer.from('x') });
    await expect(composer.locator('[data-upload=failed]')).toBeVisible();
    await editor.fill(draft);
    await expect(composer.getByRole('button', { name: 'Отправить', exact: true })).toBeDisabled();
    await page.setViewportSize({ width: 1440, height: 900 });
    const warning = page.waitForEvent('dialog').then(async (dialog) => {
      const message = dialog.message();
      await dialog.dismiss();
      return message;
    });
    await row(second).click();
    expect(await warning).toContain('вложения');
    await expect(editor).toHaveValue(draft);
    await expect(row(first)).toHaveAttribute('aria-current', 'page');
    await composer.locator('[data-upload] button').click();
    await expect(composer.getByRole('button', { name: 'Отправить', exact: true })).toBeEnabled();
    await row(second).click();
    await expect(row(second)).toHaveAttribute('aria-current', 'page');
    await expect(editor).toHaveValue('');
    await row(first).click();
    await expect(editor).toHaveValue(draft);
    await editor.focus();
    await dbRows(`update hdt_tickets set ai_state = 'active', modified_on = now() where number = $1`, [second]);
    await expect(row(second)).toHaveCount(0, { timeout: 25_000 });
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue(draft);
    await dbRows(`update hdt_tickets set ai_state = 'handed_off', modified_on = now() where number = $1`, [second]);
    await expect(row(second)).toBeVisible({ timeout: 25_000 });
    await main(page).getByLabel('Варианты отправки').click();
    await main(page).getByRole('button', { name: 'Отправить и к следующему' }).click();
    await expect(row(second)).toHaveAttribute('aria-current', 'page', { timeout: 20_000 });
    await expect(page).toHaveURL(/view=waiting/);
    // Ответ назначает обращение сотруднику. В «Ждут ответа» его больше нет, в «Мои» есть ответ.
    await expect(row(first)).toHaveCount(0);
    await inbox.getByRole('link', { name: /^Мои/ }).click();
    await expect(row(first)).toHaveAttribute('data-group', 'mine');
    await expect(row(first)).toContainText(draft);
    await expect(editor).toHaveValue('');
    await expect(search).toHaveValue(ref);
    // Первый диалог виден и в «Мои». Ждём завершения перехода, иначе откроется старая ссылка.
    const allChats = inbox.getByRole('link', { name: /^Все/ });
    await allChats.click();
    await expect(allChats).toHaveAttribute('aria-current', 'true');
    await expect(row(second)).toBeVisible();
    await row(first).click();
    await expect(row(first)).toHaveAttribute('aria-current', 'page');
    await expect(main(page).locator('[data-side="staff"]').last()).toContainText(draft);
    await expect(editor).toHaveValue('');
    await page.evaluate(() => window.scrollTo(0, 0));
    // Сценарий разговора доступен не для всех организаций. В чате он не должен вытеснять ответ.
    await expect(main(page).locator('[data-contact-panel][open]')).toHaveCount(0);
    await shot('conversation');
    expect(await seriousViolations(page)).toEqual([]);
    for (const width of [1280, 1100, 390, 360]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await noSideScroll(page)).toBe(true);
      await shot('chat-' + width);
    }
    await main(page).getByRole('link', { name: 'К списку чатов' }).click();
    await expect(page).toHaveURL(/agent\/chats\?q=/);
    await expect(search).toHaveValue(ref);
    await expect(row(second)).toBeVisible();
    expect(await noSideScroll(page)).toBe(true);
    await shot('phone-list');
    await page.setViewportSize({ width: 1440, height: 900 });
    await context.addCookies([{ name: 'hub_theme', value: 'dark', url: baseURL }]);
    await row(first).click();
    await expect(row(first)).toHaveAttribute('aria-current', 'page');
    await page.reload();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect(row(first)).toHaveAttribute('aria-current', 'page');
    await shot('night');
    expect(await seriousViolations(page)).toEqual([]);
    // При длинной истории сразу видна последняя реплика, а после прокрутки вверх есть возврат к ней.
    await dbRows(
      `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, source)
       select t.org_id, t.ticket_id, t.author_id, 'client', t.title || ' ' || g, t.source
       from hdt_tickets t cross join generate_series(1, 14) g where t.number = $1`,
      [first],
    );
    await page.reload();
    const latest = main(page).locator('#latest-message');
    const jump = main(page).getByRole('button', { name: 'К последнему сообщению' });
    await expect.poll(async () => (await latest.boundingBox())!.y + (await latest.boundingBox())!.height <= (await editor.boundingBox())!.y).toBe(true);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(jump).toBeVisible();
    await jump.click();
    await expect(jump).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    try {
      await dbRows(`update hdt_tickets set mode = 'async', status = 'closed', closed_on = now(), resolved_on = now() where number in ($1, $2)`, [first, second]);
    } finally {
      if (online.length) {
        await dbRows(`update hdt_agent_availability set status = 'online' where status = 'away' and user_id = any($1)`, [online.map((row) => row.user_id)]);
      }
    }
  }
});
