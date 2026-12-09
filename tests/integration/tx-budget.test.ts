import { expect, test } from 'vitest';
import { getAgentTicket, getTicket, listQueue, listTickets, queueSidebar, similarTickets, similarTicketsFor } from '@/modules/hdt/api';
import { clientCtx, staffCtx } from './helpers/auth';
import { getAppPool } from '@/db/client';
import { loadTicketPage } from '@/app/[locale]/(agent)/agent/tickets/[number]/loader';
import { canRequestCodeAnalysisFor, codeAnalysisStateFor } from '@/modules/hda/api/code-analysis';
import { ticketCodeKnowledgeFor } from '@/modules/hda/api/code-knowledge';
import { triageBlock } from '@/modules/hda/api/triage';
import { problemOfTicketFor } from '@/modules/hdp/api/problems';
import { solutionOfTicket } from '@/modules/hdk/api/from-ticket';
import { relatedSolutionsFor } from '@/modules/hdk/api/suggest';
import { knowledgeMarkFor, knowledgeMarkOf, knowledgeReminderDueFor } from '@/modules/hdt/api/knowledge-mark';
import type { TicketFacts } from '@/modules/hdt/api/ticket-facts';
import { ticketAiStateFor } from '@/modules/hdt/api/triage';
import type { StaffContext } from '@/modules/hdu/api';
import { countTransactions } from './helpers/bulk';
import { decorateTicket, ticketRowReads } from './helpers/ticket-facts';
import { seedTwoOrgs } from './isolation/fixture';

// Бюджет транзакций загрузчиков страниц (аудит 23.11.2026, находки A3 и P5; план W1, задача 6). Каждая транзакция
// занимает соединение пула: рост этих чисел приближает очередь за соединениями. Тест падает, если загрузчик стал
// открывать больше транзакций, чем здесь записано.

test('страница очередей: список и боковая панель', async () => {
  const f = await seedTwoOrgs();
  const l1 = staffCtx(f.l1);
  const counted = await countTransactions(() => Promise.all([listQueue(l1, { queue: 'new' }), queueSidebar(l1)]));
  const [, sidebar] = counted.result;
  expect(sidebar.counts.new).toBeGreaterThan(0);
  expect(sidebar.counts.all).toBeNull();
  expect(Array.isArray(sidebar.filters)).toBe(true);
  expect(sidebar.unidentified).toBe(0);
  // Было 6: счётчики, фильтры и "Неопознанные" шли тремя транзакциями.
  expect(counted.app).toBeLessThanOrEqual(4);
  expect(counted.auth).toBe(0);
});

/** Сколько соединений пула приложения занято одновременно за время fn. */
async function peakConnections<T>(fn: () => Promise<T>): Promise<{ result: T; peak: number }> {
  const pool = getAppPool();
  const original = pool.connect.bind(pool);
  let active = 0;
  let peak = 0;
  (pool as unknown as { connect: unknown }).connect = async () => {
    const client = await original();
    active++;
    peak = Math.max(peak, active);
    const release = client.release.bind(client);
    (client as unknown as { release: unknown }).release = (...args: unknown[]) => {
      active--;
      (client as unknown as { release: unknown }).release = release;
      return (release as (...a: unknown[]) => unknown)(...args);
    };
    return client;
  };
  try {
    return { result: await fn(), peak };
  } finally {
    (pool as unknown as { connect: unknown }).connect = original;
  }
}

test('страница обращения сотрудника: загрузчик целиком, независимые шаги параллельно (аудит 06.12.2026, П2)', async () => {
  const f = await seedTwoOrgs();
  const l1 = staffCtx(f.l1);
  const counted = await countTransactions(() => peakConnections(() => loadTicketPage(l1, String(f.tickets.aOrg.number), {}, 'ru')));
  const page = counted.result.result;
  expect(page?.ticket.number).toBe(f.tickets.aOrg.number);
  // Переводы сообщений читает загрузчик вместе с остальным, а не страница после него.
  expect(page?.translations).toEqual({ aiAllowed: expect.any(Boolean), items: expect.any(Array) });
  // Пул - 10 соединений на процесс: одна страница не занимает больше шести одновременно.
  expect(counted.result.peak).toBeLessThanOrEqual(6);
  // Бюджет транзакций всей страницы: рост числа разбирается, а не лечится поднятием предела.
  expect(counted.app).toBeLessThanOrEqual(20);
});

