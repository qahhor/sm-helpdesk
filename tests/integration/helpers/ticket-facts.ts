import { getAppPool } from '@/db/client';
import type { Fixture } from '../isolation/fixture';
import { pools } from './db';

// Сведения обращения для боковых блоков страницы сотрудника (аудит удобства 06.12.2026, П3; решение 0319): подготовка
// обращения со всеми сведениями, которые блоки читают, и счёт запросов, перечитавших строку самого обращения.

export const FACTS_SIGNATURE = 'c'.repeat(32);

/** Запись с выключенными служебными триггерами: колонки, которые сервисы ставят только своими действиями. */
async function raw(text: string, params: unknown[]): Promise<void> {
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(text, params);
    await client.query('commit');
  } finally {
    client.release();
  }
}

/**
 * Обращение aOrg со сведениями всех блоков: модуль, сигнатура, состояние помощника, известная проблема, отметка
 * "ответ уже был в знаниях". Ещё два обращения с той же сигнатурой (в организации А и Б) для похожих. Обращение aMine
 * становится решённым вопросом без отметки: для напоминания об отметке.
 */
export async function decorateTicket(f: Fixture): Promise<{ moduleId: string; problemNumber: number; solutionNumber: number; similar: { a: number; b: number } }> {
  const moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('facts-warehouse', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  const problem = (await pools.root.query(`insert into hdp_problems (internal_title) values ('Накладная склада не проводится') returning problem_id, number`)).rows[0];
  const article = (await pools.root.query(`insert into hdk_articles (audience, original_locale) values ('clients', 'ru') returning article_id, number`)).rows[0];
  await raw(
    `update hdt_tickets set title = 'Накладная склада не проводится', error_signature = $2, module_id = $3, known_problem_id = $4,
       knowledge_article_id = $5, knowledge_marked_by = $6, knowledge_marked_on = now(),
       ai_state = 'handed_off', ai_reply_count = 2, ai_handoff_reason = 'not_helped', ai_handoff_on = now(),
       context = '{"errorCode": "E-42", "errorText": "Накладная не проводится"}'::jsonb
     where ticket_id = $1`,
    [f.tickets.aOrg.ticketId, FACTS_SIGNATURE, moduleId, problem.problem_id, article.article_id, f.l1.userId],
  );
  await raw(`update hdt_tickets set type = 'question', status = 'resolved', resolution_type = 'solved', resolved_on = now() where ticket_id = $1`, [f.tickets.aMine.ticketId]);
  const similar = async (orgId: string, authorId: string) =>
    Number(
      (
        await pools.root.query(
          `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, error_signature, module_id)
           values ($1, $2, 'bug', 'major', 'p2', 'org', 'Накладная склада', 'Накладная склада', 'ru', 'portal', $3, $4) returning number`,
          [orgId, authorId, FACTS_SIGNATURE, moduleId],
        )
      ).rows[0].number,
    );
  return {
    moduleId,
    problemNumber: Number(problem.number),
    solutionNumber: Number(article.number),
    similar: { a: await similar(f.orgA.orgId, f.aUser.userId), b: await similar(f.orgB.orgId, f.bUser.userId) },
  };
}

type QueryConfig = { text: string; values?: unknown[] };

/**
 * Запросы пула приложения, которые прочитали строку самого обращения: выборка из hdt_tickets с условием равенства
 * ticket_id или number значению этого обращения. Похожие обращения читают другие строки той же таблицы (ticket_id <>
 * ...): такой запрос не считается.
 */
export async function ticketRowReads<T>(ticket: { ticketId: string; number: number }, fn: () => Promise<T>): Promise<{ result: T; reads: string[] }> {
  const pool = getAppPool();
  const original = pool.connect.bind(pool);
  const reads: string[] = [];
  const own = (column: string, value: unknown) => (column === 'ticket_id' ? String(value) === ticket.ticketId : String(value) === String(ticket.number));
  const inspect = (text: string, values: unknown[]) => {
    if (!/\bhdt_tickets\b/.test(text) || !/^\s*(select|with)\b/i.test(text)) return;
    for (const match of text.matchAll(/(?:"hdt_tickets"\.|(?<![\w".]))"?(ticket_id|number)"?\s*=\s*\$(\d+)/g)) {
      if (own(match[1]!, values[Number(match[2]) - 1])) {
        reads.push(text);
        return;
      }
    }
  };
  (pool as unknown as { connect: unknown }).connect = async () => {
    const client = await original();
    const query = client.query.bind(client) as (...args: unknown[]) => unknown;
    (client as unknown as { query: unknown }).query = (...args: unknown[]) => {
      const first = args[0] as string | QueryConfig;
      const text = typeof first === 'string' ? first : first.text;
      const values = (Array.isArray(args[1]) ? args[1] : typeof first === 'object' ? first.values : undefined) ?? [];
      inspect(text, values);
      return query(...args);
    };
    const release = client.release.bind(client);
    (client as unknown as { release: unknown }).release = (...args: unknown[]) => {
      (client as unknown as { query: unknown }).query = query;
      (client as unknown as { release: unknown }).release = release;
      return (release as (...a: unknown[]) => unknown)(...args);
    };
    return client;
  };
  try {
    return { result: await fn(), reads };
  } finally {
    (pool as unknown as { connect: unknown }).connect = original;
  }
}
