import { expect, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';

// Блок "Тез ответил бы так" в режиме тени (решение 0450, план HG1; HDA1, часть К, находка Т1). Клиент ответа не видит,
// сотрудник видит текст с пометкой "AI, не проверено", итог проверки и источники и отмечает "Верно" или "Неверно" с
// записью в журнал аудита. Строку свободного ответа тест пишет в базу сам: модель и очередь здесь не участвуют, их
// проверяют интеграционные тесты hda-free-answer.

test.use({ storageState: storageStateOf('l2') });

const TEXT = 'Откройте «Склад» и нажмите «Пересчитать остатки». [1]';

test('сотрудник видит ответ тени с источником и отмечает "Верно"; клиент его не видит', async ({ browser, page }) => {
  const number = await createClientTicket(browser, 'Остаток на складе не совпадает с отчётом');
  const [ticket] = await dbRows<{ ticket_id: string; org_id: string }>(`select ticket_id, org_id from hdt_tickets where number = $1`, [number]);
  // Блок AI виден, когда помощник участвовал: обращение передано людям.
  await dbRows(
    `begin; set local session_replication_role = replica;
     update hdt_tickets set ai_state = 'handed_off', ai_handoff_reason = 'no_solution' where number = ${Number(number)}; commit`,
  );
  await dbRows(
    `insert into hda_free_answers (org_id, ticket_id, mode, locale, status, answer_text, sources)
     values ($1, $2, 'shadow', 'ru', 'passed', $3, $4::jsonb)`,
    [ticket!.org_id, ticket!.ticket_id, TEXT, JSON.stringify([{ ref: 1, kind: 'solution', id: '7d0c8f5e-2a6b-4c1e-9f3a-1b2c3d4e5f60', number: null, title: 'Остаток на складе не совпадает' }])],
  );

  await page.goto(`/ru/agent/tickets/${number}`);
  const block = page.getByTestId('free-answer');
  await expect(block).toBeVisible();
  await expect(block).toHaveAttribute('data-free-status', 'passed');
  await expect(block.getByText('AI, не проверено')).toBeVisible();
  await expect(block.getByText('Проверки пройдены')).toBeVisible();
  await expect(block.getByText(TEXT)).toBeVisible();
  await expect(block.getByText('[1] Остаток на складе не совпадает')).toBeVisible();

  await block.getByRole('button', { name: 'Верно', exact: true }).click();
  await expect(page.getByTestId('free-answer').locator('[data-free-verdict="correct"]')).toHaveText('Отмечено: верно');
  const [row] = await dbRows<{ verdict: string }>(`select verdict from hda_free_answers where ticket_id = $1`, [ticket!.ticket_id]);
  expect(row!.verdict).toBe('correct');
  expect(await dbRows(`select diff->>'verdict' as verdict from hdc_audit_log where object_id = $1 and action = 'ticket.free_answer_marked'`, [ticket!.ticket_id])).toEqual([{ verdict: 'correct' }]);

  // Клиент на своей странице обращения ответа тени не видит.
  const client = await browser.newContext({ storageState: CLIENT_STATE });
  const clientPage = await client.newPage();
  await clientPage.goto(`/ru/tickets/SUP-${number}`);
  await expect(clientPage.getByText('Пересчитать остатки')).toHaveCount(0);
  await client.close();
});
