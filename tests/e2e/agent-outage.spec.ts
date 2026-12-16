import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';

// Вкладка "Сбой сервиса" карточки проблемы (план SQ1, решение 0423; план HDP1, часть З, бэклог Д): сотрудник
// отмечает вид, важность и начало сбоя, потом восстановление; объявление о сбое заканчивается при восстановлении.
// Заканчивать объявления может Customer Care (FR-ANN-01), поэтому тест идёт от неё. Объявление ставится в базу
// напрямую, с аудиторией "модуль" своего модуля теста: база браузерных тестов общая, и баннер сбоя не должен попасть
// в тесты клиента, идущие параллельно. В конце объявление заканчивается при любом исходе.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'одна проблема на прогон');
});
test.use({ storageState: storageStateOf('care') });

const stamp = Date.now();
const moduleCode = `e2e-outage-${stamp.toString(36)}`;

test.afterAll(async () => {
  await dbRows(
    `update hdp_announcements set ends_on = now(), starts_on = least(starts_on, now() - interval '1 second')
     where module_id = (select module_id from hdr_product_modules where code = $1) and ends_on > now()`,
    [moduleCode],
  );
});

const main = (page: Page) => page.getByRole('main');
/** Значение поля datetime-local во времени Ташкента. */
const tashkent = (date: Date) => date.toLocaleString('sv-SE', { timeZone: 'Asia/Tashkent' }).slice(0, 16).replace(' ', 'T');

test('сбой: вид, важность и начало сохраняются; восстановление заканчивает объявление о сбое', async ({ page }) => {
  const [module] = await dbRows<{ module_id: string }>(`insert into hdr_product_modules (code, name) values ($1, $2) returning module_id`, [moduleCode, JSON.stringify({ ru: `Сбой ${stamp}` })]);
  const [problem] = await dbRows<{ problem_id: string; number: string }>(`insert into hdp_problems (internal_title) values ($1) returning problem_id, number`, [`E2E сбой ${stamp}`]);
  const number = Number(problem!.number);
  await page.goto(`/ru/agent/problems/${number}?tab=outage`);
  const form = page.getByTestId('outage-form');
  await form.getByLabel('Вид').selectOption('outage');
  await form.getByLabel('Важность сбоя').selectOption('sev2');
  await form.getByLabel('Начало сбоя').fill(tashkent(new Date(stamp - 2 * 3_600_000)));
  await form.getByRole('button', { name: 'Сохранить' }).click();
  await expect(main(page).getByText('Сведения о сбое сохранены')).toBeVisible();
  await expect(main(page).getByText('Сбой SEV2')).toBeVisible();
  const [saved] = await dbRows<{ kind: string; severity: string; restored_on: Date | null }>(`select kind, severity, restored_on from hdp_problems where number = $1`, [number]);
  expect(saved).toMatchObject({ kind: 'outage', severity: 'sev2', restored_on: null });

  // Объявление о сбое этой проблемы показывается клиентам.
  const [ann] = await dbRows<{ announcement_id: string }>(
    `insert into hdp_announcements (kind, audience, module_id, starts_on, ends_on, source_locale, author_id, problem_id)
     values ('outage', 'module', $2, now() - interval '1 hour', now() + interval '1 day', 'ru', (select id from auth."user" order by "createdAt" limit 1), $1)
     returning announcement_id`,
    [problem!.problem_id, module!.module_id],
  );
  await dbRows(`insert into hdp_announcement_translations (announcement_id, locale, title, body) values ($1, 'ru', $2, 'Работаем над восстановлением.')`, [ann!.announcement_id, `Сбой ${stamp}`]);
  await page.goto(`/ru/agent/problems/${number}?tab=outage`);
  await expect(page.getByTestId('outage-announcements').getByText('Показывается')).toBeVisible();

  await page.getByTestId('outage-form').getByLabel('Сервис восстановлен').fill(tashkent(new Date()));
  await page.getByTestId('outage-form').getByRole('button', { name: 'Сохранить' }).click();
  await expect(main(page).getByText('Восстановление отмечено, объявления о сбое закончены')).toBeVisible();
  const [ended] = await dbRows<{ over: boolean }>(`select ends_on <= now() as over from hdp_announcements where announcement_id = $1`, [ann!.announcement_id]);
  expect(ended).toEqual({ over: true });
  await expect(page.getByTestId('outage-announcements').getByText('Не показывается')).toBeVisible();
});
