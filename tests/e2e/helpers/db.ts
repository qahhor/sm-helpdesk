import pg from 'pg';

// Запросы к базе браузерных тестов под суперпользователем: подготовка данных и проверки в обход RLS.
// Адрес берётся из .env (его загружает playwright.config.ts) или из окружения CI.

let pool: pg.Pool | undefined;

function getPool(): pg.Pool {
  if (pool) return pool;
  const url = new URL(process.env.DATABASE_URL_SUPERUSER ?? '');
  url.pathname = `/${process.env.HUB_DB_NAME ?? 'hub'}`;
  pool = new pg.Pool({ connectionString: url.toString(), max: 2 });
  return pool;
}

export async function dbRows<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await getPool().query(sql, params)).rows as T[];
}

/**
 * Запросы одной транзакцией на своём соединении. При ошибке откат: соединение возвращается в пул без прерванной
 * транзакции (строка "begin; ...; commit" через dbRows оставила бы его таким при ошибке посередине).
 */
export async function dbTransaction(run: (query: (sql: string, params?: unknown[]) => Promise<unknown>) => Promise<void>): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    await run((sql, params = []) => client.query(sql, params));
    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Ждёт, пока фоновая работа (разбор канала, проверка файлов, AI-помощник, назначение) перестанет менять обращение:
 * число сообщений и событий не меняется две секунды. Иначе ответ сотрудника встречает защиту "пока вы писали,
 * обращение изменилось" (веха C2).
 */
export async function settleTicket(number: number): Promise<void> {
  const state = async () =>
    JSON.stringify(
      await dbRows(
        `select (select count(*) from hdt_ticket_messages m where m.ticket_id = t.ticket_id) as messages,
                (select count(*) from hdt_ticket_events e where e.ticket_id = t.ticket_id) as events
           from hdt_tickets t where t.number = $1`,
        [number],
      ),
    );
  let last = await state();
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    const now = await state();
    if (now === last) return;
    last = now;
  }
}

/**
 * Предел начала чата на сайте: 3 разговора в час с одного адреса (RATE_RULES.visitorSessionPerIp), а все тесты идут с
 * одного адреса. Тестов, которые начинают такой чат, в прогоне больше трёх (chat-c4, chat-outage-c7, phone-flows,
 * chat-phone), поэтому каждый снимает счётчик перед "Начать чат" (RD1 А5, решение 0402).
 */
export const resetVisitorSessionLimit = () => dbRows(`delete from hdc_rate_limits where code like 'visitor-session:ip:%'`);

/**
 * Предел ответов справки посетителю: 5 за 10 минут и 30 в сутки с одного адреса (KB_ANSWER_PUBLIC_RATE в hdk/api/answer.ts).
 * Поиск справки, виджет и чаты сайта в прогоне спрашивают с 127.0.0.1 чаще, и чат-бот отвечал "Вопросов к чат-боту стало
 * слишком много" (финальная проверка RD1 13.12.2026). Тест чата снимает счётчик перед вопросом (решение 0402).
 */
export const resetKbAnswerLimit = () => dbRows(`delete from hdc_rate_limits where code like 'kb-answer:ip:%'`);
