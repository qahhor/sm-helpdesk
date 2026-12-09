import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { E2E_PBX_KEY, e2ePbxAccount } from './helpers/pbx';
import { staffAccount, storageStateOf } from './helpers/staff';

// Веха CA, поток Б, задача Б6 (ТЗ 19.12 SC7, CH-48, CH-51; решение 0312): сценарий SC7 в браузере на заглушке АТС
// (HUB_TEST_PBX=1). Пропущенный звонок с неизвестного номера приходит вебхуком АТС и разбирается фоновым процессом:
// обращение в "Неопознанных" со сроком перезвона и номером для перезвона. Сотрудник с внутренним номером нажимает
// "Позвонить клиенту" (звонок из обращения включён в настройках аккаунта АТС при подготовке), заглушка АТС принимает
// звонок, строка звонка сразу привязана к обращению; события исходящего звонка дают событие "звонок" в истории.

const SERVICE_ORG_ID = '00000000-0000-7000-8000-000000000001';

test('SC7: пропущенный с неизвестного номера, обращение в "Неопознанных" со сроком перезвона, "Позвонить клиенту", звонок привязан к обращению', async ({ browser, request }, info) => {
  test.skip(info.project.name !== 'desktop', 'сценарий один на всех ширинах');
  test.setTimeout(150_000);
  const stamp = Date.now();
  await e2ePbxAccount();
  // Внутренний номер сотрудника поддержки: свой номер теста, карточки звонков других тестов (101) не задеваются.
  const [care] = await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [staffAccount('care').email]);
  await dbRows(`delete from hdh_staff_extensions where extension = '188' and user_id <> $1`, [care!.id]);
  await dbRows(`insert into hdh_staff_extensions (user_id, extension) values ($1, '188') on conflict (user_id) do update set extension = '188'`, [care!.id]);

  const post = async (event: Record<string, unknown>) => {
    const response = await request.post(`/api/webhooks/telephony/${E2E_PBX_KEY}`, { data: event, headers: { 'x-forwarded-for': '127.0.0.1' } });
    expect(response.status()).toBe(200);
  };
  // Неизвестный номер звонит 30 секунд, никто не ответил.
  const caller = `99890${String(stamp).slice(-7)}`;
  const missed = `e2e-sc7-missed-${stamp}`;
  const now = Math.floor(Date.now() / 1000);
  await post({ event: 'call-start', uuid: missed, direction: 'inbound', caller, callee: '712000000', date: now - 30 });
  await post({ event: 'call-end', uuid: missed, direction: 'inbound', caller, callee: '712000000', date: now, call_duration: '30', dialog_duration: '0' });

  let number = 0;
  await expect
    .poll(
      async () => {
        const [row] = await dbRows<{ number: number | null }>(`select t.number::int as number from hdh_calls c left join hdt_tickets t on t.ticket_id = c.ticket_id where c.external_call_id = $1 and c.status = 'missed'`, [missed]);
        number = row?.number ?? 0;
        return number;
      },
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0);
  const [ticket] = await dbRows<{ ticket_id: string; org_id: string; source: string; callback_sla_on: Date | null }>(`select ticket_id, org_id, source, callback_sla_on from hdt_tickets where number = $1`, [number]);
  expect(ticket).toMatchObject({ org_id: SERVICE_ORG_ID, source: 'phone' });
  expect(ticket!.callback_sla_on).not.toBeNull();

  const context = await browser.newContext({ storageState: storageStateOf('care') });
  const page = await context.newPage();
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1 })).toContainText('Пропущенный звонок');
  // Сведения обращения парами "название, значение" (U1-6, решение 0306): название в dt, номер в dd рядом.
  await expect(main.locator('dt', { hasText: 'Номер для перезвона' })).toBeVisible();
  await expect(main.locator('[data-callback-number]')).toHaveText(/^\+998\d{9}$/);

  // "Позвонить клиенту" в меню "Ещё" шапки обращения (решение 0300): АТС звонит на внутренний номер 188, затем
  // клиенту; строка звонка привязана к обращению.
  await main.locator('[data-menu="more"] summary').click();
  await main.locator('[data-call-from-ticket]').getByRole('button', { name: 'Позвонить клиенту' }).click();
  let callId = '';
  await expect
    .poll(
      async () => {
        const [row] = await dbRows<{ call_id: string }>(`select call_id from hdh_calls where ticket_id = $1 and direction = 'out' and extension = '188'`, [ticket!.ticket_id]);
        callId = row?.call_id ?? '';
        return callId;
      },
      { timeout: 20_000 },
    )
    .not.toBe('');
  // Запись аудита пишется следом за строкой звонка, отдельной транзакцией.
  await expect.poll(async () => (await dbRows(`select 1 from hdc_audit_log where action = 'call.originated' and object_id = $1`, [callId])).length, { timeout: 10_000 }).toBe(1);

  // АТС присылает события исходящего звонка: первое присоединяется к строке, завершение пишет событие "звонок".
  const outgoing = `e2e-sc7-out-${stamp}`;
  const at = Math.floor(Date.now() / 1000);
  await post({ event: 'call-start', uuid: outgoing, direction: 'outbound', caller: '188', callee: caller, date: at });
  await post({ event: 'call-answered', uuid: outgoing, direction: 'outbound', caller: '188', callee: caller, date: at + 5 });
  await post({ event: 'call-end', uuid: outgoing, direction: 'outbound', caller: '188', callee: caller, date: at + 70, call_duration: '70', dialog_duration: '65' });
  await expect
    .poll(async () => (await dbRows<{ status: string; ticket_id: string }>(`select status, ticket_id from hdh_calls where external_call_id = $1`, [outgoing]))[0] ?? null, { timeout: 30_000 })
    .toEqual({ status: 'ended', ticket_id: ticket!.ticket_id });
  await page.reload();
  await expect(main.getByText('исходящий звонок, 1 мин 5 с')).toBeVisible({ timeout: 15_000 });
  // Завершённый звонок из обращения без итога держит карточку звонка у сотрудника 30 минут (CH-46): у care она
  // появлялась во всех параллельных тестах этой роли и мешала им (полная проверка UX3, 09.12.2026). Итог закрывает
  // карточку, как у сотрудника после разговора.
  await dbRows(`update hdh_calls set summary = 'Проверка SC7' where call_id = $1 or external_call_id = $2`, [callId, outgoing]);
  await context.close();
});
