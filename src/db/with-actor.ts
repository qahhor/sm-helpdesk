import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';
import { isIP } from 'node:net';
import { DrizzleQueryError, sql } from 'drizzle-orm';
import { type AppDb, getAppDb, type Tx } from './client';
import { logEvent, stripDbErrorValues } from '@/lib/log';
import type { AgentTool } from '@/modules/hda/pref';

// Весь доступ к данным идёт через withActor (ТЗ, раздел 11.1). Функция открывает транзакцию
// и сообщает базе, от чьего имени выполняется запрос. Значения живут до конца транзакции,
// поэтому приём безопасен при пуле соединений.
//
// Актор строится только из проверенной сессии или проверенного токена виджета.
// Ни одно его поле, кроме адреса посетителя для журнала аудита, не берётся из запроса. Адрес берётся
// из заголовка доверенного прокси (CLIENT_IP_HEADER, решение 0020) и прав не даёт.

export type ClientActor = {
  type: 'client';
  userId: string;
  orgId: string;
  orgRole: 'client_user' | 'client_admin';
  /** Проверенный адрес посетителя: база ставит его в журнал аудита (миграция 0009). */
  ip?: string | null;
};
export type StaffActor = {
  type: 'staff';
  userId: string;
  staffRole: 'agent_l1' | 'agent_l2' | 'care' | 'product' | 'admin' | 'sales';
  /** Проверенный адрес посетителя: база ставит его в журнал аудита (миграция 0009). */
  ip?: string | null;
};
/**
 * ip: адрес запроса, если система действует по запросу человека (принятие приглашения, подтверждение адреса).
 * orgId: область. Система, которая работает для одной организации, передаёт её, и база отдаёт и принимает строки только
 * этой организации в 15 таблицах (миграция 0622, решение 0671). Не задана: видны все организации, как нужно фоновым
 * задачам и расчётам по всем обращениям (нагрузка сотрудников, распределение чатов).
 */
export type SystemActor = { type: 'system'; job: string; ip?: string | null; orgId?: string; wide?: SystemWide };
/**
 * Почему система на запросе человека работает без одной организации (план HDC2-system-ban): portal строки без
 * организации, self строки одного человека во всех его организациях, cross нужны несколько организаций, entry
 * организация ещё не известна (вход, вебхук, ссылка из письма). Организация известна: передаётся orgId, а не вид.
 */
export type SystemWide = 'portal' | 'self' | 'cross' | 'entry';
/**
 * AI-сотрудник, который работает через сервер MCP (веха M8b, решение 5). Строится только из токена, проверенного в базе
 * на входе сервера MCP. userId: учётная запись agent_bot токена (автор записей агента в служебных колонках и журнале
 * аудита). ticketId: обращение токена запуска (FR-AGT-12), у основного токена пусто.
 */
export type AgentActor = {
  type: 'agent';
  tokenId: string;
  userId: string;
  tools: readonly AgentTool[];
  ticketId: string | null;
  /** Проверенный адрес запроса к серверу MCP: база ставит его в журнал аудита. */
  ip?: string | null;
};
/**
 * Посетитель без входа (веха K0, задача 1; ТЗ 18.10, решение 0190). Ни пользователя, ни организации, ни адреса: база
 * получает только вид актора, политики дают ему чтение опубликованного для всех и справочника модулей и ни одной
 * записи. Строится только в src/modules/hdk/api/public.ts: функции этого файла актора параметром не принимают.
 */
export type PublicActor = { type: 'public' };
export type Actor = ClientActor | StaffActor | SystemActor | AgentActor | PublicActor;

/** Предел времени запроса в транзакции актора agent (план M8b, решение 31). */
export const AGENT_STATEMENT_TIMEOUT = '5s';

export type WithActor = <T>(actor: Actor, fn: (tx: Tx) => Promise<T>) => Promise<T>;

