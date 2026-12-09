import { beforeEach, expect, test } from 'vitest';
import { canRequestCodeAnalysis, canRequestCodeAnalysisFor, codeAnalysisState, codeAnalysisStateFor } from '@/modules/hda/api/code-analysis';
import { ticketCodeKnowledge, ticketCodeKnowledgeFor } from '@/modules/hda/api/code-knowledge';
import { problemOfTicket, problemOfTicketFor } from '@/modules/hdp/api/problems';
import { relatedSolutions, relatedSolutionsFor } from '@/modules/hdk/api/suggest';
import { getAgentTicket, similarTickets, similarTicketsFor } from '@/modules/hdt/api';
import { knowledgeMarkFor, knowledgeMarkOf, knowledgeReminderDue, knowledgeReminderDueFor } from '@/modules/hdt/api/knowledge-mark';
import type { TicketFacts } from '@/modules/hdt/api/ticket-facts';
import { ticketAiState, ticketAiStateFor } from '@/modules/hdt/api/triage';
import type { StaffContext } from '@/modules/hdu/api';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { decorateTicket, FACTS_SIGNATURE } from './helpers/ticket-facts';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Сведения обращения для боковых блоков страницы сотрудника (аудит удобства 06.12.2026, П3; решение 0319). Страница
// читает обращение один раз (getAgentTicket) и отдаёт блокам его сведения; блоки больше не перечитывают hdt_tickets.
// Вариант функции со сведениями отвечает так же, как прежняя функция по идентификатору или номеру, с теми же правами,
// а свои данные (похожие обращения, решения, проблема, записи кода) по-прежнему читает под актором, по RLS.

let f: Fixture;
let decorated: Awaited<ReturnType<typeof decorateTicket>>;

beforeEach(async () => {
  f = await seedTwoOrgs();
  decorated = await decorateTicket(f);
});

/** Итог или код отказа: права сравниваются так же, как ответы. */
const settle = <T,>(promise: Promise<T>) => promise.then((value) => ({ value }), (error: { code?: string }) => ({ error: error?.code ?? String(error) }));

async function factsOf(ctx: StaffContext, number: number): Promise<TicketFacts> {
  const view = await getAgentTicket(ctx, number);
  if (!view) throw new Error(`обращение ${number} не найдено`);
  return view.facts;
}

test('сведения из getAgentTicket: всё, что читают блоки, из той же строки обращения', async () => {
  const facts = await factsOf(staffCtx(f.l1), f.tickets.aOrg.number);
  expect(facts).toMatchObject({
    ticketId: f.tickets.aOrg.ticketId,
    number: f.tickets.aOrg.number,
    orgId: f.orgA.orgId,
    title: 'Накладная склада не проводится',
    moduleId: decorated.moduleId,
    errorSignature: FACTS_SIGNATURE,
    errorCode: 'E-42',
    errorText: 'Накладная не проводится',
    aiState: 'handed_off',
    aiReplyCount: 2,
    aiHandoffReason: 'not_helped',
    knowledgeMarkedBy: f.l1.userId,
    mergedIntoId: null,
  });
  expect(facts.knownProblemId).toEqual(expect.any(String));
  expect(facts.knowledgeArticleId).toEqual(expect.any(String));
});

