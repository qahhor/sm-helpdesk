import { afterEach, beforeEach, expect, test } from 'vitest';
import { setLogSinkForTests } from '@/lib/log';
import { MemoryStorage, setStorageForTests } from '@/modules/hdc/testing';
import { runClientDataRetention } from '@/modules/hdt/api/retention';
import { staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { seedEverything } from './isolation/seed-everything';

// MR12 часть В (решения 0508, 0511): обращения организации, договор с которой кончился больше трёх лет назад, удаляет
// ночная задача со всеми связанными строками и файлами (ТЗ 14.6, решение 78). Удаление включает отдельная настройка
// retention.tickets_enabled, по умолчанию выключенная: включается после ответа юриста. Удалять может только система и
// только такие обращения: это держат политики базы, а не только код. Журнал аудита остаётся.

const SYSTEM = { type: 'system', job: 'retention.client_data' } as const;
let f: Awaited<ReturnType<typeof seedEverything>>;
let storage: MemoryStorage;

beforeEach(async () => {
  f = await seedEverything();
  storage = new MemoryStorage();
  setStorageForTests(storage);
  setLogSinkForTests(() => undefined);
  await pools.root.query(`delete from hdc_settings where code like 'retention.%'`);
  // Файлы вложений лежат в хранилище: задача удаляет их до строк.
  for (const row of (await pools.root.query(`select storage_key from hdt_attachments`)).rows) await storage.put(row.storage_key, Buffer.from('x'), 'image/png');
});
afterEach(() => {
  setStorageForTests(null);
  setLogSinkForTests(null);
});

const enable = () => pools.root.query(`insert into hdc_settings (code, value) values ('retention.tickets_enabled', 'true'::jsonb) on conflict (code) do update set value = excluded.value`);
const endContract = (orgId: string, daysAgo: number) => pools.root.query(`update hdu_organizations set contract_ends_on = current_date - $2::int where org_id = $1`, [orgId, daysAgo]);
const ticketsOf = async (orgId: string) => (await pools.root.query(`select count(*)::int as n from hdt_tickets where org_id = $1`, [orgId])).rows[0].n as number;

/** Таблицы, которые ссылаются на обращения, сообщения и вложения, и вид ссылки. Новая ссылка требует решения здесь. */
const REFERENCES: Record<string, 'purge' | 'cascade' | 'set_null'> = {
  hda_agent_events: 'purge',
  hda_agent_tokens: 'purge',
  hda_ai_actions: 'purge',
  hda_candidate_sources: 'purge',
  hda_code_analysis_requests: 'purge',
  hda_free_answers: 'purge',
  hda_message_translations: 'purge',
  hda_reply_translations: 'purge',
  hda_ticket_summaries: 'purge',
  hda_triage_suggestions: 'purge',
  hdc_domain_events: 'purge',
  hdh_calls: 'set_null',
  hdh_call_transcripts: 'cascade',
  hdh_inbound: 'set_null',
  hdh_message_refs: 'cascade',
  hdh_ticket_links: 'cascade',
  hdh_visitor_sessions: 'set_null',
  hdk_article_sources: 'purge',
  hdk_deflection_events: 'purge',
  hdk_release_links: 'cascade',
  hdn_email_inbound: 'purge',
  hdn_email_threads: 'purge',
  hdn_notifications: 'purge',
  hdn_outbox: 'purge',
  hdp_problem_proposals: 'purge',
  hdt_attachments: 'purge',
  hdt_care_events: 'set_null',
  hdt_contacts: 'cascade',
  hdt_contact_gates: 'cascade',
  hdt_mentions: 'purge',
  hdt_message_originals: 'purge',
  hdt_qa_reviews: 'cascade',
  hdt_repeat_reviews: 'cascade',
  hdt_reply_drafts: 'purge',
  hdt_team_items: 'cascade',
  hdt_ticket_events: 'purge',
  hdt_ticket_line_transfers: 'purge',
  hdt_ticket_messages: 'purge',
  hdt_ticket_presence: 'purge',
  hdt_ticket_reads: 'purge',
  hdt_tickets: 'purge',
  hdt_ticket_tags: 'purge',
  hdt_ticket_watchers: 'purge',
  hdw_dev_task_links: 'purge',
  hdw_rule_runs: 'purge',
  hdw_webhook_deliveries: 'purge',
};

test('каждая ссылка на обращение, сообщение и вложение учтена: удаление функцией, каскад или обнуление', async () => {
  const { rows } = await pools.root.query(`
    select c.conrelid::regclass::text as child, c.confdeltype as action
      from pg_constraint c
     where c.contype = 'f' and c.confrelid in ('hdt_tickets'::regclass, 'hdt_ticket_messages'::regclass, 'hdt_attachments'::regclass)`);
  const kinds = new Map<string, Set<string>>();
  for (const row of rows) kinds.set(row.child, (kinds.get(row.child) ?? new Set()).add(row.action === 'c' ? 'cascade' : row.action === 'n' ? 'set_null' : 'purge'));
  expect([...kinds.keys()].sort()).toEqual(Object.keys(REFERENCES).sort());
  for (const [table, kind] of Object.entries(REFERENCES)) {
    // Таблица с удалением функцией может иметь и каскадную ссылку (на сообщение), но не наоборот.
    if (kind === 'purge') expect(kinds.get(table), table).toContain('purge');
    else expect([...kinds.get(table)!], table).toEqual([kind]);
  }
  const body = (await pools.root.query(`select prosrc from pg_proc where proname = 'hdt_purge_tickets'`)).rows[0]?.prosrc as string;
  for (const [table, kind] of Object.entries(REFERENCES)) if (kind === 'purge') expect(body, table).toMatch(new RegExp(`DELETE FROM ${table}\\b`));
});

test('настройка удаления обращений выключена по умолчанию: прогон только считает, строки и файлы на месте', async () => {
  await endContract(f.orgA.orgId, 1200);
  const before = await ticketsOf(f.orgA.orgId);
  const report = await runClientDataRetention(SYSTEM);
  expect(report).toMatchObject({ orgsDue: 1, ticketsDue: before, ticketsDeleted: 0 });
  expect(await ticketsOf(f.orgA.orgId)).toBe(before);
  // Удаление вложений (retention.client_data_enabled) удаление обращений не включает.
  await pools.root.query(`insert into hdc_settings (code, value) values ('retention.client_data_enabled', 'true'::jsonb)`);
  expect((await runClientDataRetention(SYSTEM)).ticketsDeleted).toBe(0);
  expect(await ticketsOf(f.orgA.orgId)).toBe(before);
});

test('включённое удаление: обращения организации с договором, кончившимся больше 3 лет назад, удалены со связанными строками и файлами; остальное на месте; журнал аудита остаётся', async () => {
  await endContract(f.orgA.orgId, 1200);
  await enable();
  const removedTickets = (await pools.root.query(`select ticket_id from hdt_tickets where org_id = $1`, [f.orgA.orgId])).rows.map((r) => r.ticket_id as string);
  const files = (await pools.root.query(`select storage_key from hdt_attachments where ticket_id = any($1::uuid[])`, [removedTickets])).rows.map((r) => r.storage_key as string);
  const otherFiles = (await pools.root.query(`select storage_key from hdt_attachments where ticket_id is null or not ticket_id = any($1::uuid[])`, [removedTickets])).rows.map((r) => r.storage_key as string);
  const keptTickets = await ticketsOf(f.orgB.orgId);
  const auditBefore = (await pools.root.query(`select count(*)::int as n from hdc_audit_log`)).rows[0].n as number;
  expect(removedTickets.length).toBeGreaterThan(0);
  // Проверяем, что в наборе действительно есть командные записи этой организации до удаления.
  expect((await pools.root.query('select 1 from hdt_team_items where ticket_id = any($1::uuid[])', [removedTickets])).rows.length).toBeGreaterThan(0);
  // RET1. Очистка обращений снимает ссылку в истории, само событие остаётся в деле.
  const linked = await pools.root.query(
    `update hdt_care_events set ticket_id = $1 where org_id = $2 returning event_id, case_id`,
    [removedTickets[0], f.orgA.orgId],
  );
  expect(linked.rowCount).toBe(1);

  const report = await runClientDataRetention(SYSTEM);
  expect(report).toMatchObject({ orgsDue: 1, ticketsDue: removedTickets.length, ticketsDeleted: removedTickets.length, ticketFilesFailed: 0 });
  expect(await ticketsOf(f.orgA.orgId)).toBe(0);
  expect(await ticketsOf(f.orgB.orgId)).toBe(keptTickets);
  const kept = await pools.root.query(
    `select event_id, case_id, ticket_id from hdt_care_events where event_id = $1`,
    [linked.rows[0].event_id],
  );
  expect(kept.rows).toEqual([{ ...linked.rows[0], ticket_id: null }]);
  // Ни в одной таблице со ссылкой на обращение не осталось строк удалённых обращений.
  for (const table of Object.keys(REFERENCES).filter((t) => t !== 'hdt_mentions')) {
    const column = (await pools.root.query(`select 1 from information_schema.columns where table_name = $1 and column_name = 'ticket_id'`, [table])).rowCount ? 'ticket_id' : null;
    if (!column) continue;
    expect((await pools.root.query(`select count(*)::int as n from ${table} where ticket_id = any($1::uuid[])`, [removedTickets])).rows[0].n, table).toBe(0);
  }
  for (const key of files) expect(await storage.head(key), key).toBeFalsy();
  for (const key of otherFiles) expect(await storage.head(key), key).toBeTruthy();
  // Журнал аудита не удаляется; прогон добавляет одну запись с числом, без содержания.
  const audit = (await pools.root.query(`select diff, org_id from hdc_audit_log where action = 'retention.tickets_deleted'`)).rows;
  expect(audit).toEqual([{ diff: { count: removedTickets.length, olderThanYears: 3 }, org_id: null }]);
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log`)).rows[0].n).toBe(auditBefore + 1);
  // Повтор: удалять нечего, новой записи нет.
  expect((await runClientDataRetention(SYSTEM)).ticketsDeleted).toBe(0);
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log where action = 'retention.tickets_deleted'`)).rows[0].n).toBe(1);
});

