import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { staffAccount, storageStateOf } from './helpers/staff';

// Рассылка, доставленная частично (решение 0173, миграция 0142): на вкладке "Обновления" карточки проблемы сотрудник
// видит состояние и число недоставленных. Строка рассылки готовится в базе: предел попыток проверяет интеграционный тест.

test.use({ storageState: storageStateOf('l2') });

test('вкладка "Обновления": доставленная частично рассылка показывает состояние и число недоставленных', async ({ page }) => {
  const [problem] = await dbRows<{ number: string; problem_id: string }>(`insert into hdp_problems (internal_title) values ($1) returning number, problem_id`, [`Частичная рассылка ${Date.now()}`]);
  const [author] = await dbRows<{ id: string }>(`select "id" from auth."user" where email = $1`, [staffAccount('l2').email]);
  await dbRows(
    `insert into hdp_broadcasts (problem_id, author_id, kind, source_locale, body, recipients_count, org_count, delivered_count, failed_count, attempt_count, confirmed_on, sent_on, status)
     values ($1, $2, 'update', 'ru', '{"ru": "Нашли причину."}', 3, 2, 2, 1, 25, now() - interval '49 hours', now(), 'partial')`,
    [problem!.problem_id, author!.id],
  );
  await page.goto(`/ru/agent/problems/${problem!.number}?tab=updates`);
  const updates = page.getByTestId('problem-updates');
  await expect(updates.getByText('Доставлено частично')).toBeVisible();
  await expect(updates).toContainText('Доставлено 2 из 3, организаций: 2');
  await expect(updates.getByTestId('broadcast-undelivered')).toHaveText('Не доставлено: 1 обращение. Повторы остановлены');
});
