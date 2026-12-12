import { expect, test } from '@playwright/test';
import { signInAsCustom, uniqueSub } from './helpers/client';
import { dbRows, dbTransaction } from './helpers/db';
import { staffContext } from './helpers/staff';

// Опрос NPS (план SQ1, шаг SQ1-1; решение 0421): новый участник опрос не видит; через 30 дней после вступления
// карточка на главной кабинета, ответ без оценки даёт ошибку у формы, ответ с оценкой и комментарием благодарит
// и больше не показывается. Сотрудник видит ответ критика в "Показатели > NPS".

test.afterEach(async () => {
  await dbTransaction(async (query) => {
    await query(`delete from hdc_settings where code = 'nps.survey_enabled'`);
  });
});

// Выключатель опроса общий для всей базы: проекты phone, desktop и narrow идут параллельно, и afterEach одного
// выключал опрос посреди другого. Поэтому тест идёт только в desktop.
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'выключатель опроса общий для базы, тест в одном проекте');
});

test('клиент отвечает на опрос NPS, сотрудник видит критика', async ({ page, browser }) => {
  const sub = uniqueSub();
  const name = `NPS ${sub.slice(-6)}`;
  await signInAsCustom(page, { sub, name, company_id: '501', company_name: 'ACME Trade' });
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByTestId('nps-card')).toHaveCount(0);

  // Вступил 40 дней назад: триггер штампа не даёт менять created_on, поэтому мимо триггеров.
  await dbTransaction(async (query) => {
    // Опрос по умолчанию выключен (решение 0421, п. 7); в конце теста выключается обратно.
    await query(`insert into hdc_settings (code, value) values ('nps.survey_enabled', 'true'::jsonb) on conflict (code) do update set value = excluded.value`);
    await query(`set local session_replication_role = replica`);
    await query(`update hdu_memberships set created_on = now() - interval '40 days' where user_id = (select user_id from hdu_user_profiles where name = $1 limit 1)`, [name]);
  });
  await page.reload();
  const card = page.getByTestId('nps-card');
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Отправить' }).click();
  await expect(card.getByText('Выберите оценку от 0 до 10.')).toBeVisible();

  await card.getByRole('radio', { name: '3', exact: true }).check();
  await card.getByLabel(/Что главное повлияло/).fill('Долго ждём ответа по выгрузке');
  await card.getByRole('button', { name: 'Отправить' }).click();
  await expect(card.getByText(/Спасибо!/)).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('nps-card')).toHaveCount(0);
  const [row] = await dbRows<{ score: number; channel: string }>(
    `select score, channel from hdt_nps_responses r join hdu_user_profiles p on p.user_id = r.user_id where p.name = $1`,
    [name],
  );
  expect(row).toEqual({ score: 3, channel: 'portal' });

  const care = await staffContext(browser, 'care');
  const staffPage = await care.newPage();
  await staffPage.goto('/ru/agent/metrics/nps?period=7');
  await expect(staffPage.getByRole('heading', { name: /NPS: готовность рекомендовать Smartup/ })).toBeVisible();
  await expect(staffPage.locator('[data-block="nps-detractors"]')).toContainText('Долго ждём ответа по выгрузке');
  await care.close();
});
