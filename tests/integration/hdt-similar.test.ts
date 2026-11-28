import { beforeEach, expect, test } from 'vitest';
import type { StaffContext } from '@/modules/hdu/api';
import { similarTickets } from '@/modules/hdt/api';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Похожие обращения на странице обращения сотрудника (волна 9, задача 2; FR-AG-05, образец 8.4; решения 5-7 плана W9).
// Запрос идёт под актором сотрудника, политика RLS hdt_tickets_internal_select решает, что видно: строка, скрытая от
// сотрудника политикой, в блок не попадает. Порядок как у инструмента MCP similar_tickets: сначала та же сигнатура,
// затем тот же модуль с общими словами темы. Само обращение, слитые дубли и "Неопознанные" не показываются.

const SERVICE_ORG_ID = '00000000-0000-7000-8000-000000000001';
const SIGNATURE = 'a'.repeat(32);
const OTHER_SIGNATURE = 'b'.repeat(32);

let f: Fixture;
let moduleId: string;

beforeEach(async () => {
  f = await seedTwoOrgs();
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('warehouse', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`insert into hdu_organizations (org_id, name, kind) values ($1, 'Неопознанные', 'service') on conflict (org_id) do nothing`, [SERVICE_ORG_ID]);
  // Основное обращение: накладная склада, сигнатура и модуль.
  await pools.root.query(`update hdt_tickets set title = 'Накладная склада не проводится', error_signature = $2, module_id = $3 where ticket_id = $1`, [
    f.tickets.aOrg.ticketId,
    SIGNATURE,
    moduleId,
  ]);
});

/** Обращение с темой, сигнатурой и модулем; созданные позже новее (время начала транзакции). */
async function ticket(orgId: string, authorId: string, title: string, opts: { signature?: string | null; module?: boolean } = {}) {
  const r = await pools.root.query(
    `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, error_signature, module_id)
     values ($1, $2, 'bug', 'major', 'p2', $6, $3, $3, 'ru', 'portal', $4, $5) returning ticket_id, number`,
    // В служебной организации обращение только личное (проверка базы).
    [orgId, authorId, title, opts.signature ?? null, opts.module ? moduleId : null, orgId === SERVICE_ORG_ID ? 'private' : 'org'],
  );
  return { ticketId: r.rows[0].ticket_id as string, number: Number(r.rows[0].number) };
}

const base = () => ({ ticketId: f.tickets.aOrg.ticketId });
const numbers = (items: { number: number }[]) => items.map((item) => item.number);

test('same signature tickets come first, then same module with shared words, at most 5', async () => {
  const sigOld = await ticket(f.orgA.orgId, f.aUser.userId, 'Совсем другая тема', { signature: SIGNATURE });
  const sigNew = await ticket(f.orgB.orgId, f.bUser.userId, 'Ошибка при печати', { signature: SIGNATURE });
  const one = await ticket(f.orgA.orgId, f.aUser.userId, 'Накладная не открывается', { module: true });
  const three = await ticket(f.orgB.orgId, f.bUser.userId, 'Накладная склада не проводится утром', { module: true });
  const two = await ticket(f.orgA.orgId, f.aUser.userId, 'Накладная склада пустая', { module: true });
  const oneMore = await ticket(f.orgA.orgId, f.aUser.userId, 'Склада нет в списке', { module: true });
  // Без общих слов темы и с другой сигнатурой: не похожи.
  const none = await ticket(f.orgA.orgId, f.aUser.userId, 'Отчёт по кассе', { module: true });
  const otherSig = await ticket(f.orgA.orgId, f.aUser.userId, 'Тоже про накладную', { signature: OTHER_SIGNATURE });
  const items = await similarTickets(staffCtx(f.l1), base());
  // Сигнатура: новые первыми. Модуль: больше общих слов выше, при равенстве новые первыми; не больше 5.
  expect(numbers(items)).toEqual([sigNew.number, sigOld.number, three.number, two.number, oneMore.number]);
  expect(numbers(items)).not.toContain(one.number);
  expect(numbers(items)).not.toContain(none.number);
  expect(numbers(items)).not.toContain(otherSig.number);
  expect(items.slice(0, 2).every((item) => item.signatureMatch)).toBe(true);
  expect(items.slice(2).some((item) => item.signatureMatch)).toBe(false);
  // Без сигнатуры и модуля похожих нет.
  await pools.root.query(`update hdt_tickets set error_signature = null, module_id = null where ticket_id = $1`, [f.tickets.aOrg.ticketId]);
  expect(await similarTickets(staffCtx(f.l1), base())).toEqual([]);
});

