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