/** Транзакция от имени актора на заданном подключении. Её же использует withIdentity (подключение hub_auth). */
/** Транзакция дольше этого порога пишется в журнал событием db.slow_tx (аудит 23.11.2026, находки O1 и P4). */
export const SLOW_TX_MS = 250;
const slow = globalThis as typeof globalThis & { __hubSlowTxMs?: number | null };

/** Порог медленной транзакции для тестов. null возвращает обычный. */
export function setSlowTxMsForTests(ms: number | null): void {
  slow.__hubSlowTxMs = ms;
}

/** Длительность и актор, без текста запросов и значений: по событию ищут медленное место, данные в журнал не идут. */
function noteSlowTx(actor: Actor, startedAt: number): void {
  const ms = Math.round(performance.now() - startedAt);
  if (ms < (slow.__hubSlowTxMs ?? SLOW_TX_MS)) return;
  logEvent('warn', 'db.slow_tx', { ms, actor: actor.type, ...(actor.type === 'system' ? { job: actor.job } : {}) });
}

/** Какому пулу принадлежит транзакция: hub_app (withActor) или hub_auth (withIdentity). */
export type TxPool = 'app' | 'auth';
/** Транзакция, открытая внутри другой: внешняя держит своё соединение, пока внутренняя ждёт своё. */
export type NestedTx = { outer: TxPool; inner: TxPool; actor: Actor['type']; job: string | null; stack: string };

// Открытая транзакция текущей цепочки вызовов. По ней видно вложенную транзакцию (проверка качества, Q2, Q11, Q12):
// обратный вызов withActor позвал функцию, которая сама открывает транзакцию. Внешняя при этом держит соединение
// hub_app и ждёт свободное соединение второго пула: под нагрузкой это очередь и взаимная блокировка пулов.
type AfterCommit = (actor: Actor) => void | Promise<void>;
const txScope = new AsyncLocalStorage<{ pool: TxPool; after: AfterCommit[] }>();
const nested = globalThis as typeof globalThis & { __hubNestedTxHook?: ((found: NestedTx) => void) | null; __hubTxOpenHook?: ((pool: TxPool, actor: Actor) => void) | null };

/** Тесты получают каждую вложенную транзакцию с местом вызова (tests/integration/setup/each.ts). null убирает. */
export function setNestedTxHookForTests(hook: ((found: NestedTx) => void) | null): void {
  nested.__hubNestedTxHook = hook;
}

/** Тесты считают открытые транзакции: одна настройка не должна стоить одной транзакции (проверка качества, Q3). null убирает. */
export function setTxOpenHookForTests(hook: ((pool: TxPool, actor: Actor) => void) | null): void {
  nested.__hubTxOpenHook = hook;
}

function noteNestedTx(outer: TxPool, inner: TxPool, actor: Actor): void {
  const job = actor.type === 'system' ? actor.job : null;
  // В журнале только пулы и актор. Уровень debug: известные места записаны долгом, новые ловит тест.
  logEvent('debug', 'db.nested_tx', { outer, inner, actor: actor.type, ...(job ? { job } : {}) });
  const hook = nested.__hubNestedTxHook;
  if (hook) hook({ outer, inner, actor: actor.type, job, stack: new Error().stack ?? '' });
}

/**
 * Выполнить после фиксации текущей транзакции, с её актором. Откат: не выполняется. Для действий вне базы, которым нельзя
 * опередить фиксацию (постановка сигнала, решение 0656). Процесс, упавший сразу после фиксации, действие не выполнит:
 * то, что терять нельзя, пишется в таблицу в самой транзакции. Ошибка действия не отменяет уже зафиксированное.
 */
export function afterCommit(run: AfterCommit): void {
  const scope = txScope.getStore();
  if (!scope) throw new Error('afterCommit вызывается только внутри withActor или withIdentity');
  scope.after.push(run);
}