test('вариант со сведениями отвечает так же, как прежняя функция, для каждой роли', async () => {
  const roles = [f.l1, f.adminStaff, f.care, await staffWithRole('agent_l2'), await staffWithRole('product')];
  for (const member of roles) {
    const ctx = staffCtx(member);
    for (const ticket of [f.tickets.aOrg, f.tickets.aMine, f.tickets.bOrg]) {
      const facts = await factsOf(ctx, ticket.number);
      const label = `${member.actor.staffRole} ${ticket.number}`;
      // Обёртка сразу: отказ одной функции не становится необработанным, пока ждём другую.
      const pair = (name: string, before: Promise<unknown>, after: Promise<unknown>) => [name, settle(before), settle(after)] as const;
      const pairs = [
        pair('ai', ticketAiState(ctx, ticket.ticketId), ticketAiStateFor(ctx, facts)),
        pair('related', relatedSolutions(ctx, { ticketId: ticket.ticketId }), relatedSolutionsFor(ctx, facts)),
        pair('similar', similarTickets(ctx, { ticketId: ticket.ticketId }), similarTicketsFor(ctx, facts)),
        pair('problem', problemOfTicket(ctx, ticket.number), problemOfTicketFor(ctx, facts)),
        pair('code', ticketCodeKnowledge(ctx, { number: ticket.number }), ticketCodeKnowledgeFor(ctx, facts)),
        pair('analysis', codeAnalysisState(ctx, { number: ticket.number }), codeAnalysisStateFor(ctx, facts)),
        pair('canAnalyze', canRequestCodeAnalysis(ctx, { number: ticket.number }), canRequestCodeAnalysisFor(ctx, facts)),
        pair('mark', knowledgeMarkOf(ctx, ticket.number), knowledgeMarkFor(ctx, facts)),
        pair('reminder', knowledgeReminderDue(ctx, ticket.number), knowledgeReminderDueFor(ctx, facts)),
      ];
      for (const [name, before, after] of pairs) expect(await after, `${label} ${name}`).toEqual(await before);
    }
  }
  // Сценарии не пустые: сравнение шло по настоящим данным.
  const l1 = staffCtx(f.l1);
  const facts = await factsOf(l1, f.tickets.aOrg.number);
  expect((await problemOfTicketFor(l1, facts))?.number).toBe(decorated.problemNumber);
  expect((await knowledgeMarkFor(l1, facts))?.solutionNumber).toBe(decorated.solutionNumber);
  expect(await knowledgeReminderDueFor(l1, await factsOf(l1, f.tickets.aMine.number))).toBe(true);
  expect((await similarTicketsFor(l1, facts)).length).toBe(2);
});

test('свои данные блоки читают под актором: строки, скрытые политикой, в ответ не попадают', async () => {
  const l1 = staffCtx(f.l1);
  const facts = await factsOf(l1, f.tickets.aOrg.number);
  expect((await similarTicketsFor(l1, facts)).map((item) => item.number).sort()).toEqual([decorated.similar.a, decorated.similar.b].sort());
  // Будущее сужение прав сотрудника (как в hdt-similar.test.ts): ограничительная политика только для актора staff
  // прячет организацию Б. Сведения уже прочитаны страницей, но похожие обращения читаются заново под актором, поэтому
  // строка Б из блока пропадает. Политика живёт только в этом тесте и удаляется в конце.
  await pools.root.query(
    `CREATE POLICY hdt_tickets_test_facts_select ON hdt_tickets AS RESTRICTIVE FOR SELECT TO hub_app
       USING (current_setting('app.actor_type', true) IS DISTINCT FROM 'staff' OR org_id <> '${f.orgB.orgId}'::uuid)`,
  );
  try {
    expect((await similarTicketsFor(l1, facts)).map((item) => item.number)).toEqual([decorated.similar.a]);
    // Сведения обращения организации Б, прочитанные до сужения: похожие из Б всё равно не видны.
    const similarB = await similarTicketsFor(l1, { ...facts, ticketId: f.tickets.bOrg.ticketId, number: f.tickets.bOrg.number, orgId: f.orgB.orgId });
    expect(similarB.map((item) => item.number)).not.toContain(decorated.similar.b);
  } finally {
    await pools.root.query(`DROP POLICY hdt_tickets_test_facts_select ON hdt_tickets`);
  }
});

test('клиент и посторонний актор вариант со сведениями не вызывают: те же отказы, что у прежних функций', async () => {
  const facts = await factsOf(staffCtx(f.l1), f.tickets.aOrg.number);
  const client = (await clientCtx(f.aUser)) as unknown as StaffContext;
  for (const call of [
    () => ticketAiStateFor(client, facts),
    () => relatedSolutionsFor(client, facts),
    () => similarTicketsFor(client, facts),
    () => problemOfTicketFor(client, facts),
    () => ticketCodeKnowledgeFor(client, facts),
    () => codeAnalysisStateFor(client, facts),
    () => knowledgeMarkFor(client, facts),
    () => knowledgeReminderDueFor(client, facts),
  ])
    await expect(call()).rejects.toMatchObject({ code: 'forbidden' });
  expect(await canRequestCodeAnalysisFor(client, facts)).toBe(false);
  // Сведения не по форме (не из загрузчика): отказ invalid_input, а не чтение по чужому значению.
  const l1 = staffCtx(f.l1);
  await expect(similarTicketsFor(l1, { ...facts, ticketId: 'not-a-uuid' })).rejects.toMatchObject({ code: 'invalid_input' });
});
