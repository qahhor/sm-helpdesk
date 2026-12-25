import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';

// Сроки сотрудника, UX7-б (аудит удобства 06.12.2026, С9 и С10; план UX7, решения 8 и 9): подпись срока в рабочих часах
// "раб. ч", строка первого ответа "дан ... с опозданием" после отметки нарушения, праздники прошлых лет под раскрытием
// "Прошлые годы" только для чтения. Данные готовятся прямо в базе.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'сроки рабочего места проверяются на ноутбуке');
});

const serious = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);

test.describe('страница обращения', () => {
  test.use({ storageState: storageStateOf('l1') });

  test('срок в рабочих часах и первый ответ с опозданием', async ({ page }) => {
    const [client] = await dbRows<{ user_id: string; org_id: string }>(
      `select m.user_id, m.org_id from hdu_memberships m join hdu_organizations o on o.org_id = m.org_id where o.name = 'ACME Trade' and m.state = 'active' limit 1`,
    );
    if (!client) throw new Error('нет клиента ACME Trade');
    // Первый ответ дан через час после срока (отметка нарушения есть), до срока решения месяц: сотни рабочих часов.
    const [ticket] = await dbRows<{ number: string }>(
      `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status,
                                first_response_due_on, first_responded_on, first_response_breached_on, resolution_due_on)
       values ($1, $2, 'question', 'minor', 'p4', 'org', 'Подпись срока UX7', 'Не открывается отчёт по остаткам', 'ru', 'portal', 'in_progress',
               now() - interval '3 hours', now() - interval '2 hours', now() - interval '3 hours', now() + interval '30 days')
       returning number`,
      [client.org_id, client.user_id],
    );
    await page.goto(`/ru/agent/tickets/SUP-${ticket!.number}`);
    const aside = page.getByRole('complementary', { name: 'Сведения об обращении' });
    await expect(aside.locator('[data-first-response="doneLate"]')).toContainText('с опозданием');
    // Значок срока в шапке и в блоке сроков: часы подписаны как рабочие.
    await expect(aside.locator('[data-sla]')).toContainText(/\d+ раб\. ч/);
    await expect(page.locator('[data-sla]').first()).toContainText('раб. ч');
    expect(await serious(page)).toEqual([]);
  });
});

test.describe('экран сроков', () => {
  test.use({ storageState: storageStateOf('admin') });

  const PAST = '2001';
  test.afterEach(async () => {
    await dbRows(
      `update hdr_business_calendars
          set holidays = array_remove(holidays, $1::text::date), special_days = special_days - $2::text, day_names = day_names - $1::text - $2::text
        where code = 'default'`,
      [`${PAST}-03-21`, `${PAST}-03-07`],
    );
  });

  test('праздники прошлых лет под раскрытием "Прошлые годы", только для чтения', async ({ page }) => {
    // Строка календаря может ещё не существовать: тогда она заводится с графиком по умолчанию (раздел 7.4).
    await dbRows(
      `insert into hdr_business_calendars (code, timezone, week_hours) values ('default', 'Asia/Tashkent', $1::jsonb) on conflict (code) do nothing`,
      [JSON.stringify({ 0: null, 1: ['08:00', '20:00'], 2: ['08:00', '20:00'], 3: ['08:00', '20:00'], 4: ['08:00', '20:00'], 5: ['08:00', '20:00'], 6: ['09:00', '17:00'] })],
    );
    await dbRows(
      `update hdr_business_calendars
          set holidays = array(select distinct d from unnest(array_append(holidays, $1::text::date)) d order by d),
              special_days = special_days || jsonb_build_object($2::text, jsonb_build_array('09:00', '17:00')),
              day_names = day_names || jsonb_build_object($1::text, 'Навруз', $2::text, 'Перенос')
        where code = 'default'`,
      [`${PAST}-03-21`, `${PAST}-03-07`],
    );
    await page.goto('/ru/agent/settings/sla?tab=calendar');
    const main = page.getByRole('main');
    const past = main.locator('details[data-past-years]');
    await expect(past.locator('summary')).toHaveText('Прошлые годы');
    const year = past.locator(`[data-past-year="${PAST}"]`);
    // Раскрытие закрыто: строки прошлых лет не мешают текущему году.
    await expect(year).toBeHidden();
    await past.locator('summary').click();
    await expect(year.getByRole('heading', { name: `Праздники и особые дни ${PAST} года` })).toBeVisible();
    await expect(year.getByRole('listitem')).toHaveText([`${PAST}-03-07 09:00-17:00 Перенос`, `${PAST}-03-21 Навруз`]);
    // Только для чтения: ни поля, ни кнопки сохранения прошлого года.
    await expect(main.locator(`textarea[data-year="${PAST}"]`)).toHaveCount(0);
    await expect(main.getByRole('button', { name: `Сохранить ${PAST} год` })).toHaveCount(0);
    expect(await serious(page)).toEqual([]);
  });
});
