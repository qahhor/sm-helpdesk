import { expect, test } from '@playwright/test';
import { signInAsCustom, uniqueSub, withOwnAddress } from './helpers/client';
import { dbRows } from './helpers/db';

// HDT2, часть Д (docs/plans/HDT2.md): постраничный список обращений клиента (И21), текст с главной в первом
// сообщении чата (И20). Клиент своей организации: чужие прогоны не меняют число его обращений.

test('И21: список обращений листается общим Pagination, со второй страницы есть "В начало"', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'листание одинаково на всех экранах');
  await withOwnAddress(page);
  const sub = uniqueSub();
  await signInAsCustom(page, { sub, name: 'Листание Списка', company_id: `list-${sub}`, company_name: `Листание ${sub}` });
  const [user] = await dbRows<{ user_id: string }>(`select "userId" as user_id from auth.account where "accountId" = $1`, [sub]);
  await dbRows(
    `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status)
     select m.org_id, m.user_id, 'question', 'minor', 'p3', 'org', 'Обращение ' || n, 'Текст', 'ru', 'portal', 'in_progress'
       from hdu_memberships m, generate_series(1, 25) n where m.user_id = $1 and m.state = 'active'`,
    [user!.user_id],
  );
  await page.goto('/ru/tickets');
  const pages = page.getByRole('navigation', { name: 'Страницы' });
  await expect(page.getByRole('link', { name: 'Показать ещё' })).toHaveCount(0);
  await expect(pages.getByRole('link', { name: 'В начало' })).toHaveCount(0);
  await pages.getByRole('link', { name: 'Далее' }).click();
  await expect(page).toHaveURL(/cursor=/);
  await expect(pages.getByRole('link', { name: 'Далее' })).toHaveCount(0);
  await pages.getByRole('link', { name: 'В начало' }).click();
  await expect(page).not.toHaveURL(/cursor=/);
});