async function runAfterCommit(actor: Actor, after: AfterCommit[]): Promise<void> {
  for (const run of after) {
    try {
      await run(actor);
    } catch (error) {
      logEvent('error', 'db.after_commit_failed', { error });
    }
  }
}

export function createWithActor(db: AppDb, pool: TxPool = 'app'): WithActor {
  return async (actor, fn) => {
    // Посетитель не работает с таблицами идентичности (решение 0190): подключение hub_auth его не принимает.
    if (pool === 'auth' && actor.type === 'public') throw new Error('withIdentity: актор public не принимается');
    const outer = txScope.getStore();
    if (outer) noteNestedTx(outer.pool, pool, actor);
    nested.__hubTxOpenHook?.(pool, actor);
    // Отсчёт с начала транзакции, а не с ожидания свободного соединения: иначе при занятом пуле каждая транзакция
    // выглядела бы медленной (итоговая проверка W0, M11).
    let startedAt: number | null = null;
    const after: AfterCommit[] = [];
    let result: Awaited<ReturnType<typeof fn>>;
    try {
      result = await txScope.run({ pool, after }, () => db.transaction(async (tx) => {
        startedAt = performance.now();
        await tx.execute(sql`
          select set_config('app.actor_type', ${actor.type}, true),
                 set_config('app.user_id', ${actor.type === 'public' || actor.type === 'system' ? '' : actor.userId}, true),
                 set_config('app.org_id', ${actor.type === 'client' ? actor.orgId : ''}, true),
                 set_config('app.org_role', ${actor.type === 'client' ? actor.orgRole : ''}, true),
                 set_config('app.staff_role', ${actor.type === 'staff' ? actor.staffRole : ''}, true),
                 set_config('app.client_ip', ${actor.type !== 'public' && actor.ip && isIP(actor.ip) !== 0 ? actor.ip : ''}, true),
                 set_config('app.agent_token_id', ${actor.type === 'agent' ? actor.tokenId : ''}, true),
                 set_config('app.agent_ticket_id', ${actor.type === 'agent' ? (actor.ticketId ?? '') : ''}, true),
                 set_config('app.system_org_id', ${actor.type === 'system' ? (actor.orgId ?? '') : ''}, true)`);
        // Запрос агента не держит базу дольше 5 секунд (решение 31): медленный инструмент не мешает работе портала.
        if (actor.type === 'agent') await tx.execute(sql`select set_config('statement_timeout', ${AGENT_STATEMENT_TIMEOUT}, true)`);
        return fn(tx);
      }));
    } catch (error) {
      // Drizzle оборачивает ошибку базы в свою, с текстом запроса и значениями параметров.
      // Сервисам нужна ошибка базы (код, имя ограничения), а значения параметров
      // не должны попадать в журнал: в них данные клиентов. У самой ошибки базы значения
      // строки в поле detail: оно вырезается (находка B7 проверки K0, решение 0199).
      if (isQueryError(error)) throw stripDbErrorValues(error.cause);
      throw stripDbErrorValues(error);
    } finally {
      if (startedAt !== null) noteSlowTx(actor, startedAt);
    }
    if (after.length > 0) await runAfterCommit(actor, after);
    return result;
  };
}

/**
 * Обёртка Drizzle над ошибкой базы. В сборке Next.js класс бывает из другой копии модуля, и instanceof не срабатывает
 * (браузерный тест kb-spaces, решение 0193): обёртка узнаётся и по полям query, params и cause.
 */
function isQueryError(error: unknown): error is Error & { cause: unknown } {
  if (error instanceof DrizzleQueryError) return Boolean(error.cause);
  if (!(error instanceof Error) || !error.cause) return false;
  const fields = error as Error & { query?: unknown; params?: unknown };
  return typeof fields.query === 'string' && Array.isArray(fields.params);
}

export const withActor: WithActor = (actor, fn) => createWithActor(getAppDb())(actor, fn);
