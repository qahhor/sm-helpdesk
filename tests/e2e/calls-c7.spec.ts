import { createHash, randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount, storageStateOf } from './helpers/staff';

// Веха C7, задача 18 (план C7, решения 1-9; решение 0273): запись и расшифровка звонка на заглушках. Администратор со
// свежим входом включает запись с основанием; АТС присылает завершённый звонок со ссылкой на запись (вебхук, разбор
// фоновым процессом); сотрудник линии видит "Прослушать запись" (переход 303 на узел АТС с записью в журнале) и
// "Расшифровать"; текст открывается по "Показать расшифровку" с пометкой "машинная"; выключение записи убирает кнопки.
// Сервис расшифровки KotibAI в браузерных тестах не подключён (решение 0273, "Цена ошибки"): тогда вместо кнопки
// "Расшифровать" видна подсказка "не подключён", а готовая расшифровка ставится строкой в базе, как её записала бы
// задача channel.transcribe.

const RECORD_URL = 'https://smartup.onpbx.ru/records/e2e-c7.mp3';
const TEXT = 'Клиент просит перезвонить после обеда';

test('C7: запись и расшифровка звонка - включение администратором, "Прослушать", "Расшифровать", пометка "машинная", выключение убирает кнопки', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'настройки и карточка одни на всех ширинах');
  test.setTimeout(180_000);
  const stamp = Date.now();

  // Аккаунт АТС с известным ключом вебхука. Обратной проверки звонка у настоящего клиента АТС нет (решение 0271,
  // ответ 3), поэтому новый звонок принимается только с адреса из настроек аккаунта: запросы теста идут с localhost.
  const key = randomBytes(32).toString('base64url');
  const keyHash = createHash('sha256').update(key, 'utf8').digest('hex');
  const config = JSON.stringify({ domain: 'smartup.onpbx.ru', allowedIps: ['127.0.0.1', '::1'], originate: false });
  await dbRows(`insert into hdh_accounts (kind, name, webhook_key_hash, secret_ref, config) values ('pbx', 'АТС поддержки', $1, 'ONLINEPBX_API_KEY', $2::jsonb) on conflict do nothing`, [keyHash, config]);
  await dbRows(`update hdh_accounts set webhook_key_hash = $1, config = $2::jsonb, status = 'active' where kind = 'pbx'`, [keyHash, config]);
  await dbRows(`delete from hdc_settings where code in ('telephony.recording', 'telephony.transcription', 'telephony.recording_hosts')`);

  // Администратор включает запись и расшифровку с основанием.
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/channels#pbx-recording');
  const section = page.locator('[data-recording-section]');
  await expect(section.locator('[data-recording-state]')).toHaveAttribute('data-recording-state', 'off');
  await section.getByLabel('Хранить ссылки на записи разговоров').check();
  await section.getByLabel('Машинная расшифровка по кнопке').check();
  await section.getByLabel('Основание').fill(`Заключение юриста № 7 от 08.12.2026 (${stamp})`);
  await section.getByRole('button', { name: 'Сохранить' }).click();
  // Итог виден в самом разделе, куда ведёт якорь (проверка C7, И5).
  await expect(page.locator('[data-recording-section]').getByText('Настройки записи и расшифровки сохранены.')).toBeVisible();
  await expect(page.locator('[data-recording-state]')).toHaveAttribute('data-recording-state', 'on');

  // АТС присылает разговор с записью: начало, ответ, завершение со ссылкой.
  const uuid = `e2e-c7-${stamp}`;
  // Внутренний номер без сотрудника: звонок не попадает в карточку звонка сотрудника l1, которую параллельно
  // проверяет calls-c6.spec.ts (номер 101).
  const base = { uuid, direction: 'inbound', caller: '998901110717', callee: '177' };
  const now = Math.floor(Date.now() / 1000);
  for (const event of [
    { event: 'call-start', ...base, date: now - 60 },
    { event: 'call-answered', ...base, date: now - 50 },
    { event: 'call-end', ...base, date: now, call_duration: '60', dialog_duration: '50', download_url: RECORD_URL },
  ]) {
    const response = await page.request.post(`/api/webhooks/telephony/${key}`, { data: event, headers: { 'x-forwarded-for': '127.0.0.1' } });
    expect(response.status()).toBe(200);
  }
  await expect
    .poll(async () => (await dbRows(`select 1 from hdh_call_recordings r join hdh_calls c on c.call_id = r.call_id where c.external_call_id = $1`, [uuid])).length, { timeout: 30_000 })
    .toBe(1);
  const [call] = await dbRows<{ call_id: string }>(`select call_id from hdh_calls where external_call_id = $1`, [uuid]);
  // Ссылка АТС в базе только шифром: в сыром событии и в строке звонка её нет.
  expect(await dbRows(`select 1 from hdh_inbound where raw::text like '%' || $1 || '%'`, ['e2e-c7.mp3'])).toEqual([]);

  // Сотрудник линии: столбец "Запись" в разделе "Звонки" и страница записи звонка.
  const staffContext = await browser.newContext({ storageState: storageStateOf('l1') });
  const staff = await staffContext.newPage();
  await staff.goto('/ru/agent/calls');
  await expect(staff.locator('[data-call-media-cell]').first()).toBeVisible();
  await staff.goto(`/ru/agent/calls/${call!.call_id}`);
  const listen = staff.locator('[data-call-listen]');
  await expect(listen).toHaveText('Прослушать запись');
  await expect(listen).toHaveAttribute('target', '_blank');
  await expect(listen).toHaveAttribute('rel', /noreferrer/);

  // "Прослушать": переход самого сотрудника получает 303 на узел АТС и запись в журнале аудита.
  const listened = await staff.request.get(`/api/calls/${call!.call_id}/recording`, {
    maxRedirects: 0,
    headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate', 'sec-fetch-user': '?1', 'sec-fetch-dest': 'document' },
  });
  expect(listened.status()).toBe(303);
  expect(listened.headers()['location']).toBe(RECORD_URL);
  expect(listened.headers()['cache-control']).toContain('no-store');
  await expect.poll(async () => (await dbRows(`select 1 from hdc_audit_log where action = 'call.recording_listened' and object_id = $1`, [call!.call_id])).length).toBe(1);

  // "Расшифровать": при подключённом сервисе кнопка ставит задачу; в браузерных тестах сервис не подключён.
  const transcribe = staff.getByRole('button', { name: 'Расшифровать' });
  if (await transcribe.isVisible()) {
    await transcribe.click();
    await expect(staff.getByText('Расшифровка поставлена в очередь.')).toBeVisible();
  } else {
    await expect(staff.getByText('Сервис расшифровки не подключён.')).toBeVisible();
  }
  // Готовая машинная расшифровка, как её пишет задача channel.transcribe.
  await dbRows(
    `insert into hdh_call_transcripts (call_id, provider, state, body, is_machine, delete_after) select $1, 'memory', 'done', $2, true, now() + interval '365 days'
      where not exists (select 1 from hdh_call_transcripts where call_id = $1)`,
    [call!.call_id, TEXT],
  );
  await dbRows(`update hdh_call_transcripts set state = 'done', body = $2, is_machine = true where call_id = $1`, [call!.call_id, TEXT]);
  await staff.reload();
  // Без нажатия текста на странице нет; ссылка без предзагрузки (И11), открытие в журнале.
  await expect(staff.getByText(TEXT)).toHaveCount(0);
  expect(await dbRows(`select 1 from hdc_audit_log where action = 'call.transcript_read' and object_id = $1`, [call!.call_id])).toEqual([]);
  await staff.getByRole('link', { name: 'Показать расшифровку' }).click();
  const text = staff.locator('[data-transcript-text]');
  await expect(text).toContainText(TEXT);
  await expect(text).toContainText('Машинная расшифровка, возможны ошибки');
  await expect.poll(async () => (await dbRows(`select 1 from hdc_audit_log where action = 'call.transcript_read' and object_id = $1`, [call!.call_id])).length).toBe(1);

  // Администратор выключает запись (основание не нужно): кнопок прослушивания и расшифровки звонка больше нет.
  await page.goto('/ru/agent/settings/channels#pbx-recording');
  await page.locator('[data-recording-section]').getByLabel('Хранить ссылки на записи разговоров').uncheck();
  await page.locator('[data-recording-section]').getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.locator('[data-recording-state]')).toHaveAttribute('data-recording-state', 'off');
  await staff.goto(`/ru/agent/calls/${call!.call_id}`);
  await expect(staff.locator('[data-call-listen]')).toHaveCount(0);
  await expect(staff.getByRole('button', { name: 'Расшифровать' })).toHaveCount(0);
  await expect(staff.getByText('Запись разговоров выключена в настройках.')).toBeVisible();
  const denied = await staff.request.get(`/api/calls/${call!.call_id}/recording`, {
    maxRedirects: 0,
    headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate', 'sec-fetch-user': '?1', 'sec-fetch-dest': 'document' },
  });
  expect(denied.status()).toBe(404);
  await staffContext.close();
  await dbRows(`delete from hdc_settings where code in ('telephony.recording', 'telephony.transcription')`);
});
