import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { blockThirdPartyCookies, openHost, useMockContextKeys, widgetFrame, widgetPersona } from './helpers/widget';

// Превью ответа у свёрнутой кнопки виджета Smartup Web (план GAP1, пункт CR-2; решение 0521; идея Crisp): хозяин
// включает replyPreview, фоновая страница виджета приносит число обращений с новым ответом, номер и первую строку.
// Над кнопкой превью, на кнопке счётчик; нажатие открывает обращение в панели и гасит превью; крестик скрывает.

test.beforeEach(blockThirdPartyCookies);

// В общей базе e2e копятся выпуски других тестов: кнопка может нести число непрочитанных выпусков "Поддержка (3)" (SK6).
// Здесь важно, что новых ответов нет: подписи "Новые ответы" на кнопке нет.
const SUPPORT_NO_REPLIES = /^Поддержка( \(\d+\))?$/;

test('новый ответ поддержки: превью над кнопкой и счётчик, нажатие открывает обращение, превью гаснет', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'загрузчик одинаков на всех ширинах');
  // Shadow DOM загрузчика закрыт: в тесте он открывается, чтобы локаторы видели кнопку и превью.
  await page.addInitScript(() => {
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init: ShadowRootInit) {
      return attach.call(this, { ...init, mode: 'open' });
    };
  });
  const key = await useMockContextKeys();
  const persona = widgetPersona();
  await openHost(page, { key, persona, replies: true });
  // Фоновая страница обменяла токен: человек Smartup появился в портале.
  let userId = '';
  await expect
    .poll(async () => (userId = (await dbRows<{ user_id: string }>(`select "userId" as user_id from auth.account where "accountId" = $1`, [persona.sub]))[0]?.user_id ?? ''), { timeout: 15_000 })
    .not.toBe('');
  await expect(page.getByRole('button', { name: SUPPORT_NO_REPLIES })).toBeVisible();

  // Обращение человека с ответом поддержки и уведомлением о нём (как после ответа сотрудника).
  const [ticket] = await dbRows<{ ticket_id: string; org_id: string; number: string }>(
    `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status)
     select m.org_id, m.user_id, 'question', 'minor', 'p3', 'private', 'Печать накладной', 'Не печатается накладная', 'ru', 'widget_web', 'in_progress'
       from hdu_memberships m where m.user_id = $1 and m.state = 'active' limit 1 returning ticket_id, org_id, number`,
    [userId],
  );
  const number = Number(ticket!.number);
  await dbRows(
    `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal)
     select $1, $2, s.user_id, 'staff', 'Проверьте **формат бумаги** в настройках печати.', false from (select user_id from hdu_staff limit 1) s`,
    [ticket!.org_id, ticket!.ticket_id],
  );
  await dbRows(`insert into hdn_notifications (user_id, ticket_id, org_id, kind, payload) values ($1, $2, $3, 'ticket_reply', $4)`, [
    userId,
    ticket!.ticket_id,
    ticket!.org_id,
    JSON.stringify({ number, title: 'Печать накладной' }),
  ]);

  // Опрос идёт раз в 2 минуты и при возврате на вкладку: перезагрузка страницы хозяина спрашивает сразу.
  await page.reload();
  const peek = page.getByRole('status').filter({ hasText: `Ответ поддержки · SUP-${number}` });
  await expect(peek).toBeVisible({ timeout: 15_000 });
  await expect(peek).toContainText('Проверьте формат бумаги в настройках печати.');
  await expect(page.getByRole('button', { name: /^Поддержка.*Новые ответы: 1$/ })).toBeVisible();
  expect((await new AxeBuilder({ page }).include('[data-smartup-hub]').analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);

  // Крестик скрывает превью, счётчик остаётся.
  await peek.getByRole('button', { name: 'Скрыть ответ' }).click();
  await expect(peek).toBeHidden();
  await page.reload();
  await expect(peek).toBeVisible({ timeout: 15_000 });

  // Нажатие открывает обращение в панели; открытое обращение гасит превью и счётчик.
  await peek.getByRole('button', { name: new RegExp(`SUP-${number}`) }).click();
  const frame = await widgetFrame(page, `/ru/embed/tickets/${number}`);
  await expect(frame.getByTestId('widget-ticket')).toBeVisible();
  await expect(frame.getByText('формат бумаги')).toBeVisible();
  await expect
    .poll(async () => (await dbRows<{ n: number }>(`select count(*)::int as n from hdn_notifications where user_id = $1 and read_on is null and kind = 'ticket_reply'`, [userId]))[0]?.n)
    .toBe(0);
  await page.reload();
  await expect(page.getByRole('button', { name: SUPPORT_NO_REPLIES })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Ответ поддержки' })).toHaveCount(0);
});
