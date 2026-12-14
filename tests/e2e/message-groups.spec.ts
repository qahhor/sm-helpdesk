import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { signInAsCustom, uniqueSub, withOwnAddress } from './helpers/client';
import { dbRows } from './helpers/db';

// Группы сообщений в переписке клиента (план GAP1, CR-7; решение 0524): два ответа поддержки подряд одним блоком,
// подпись у первого, у второго только для экранного доступа; сообщение клиента между ответами рвёт группу.
// Паузу больше 5 минут проверяет tests/unit/message-groups.test.ts: время записи ставит триггер базы.

test('кабинет: ответы поддержки подряд одним блоком, сообщение клиента между ними начинает новый', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await withOwnAddress(page);
  const sub = uniqueSub();
  await signInAsCustom(page, { sub, name: 'Группа Сообщений', company_id: '501', company_name: 'ACME Trade' });
  const [user] = await dbRows<{ user_id: string }>(`select "userId" as user_id from auth.account where "accountId" = $1`, [sub]);
  const [ticket] = await dbRows<{ ticket_id: string; org_id: string; number: string }>(
    `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status)
     select m.org_id, m.user_id, 'question', 'minor', 'p3', 'private', 'Группы сообщений', 'Не печатается накладная', 'ru', 'portal', 'in_progress'
       from hdu_memberships m where m.user_id = $1 and m.state = 'active' limit 1 returning ticket_id, org_id, number`,
    [user!.user_id],
  );
  for (const [body, author] of [['Первый ответ поддержки', 'staff'], ['Второй ответ поддержки', 'staff'], ['Уточнение клиента', 'client'], ['Третий ответ поддержки', 'staff']] as const)
    await dbRows(
      author === 'staff'
        ? `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal)
           select $1, $2, s.user_id, 'staff', $3, false from (select user_id from hdu_staff limit 1) s`
        : `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $4, 'client', $3, false)`,
      author === 'staff' ? [ticket!.org_id, ticket!.ticket_id, body] : [ticket!.org_id, ticket!.ticket_id, body, user!.user_id],
    );
  await page.goto(`/ru/tickets/SUP-${ticket!.number}`);
  const bubble = (text: string) => page.locator('article[data-bubble]').filter({ hasText: text });
  await expect(bubble('Первый ответ поддержки')).toHaveAttribute('data-group', 'first');
  await expect(bubble('Второй ответ поддержки')).toHaveAttribute('data-group', 'last');
  await expect(bubble('Уточнение клиента')).toHaveAttribute('data-group', 'single');
  await expect(bubble('Третий ответ поддержки')).toHaveAttribute('data-group', 'single');
  // Подпись продолжения не видна, но читается экранным доступом.
  await expect(bubble('Первый ответ поддержки').getByText('Поддержка Smartup')).toBeVisible();
  await expect(bubble('Второй ответ поддержки').locator('.sr-only')).toContainText('Поддержка Smartup');
  expect((await new AxeBuilder({ page }).include('main').analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
});