test('the ticket itself, merged duplicates and Unidentified tickets are excluded', async () => {
  const merged = await ticket(f.orgA.orgId, f.aUser.userId, 'Накладная склада не проводится', { signature: SIGNATURE, module: true });
  await pools.root.query(`update hdt_tickets set merged_into_id = $2 where ticket_id = $1`, [merged.ticketId, f.tickets.aOrg.ticketId]);
  const unidentified = await ticket(SERVICE_ORG_ID, f.aUser.userId, 'Накладная склада не проводится', { signature: SIGNATURE, module: true });
  const kept = await ticket(f.orgA.orgId, f.aUser.userId, 'Накладная склада', { signature: SIGNATURE });
  const items = await similarTickets(staffCtx(f.l1), base());
  expect(numbers(items)).toEqual([kept.number]);
  expect(numbers(items)).not.toContain(f.tickets.aOrg.number);
  expect(numbers(items)).not.toContain(merged.number);
  expect(numbers(items)).not.toContain(unidentified.number);
});

test('runs under the staff actor: a client, agent or system actor is refused', async () => {
  await ticket(f.orgA.orgId, f.aUser.userId, 'Накладная склада', { signature: SIGNATURE });
  const client = await clientCtx(f.aUser);
  await expect(similarTickets(client as unknown as StaffContext, base())).rejects.toMatchObject({ code: 'forbidden' });
  const admin = await clientCtx(f.aAdmin);
  await expect(similarTickets(admin as unknown as StaffContext, base())).rejects.toMatchObject({ code: 'forbidden' });
  const agent = { actor: { type: 'agent', tokenId: f.l1.userId, userId: f.l1.userId, tools: [], ticketId: null } } as unknown as StaffContext;
  await expect(similarTickets(agent, base())).rejects.toMatchObject({ code: 'forbidden' });
  const system = { actor: { type: 'system', job: 'tickets.minute' } } as unknown as StaffContext;
  await expect(similarTickets(system, base())).rejects.toMatchObject({ code: 'forbidden' });
  // Учётная запись AI-сотрудника в рабочее место не входит.
  await expect(similarTickets(staffCtx(await staffWithRole('agent_bot')), base())).rejects.toMatchObject({ code: 'forbidden' });
  await expect(similarTickets(staffCtx(f.l1), { ticketId: 'не номер' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(similarTickets(staffCtx(f.l1), { ...base(), orgId: f.orgB.orgId })).rejects.toMatchObject({ code: 'invalid_input' });
  // Все роли людей видят блок.
  for (const role of ['agent_l1', 'agent_l2', 'care', 'product', 'admin'] as const) {
    expect(await similarTickets(staffCtx(await staffWithRole(role)), base()), role).toHaveLength(1);
  }
});

test('rows hidden from the staff actor by RLS do not reach the block', async () => {
  const fromB = await ticket(f.orgB.orgId, f.bUser.userId, 'Накладная склада', { signature: SIGNATURE });
  const fromA = await ticket(f.orgA.orgId, f.aUser.userId, 'Накладная склада', { signature: SIGNATURE });
  expect(numbers(await similarTickets(staffCtx(f.l1), base()))).toEqual([fromA.number, fromB.number]);
  expect(numbers(await similarTickets(staffCtx(f.l1), { ticketId: fromB.ticketId }))).toEqual([fromA.number, f.tickets.aOrg.number]);
  // Будущее сужение прав сотрудника: ограничительная политика только для актора staff прячет организацию Б. Функция
  // читает под актором сотрудника, а не системы или владельца, поэтому строка Б из блока пропадает. Политика живёт
  // только в этом тесте и удаляется в конце.
  await pools.root.query(
    `CREATE POLICY hdt_tickets_test_narrow_select ON hdt_tickets AS RESTRICTIVE FOR SELECT TO hub_app
       USING (current_setting('app.actor_type', true) IS DISTINCT FROM 'staff' OR org_id <> '${f.orgB.orgId}'::uuid)`,
  );
  try {
    expect(numbers(await similarTickets(staffCtx(f.l1), base()))).toEqual([fromA.number]);
    // Само обращение не видно сотруднику: блока нет, хотя похожие в организации А ему видны.
    expect(await similarTickets(staffCtx(f.l1), { ticketId: fromB.ticketId })).toEqual([]);
  } finally {
    await pools.root.query(`DROP POLICY hdt_tickets_test_narrow_select ON hdt_tickets`);
  }
});

test('tickets of other organizations are shown to staff with the org name', async () => {
  const fromB = await ticket(f.orgB.orgId, f.bUser.userId, 'Накладная склада', { signature: SIGNATURE });
  const fromA = await ticket(f.orgA.orgId, f.aUser.userId, 'Накладная склада', { signature: SIGNATURE });
  const items = await similarTickets(staffCtx(f.care), base());
  expect(items).toEqual([
    expect.objectContaining({ number: fromA.number, title: 'Накладная склада', status: 'new', orgName: f.orgA.name, sameOrg: true, signatureMatch: true }),
    expect.objectContaining({ number: fromB.number, title: 'Накладная склада', status: 'new', orgName: f.orgB.name, sameOrg: false, signatureMatch: true }),
  ]);
  expect(items[0]!.createdOn).toBeInstanceOf(Date);
  // В строке нет описания, переписки и идентификаторов организации.
  expect(Object.keys(items[0]!).sort()).toEqual(['createdOn', 'number', 'orgName', 'sameOrg', 'signatureMatch', 'status', 'title']);
});
