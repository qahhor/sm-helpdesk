import { beforeEach, expect, test } from 'vitest';
import { type Actor } from '@/db/with-actor';
import { candidateMetrics, canSeeCandidateMetrics } from '@/modules/hda/api/candidate-metrics';
import { candidateCard, listCandidates, rejectCandidate } from '@/modules/hda/api/candidate-actions';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { canCreateSolutionFromTicket, createSolutionFromTicket } from '@/modules/hdk/api/from-ticket';
import { getKnowledgeMetrics } from '@/modules/hdk/api/metrics';
import { bindSolutionSignature, canBindSolutionSignatures, unbindSolutionSignature } from '@/modules/hdk/api/signatures';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { createTicket } from '@/modules/hdt/api';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { draft, member } from './helpers/kb-flow';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Волна W15, строка A1.1 (решение владельца 0221; решение 0224): права на сигнатуры ошибок, очередь кандидатов и
// решение из обращения идут от уровня в пространстве, а не от роли. Рецензент (уровень 3) получает их без роли
// черновика этапа 1; автор (уровень 2) сохраняет их только с ролью этапа 1; ниже уровня автора прав нет ни у кого.
// Сигнатура решения: пространство статьи; кандидаты: "Внутреннее" (туда ложится черновик из кандидата); сигнатура
// без решения: любое пространство с правом. Код спрашивает ту же функцию базы app.kb_can_bind, что и политики.

const LABELS = { what: 'Что видит пользователь', why: 'Почему так происходит', do: 'Что сделать' };
let serial = 0;
const newId = () => `sr${String(++serial).padStart(10, '0')}`;
let f: Fixture;
let moduleId: string;

const run = (actor: Actor, sql: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(sql, params)).then((r) => r.rowCount);
const rows = (actor: Actor, sql: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(sql, params)).then((r) => r.rows);
const hex = (ch: string) => ch.repeat(32);
const audit = (action: string, actorId: string) => pools.root.query(`select 1 from hdc_audit_log where action = $1 and actor_id = $2`, [action, actorId]).then((r) => r.rowCount);

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  setEmbedderForTests(createStubEmbedder());
  await pools.root.query(`delete from hdc_rate_limits where code like 'kb-%' or code like 'ticket-create%'`);
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('sr-${Date.now()}-${Math.random()}', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
});

async function resolvedTicket() {
  const created = await createTicket(await clientCtx(f.aUser), { description: 'ORA-20001: Остаток товара "Молоко" недостаточен', type: 'bug', impact: 'minor', locale: 'ru' });
  await pools.root.query(`update hdt_tickets set status = 'resolved' where ticket_id = $1`, [created.ticketId]);
  return created;
}
const candidate = async () => (await pools.root.query(`insert into hda_solution_candidates (locale, title) values ('ru', 'Реестр не выгружается') returning candidate_id`)).rows[0].candidate_id as string;

test('reviewer level without a stage 1 writer role creates a solution from a ticket and binds signatures (0221)', async () => {
  // product по умолчанию рецензент (3) в "Для клиентов" и в Справке, читатель (1) во "Внутреннем".
  const product = await staffWithRole('product');
  const ticket = await resolvedTicket();
  expect(await canCreateSolutionFromTicket(staffCtx(product))).toBe(true);
  const solution = await createSolutionFromTicket(staffCtx(product), { number: ticket.number }, () => LABELS, newId);
  expect(solution.created).toBe(true);
  // Сигнатуру обращения привязала та же транзакция.
  const bound = (await pools.root.query(`select s.signature_id from hdk_error_signatures s join hdk_articles a using (article_id) where a.number = $1`, [solution.number])).rows;
  expect(bound).toHaveLength(1);
  // Привязка по тексту и отвязка в редакторе, обе с записью журнала от имени сотрудника.
  const own = await draft(await staffWithRole('agent_l1'), moduleId, 'clients');
  expect(await bindSolutionSignature(staffCtx(product), { number: own.number, errorText: 'ORA-20002: Период закрыт' })).toEqual({ status: 'bound' });
  const sig = (await pools.root.query(`select signature_id from hdk_error_signatures where article_id = $1`, [own.articleId])).rows[0].signature_id as string;
  await unbindSolutionSignature(staffCtx(product), { number: own.number, signatureId: sig });
  expect((await pools.root.query(`select article_id from hdk_error_signatures where signature_id = $1`, [sig])).rows[0].article_id).toBeNull();
  // Две привязки: сигнатура обращения при создании решения и привязка в редакторе.
  expect(await audit('solution.signature_bound', product.userId)).toBe(2);
  expect(await audit('solution.signature_unbound', product.userId)).toBe(1);
  // "Создать решение" у частой ошибки без решения на странице показателей.
  const metrics = await getKnowledgeMetrics(staffCtx(product), { from: new Date(Date.now() - 86_400_000), to: new Date(Date.now() + 86_400_000) });
  expect(metrics.canCreate).toBe(true);
});