test('договор кончился меньше 3 лет назад или не кончился: обращения не трогаются', async () => {
  await endContract(f.orgA.orgId, 1000);
  await enable();
  const before = await ticketsOf(f.orgA.orgId);
  const report = await runClientDataRetention(SYSTEM);
  expect(report).toMatchObject({ orgsDue: 0, ticketsDeleted: 0 });
  expect(await ticketsOf(f.orgA.orgId)).toBe(before);
});

test('база сама держит границу: система не удаляет обращение действующей организации, сотрудник и клиент не удаляют ничего', async () => {
  await endContract(f.orgB.orgId, 1200);
  const active = f.tickets.aOrg.ticketId;
  const expired = f.tickets.bOrg.ticketId;
  // Функция удаления пропускает обращения, которые не подошли по сроку.
  const purged = await asActor(pools.app, { type: 'system', job: 'test' }, (c) => c.query(`select app.hdt_purge_tickets(array[$1]::uuid[]) as n`, [active]));
  expect(purged.rows[0].n).toBe(0);
  // Прямое удаление системой строки действующей организации политика не пропускает.
  const direct = await asActor(pools.app, { type: 'system', job: 'test' }, (c) => c.query(`delete from hdt_ticket_events where ticket_id = $1`, [active]));
  expect(direct.rowCount).toBe(0);
  // Сотрудник с правом записи и клиент не удаляют ни одной строки, даже по сроку.
  for (const actor of [staffCtx(f.care).actor, staffCtx(f.l1).actor, f.bAdmin.actor]) {
    await expect(asActor(pools.app, actor, (c) => c.query(`select app.hdt_purge_tickets(array[$1]::uuid[])`, [expired]))).rejects.toThrow();
    for (const table of ['hdt_tickets', 'hdt_ticket_messages', 'hdt_ticket_events']) {
      const result = await asActor(pools.app, actor, (c) => c.query(`delete from ${table} where ticket_id = $1`, [expired])).catch(() => ({ rowCount: 0 }));
      expect(result.rowCount, `${table}`).toBe(0);
    }
  }
  expect(await ticketsOf(f.orgB.orgId)).toBeGreaterThan(0);
});

test('сбой хранилища: обращение с неудалённым файлом остаётся до следующего прогона, остальные удаляются', async () => {
  await endContract(f.orgA.orgId, 1200);
  await enable();
  const withFile = (await pools.root.query(`select ticket_id, storage_key from hdt_attachments a where a.org_id = $1 and a.ticket_id is not null limit 1`, [f.orgA.orgId])).rows[0] as { ticket_id: string; storage_key: string };
  const remove = storage.remove.bind(storage);
  storage.remove = async (key: string) => {
    if (key === withFile.storage_key) throw new Error('storage down');
    return remove(key);
  };
  const report = await runClientDataRetention(SYSTEM);
  expect(report.ticketFilesFailed).toBeGreaterThanOrEqual(1);
  expect((await pools.root.query(`select ticket_id from hdt_tickets where org_id = $1`, [f.orgA.orgId])).rows.map((r) => r.ticket_id)).toEqual([withFile.ticket_id]);
  storage.remove = remove;
  const again = await runClientDataRetention(SYSTEM);
  expect(again).toMatchObject({ ticketsDeleted: 1, ticketFilesFailed: 0 });
  expect(await ticketsOf(f.orgA.orgId)).toBe(0);
});