test('обращение в рабочем месте, обращение и список клиента', async () => {
  const f = await seedTwoOrgs();
  const agent = await countTransactions(() => getAgentTicket(staffCtx(f.l1), f.tickets.aOrg.number));
  expect(agent.result).not.toBeNull();
  expect([agent.app, agent.auth]).toEqual([4, 2]);
  const ctx = await clientCtx(f.aUser);
  const ticket = await countTransactions(() => getTicket(ctx, f.tickets.aOrg.number));
  expect([ticket.app, ticket.auth]).toEqual([4, 0]);
  const list = await countTransactions(() => listTickets(ctx, {}));
  expect([list.app, list.auth]).toEqual([1, 0]);
});

/** Вызовы боковых блоков страницы обращения так, как их делают компоненты блоков, со сведениями из загрузчика. */
async function sideBlocks(ctx: StaffContext, facts: TicketFacts) {
  const knowledge = await ticketCodeKnowledgeFor(ctx, facts);
  const full = knowledge.view === 'full';
  const [ai, triage, related, similar, problem, analysis, canAnalyze, solution, mark, reminder] = await Promise.all([
    ticketAiStateFor(ctx, facts),
    triageBlock(ctx, { ticketId: facts.ticketId }, { locale: facts.locale }),
    relatedSolutionsFor(ctx, facts),
    similarTicketsFor(ctx, facts),
    problemOfTicketFor(ctx, facts),
    full ? codeAnalysisStateFor(ctx, facts) : null,
    full ? canRequestCodeAnalysisFor(ctx, facts) : false,
    solutionOfTicket(ctx, facts.ticketId),
    knowledgeMarkFor(ctx, facts),
    knowledgeReminderDueFor(ctx, facts),
  ]);
  return { knowledge, ai, triage, related, similar, problem, analysis, canAnalyze, solution, mark, reminder };
}

test('боковые блоки страницы обращения не перечитывают обращение: сведения берут из загрузчика (аудит 06.12.2026, П3)', async () => {
  const f = await seedTwoOrgs();
  const decorated = await decorateTicket(f);
  const ref = { ticketId: f.tickets.aOrg.ticketId, number: f.tickets.aOrg.number };
  // Первая линия и администратор: у администратора блок знаний из кода целиком, с состоянием анализа и правом запроса.
  for (const member of [f.l1, f.adminStaff]) {
    const ctx = staffCtx(member);
    const view = await getAgentTicket(ctx, ref.number);
    expect(view).not.toBeNull();
    const counted = await ticketRowReads(ref, () => sideBlocks(ctx, view!.facts));
    expect(counted.reads, member.actor.staffRole).toEqual([]);
    // Блоки получили свои данные, а не пустые ответы из-за пропущенного чтения.
    const blocks = counted.result;
    expect(blocks.ai.aiState).toBe('handed_off');
    expect(blocks.similar.map((item) => item.number).sort()).toEqual([decorated.similar.a, decorated.similar.b].sort());
    expect(blocks.problem?.number).toBe(decorated.problemNumber);
    expect(blocks.mark?.solutionNumber).toBe(decorated.solutionNumber);
    expect(blocks.knowledge.view).toBe(member === f.adminStaff ? 'full' : 'checks');
  }
  // Счётчик видит чтение строки обращения: прежние функции по идентификатору и номеру его делают.
  const l1 = staffCtx(f.l1);
  expect((await ticketRowReads(ref, () => similarTickets(l1, { ticketId: ref.ticketId }))).reads.length).toBeGreaterThan(0);
  expect((await ticketRowReads(ref, () => knowledgeMarkOf(l1, ref.number))).reads.length).toBeGreaterThan(0);
});