test('the right follows the space of the article: reviewer of one space binds nothing in another', async () => {
  const product = await staffWithRole('product');
  const internal = await draft(await staffWithRole('agent_l1'), moduleId, 'internal');
  await expect(bindSolutionSignature(staffCtx(product), { number: internal.number, errorText: 'ORA-20003: Нет доступа' })).rejects.toMatchObject({ code: 'forbidden' });
  // Форма привязки в редакторе есть ровно там, где запись примет база.
  expect(await canBindSolutionSignatures(staffCtx(product), { number: internal.number })).toBe(false);
  // База отвечает так же: вставка с решением "Внутреннего" и привязка свободной сигнатуры к нему отклонены.
  await expect(run(product.actor, `insert into hdk_error_signatures (article_id, signature) values ($1, $2)`, [internal.articleId, hex('a')])).rejects.toThrow(/row-level security/);
  await pools.root.query(`insert into hdk_error_signatures (signature) values ($1)`, [hex('b')]);
  await expect(run(product.actor, `update hdk_error_signatures set article_id = $1 where signature = $2`, [internal.articleId, hex('b')])).rejects.toThrow(/row-level security/);
  // В своём пространстве та же строка привязывается.
  const clients = await draft(await staffWithRole('agent_l1'), moduleId, 'clients');
  expect(await canBindSolutionSignatures(staffCtx(product), { number: clients.number })).toBe(true);
  expect(await run(product.actor, `update hdk_error_signatures set article_id = $1 where signature = $2`, [clients.articleId, hex('b')])).toBe(1);
  // Сигнатуру решения чужого пространства сотрудник не отвязывает и не меняет.
  await pools.root.query(`insert into hdk_error_signatures (article_id, signature) values ($1, $2)`, [internal.articleId, hex('c')]);
  expect(await run(product.actor, `update hdk_error_signatures set article_id = null where signature = $1`, [hex('c')])).toBe(0);
});

test('author level keeps the right only with a stage 1 writer role; below author nobody has it', async () => {
  const clients = await draft(await staffWithRole('agent_l1'), moduleId, 'clients');
  // Первая линия: автор (2) с ролью этапа 1, права как до миграции.
  const l1 = await staffWithRole('agent_l1');
  expect(await bindSolutionSignature(staffCtx(l1), { number: clients.number, errorText: 'ORA-20004: Склад закрыт' })).toEqual({ status: 'bound' });
  expect(await canCreateSolutionFromTicket(staffCtx(l1))).toBe(true);
  // product с личным уровнем автора: черновики пишет, сигнатуры и решение из обращения нет (расширение с уровня 3).
  const author = await member('product', 2);
  expect(await canCreateSolutionFromTicket(staffCtx(author))).toBe(false);
  await expect(bindSolutionSignature(staffCtx(author), { number: clients.number, errorText: 'ORA-20005: Нет цены' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(run(author.actor, `insert into hdk_error_signatures (article_id, signature) values ($1, $2)`, [clients.articleId, hex('d')])).rejects.toThrow(/row-level security/);
  await expect(run(author.actor, `insert into hdk_error_signatures (signature) values ($1)`, [hex('e')])).rejects.toThrow(/row-level security/);
  // Роль этапа 1 с личным уровнем читателя: роль без уровня автора права не даёт.
  const reader = await member('care', 1);
  expect(await canCreateSolutionFromTicket(staffCtx(reader))).toBe(false);
  await expect(bindSolutionSignature(staffCtx(reader), { number: clients.number, errorText: 'ORA-20006: Нет курса' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(run(reader.actor, `insert into hdk_error_signatures (article_id, signature) values ($1, $2)`, [clients.articleId, hex('f')])).rejects.toThrow(/row-level security/);
  expect(await rows(reader.actor, `select 1 from hda_solution_candidates`)).toEqual([]);
});

test('the candidate queue follows the level in the internal space', async () => {
  const id = await candidate();
  const from = new Date(Date.now() - 86_400_000);
  const to = new Date(Date.now() + 86_400_000);
  // Рецензент "Внутреннего" без роли этапа 1 видит очередь, показатели и отклоняет кандидата (журнал от его имени).
  const reviewer = await member('product', 3, ['internal']);
  expect((await listCandidates(staffCtx(reviewer), {})).rows.map((c) => c.candidateId)).toEqual([id]);
  expect((await candidateCard(staffCtx(reviewer), { id }))?.candidateId).toBe(id);
  expect(await canSeeCandidateMetrics(staffCtx(reviewer))).toBe(true);
  expect((await candidateMetrics(staffCtx(reviewer), { from, to })).created).toBe(1);
  // product по умолчанию во "Внутреннем" читатель: очереди нет ни в коде, ни в базе.
  const product = await staffWithRole('product');
  await expect(listCandidates(staffCtx(product), {})).rejects.toMatchObject({ code: 'forbidden' });
  expect(await canSeeCandidateMetrics(staffCtx(product))).toBe(false);
  await expect(candidateMetrics(staffCtx(product), { from, to })).rejects.toMatchObject({ code: 'forbidden' });
  expect(await rows(product.actor, `select 1 from hda_solution_candidates`)).toEqual([]);
  expect(await rows(product.actor, `select 1 from hda_candidate_sources`)).toEqual([]);
  expect(await run(product.actor, `update hda_solution_candidates set title = 'x' where candidate_id = $1`, [id])).toBe(0);
  // Роль этапа 1, которой администратор закрыл "Внутреннее": роль без уровня очередь не открывает.
  const blind = await member('agent_l2', 0, ['internal']);
  await expect(listCandidates(staffCtx(blind), {})).rejects.toMatchObject({ code: 'forbidden' });
  expect(await rows(blind.actor, `select 1 from hda_solution_candidates`)).toEqual([]);
  await rejectCandidate(staffCtx(reviewer), { id, reason: 'other' });
  expect(await audit('candidate.rejected', reviewer.userId)).toBe(1);
});
