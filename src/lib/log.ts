import { format } from 'node:util';
import { applyLogLevel, type LogLevel } from './log-level';

// Журнал процесса строками JSON (ТЗ 13.8; аудит 23.11.2026, находки O1 и S4). Одна строка на запись: время, уровень,
// событие, поля. Поля с именами секретов вырезаются, текст ограничен: в журнал не попадают токены и длинные тела.
// Прежние вызовы console остаются: installJsonConsole переводит их в тот же формат с событием "log".

const SECRET_KEY = /token|secret|password|authorization|cookie|api[-_]?key|signature|sealed|dsn/i;
/** Поля, в имени которых есть слово секрета, но значение не секрет: идентификатор, признак, имя найденного вируса. */
const NOT_SECRET = /(?:Id|Saved|Replaced)$|^scanSignature$/;
const KEYS_MAX = 40;
const CUT = '[вырезано]';
const TEXT_MAX = 2000;
const DEPTH_MAX = 4;
/** Поля самой строки: их нельзя перекрыть полями события. */
const RESERVED = new Set(['time', 'level', 'event']);

export type LogFields = Record<string, unknown>;
type Sink = (level: LogLevel, event: string, fields?: LogFields) => void;
type ConsoleLike = Pick<Console, 'debug' | 'info' | 'log' | 'warn' | 'error'>;

/** Код SQLSTATE ошибки PostgreSQL: пять цифр и заглавных латинских букв. */
const SQLSTATE = /^[0-9A-Z]{5}$/;
/** Поля ошибки PostgreSQL, в которых бывают значения строки и тексты запросов: Key (email)=(...), Failing row contains. */
const DB_VALUE_FIELDS = ['detail', 'where', 'internalQuery'] as const;

/** Ошибка драйвера PostgreSQL (или её копия): у неё код SQLSTATE в поле code. */
export function isDbError(value: unknown): value is Error & { code: string; constraint?: unknown } {
  if (!(value instanceof Error)) return false;
  const code: unknown = (value as Error & { code?: unknown }).code;
  return typeof code === 'string' && SQLSTATE.test(code);
}

/**
 * Вырезает из ошибки PostgreSQL поля со значениями (независимая проверка K0, находка B7; решение 0199): значения
 * параметров и строк не должны попадать в журнал. Код, имя ограничения, таблица и текст ошибки остаются: по ним
 * сервисы различают ошибки. Меняет саму ошибку и возвращает её.
 */
export function stripDbErrorValues<T>(error: T): T {
  if (isDbError(error)) for (const field of DB_VALUE_FIELDS) if (field in error) delete (error as Record<string, unknown>)[field];
  return error;
}

// У текстового сообщения границы секрета неизвестны. Убираем сообщение целиком,
// включая продолжения заголовков и повтор сообщения в первой строке стека.
function safeText(value: string): string {
  if (/(?:token|secret|password|authorization|cookie|api[-_]?key|signature|sealed|dsn)["']?\s*[:=]|\b(?:bearer|basic)\s+\S|:\/\/[^\s/]+@/i.test(value)) return CUT;
  return value.length > TEXT_MAX ? `${value.slice(0, TEXT_MAX)}...` : value;
}

function clean(value: unknown, depth: number): unknown {
  if (typeof value === 'string') return safeText(value);
  if (value === null || typeof value !== 'object') return typeof value === 'bigint' ? String(value) : value;
  // Стек нужен дежурному, чтобы найти место сбоя; он обрезается, как любой текст. У ошибки базы ещё код и
  // ограничение, без полей со значениями.
  if (value instanceof Error) {
    const code = 'code' in value ? value.code : undefined;
    return {
      name: safeText(value.name),
      message: safeText(value.message),
      ...(typeof code === 'string' && /^[A-Z0-9_]{1,48}$/.test(code) ? { code } : {}),
      ...(isDbError(value) && typeof value.constraint === 'string' ? { constraint: safeText(value.constraint) } : {}),
      ...(value.stack ? { stack: safeText(value.stack) } : {}),
      ...(depth < DEPTH_MAX && value.cause instanceof Error ? { cause: clean(value.cause, depth + 1) } : {}),
    };
  }
  if (value instanceof Date) return value.toISOString();
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return `[данные ${value.byteLength} байт]`;
  if (depth >= DEPTH_MAX) return '[глубже не пишется]';
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => clean(item, depth + 1));
  const out: LogFields = {};
  let keys: string[];
  try {
    keys = Object.keys(value).slice(0, KEYS_MAX);
  } catch {
    return '[объект не читается]';
  }
  for (const key of keys) {
    try {
      const nested = (value as LogFields)[key];
      out[key] = SECRET_KEY.test(key) && !NOT_SECRET.test(key) ? CUT : clean(nested, depth + 1);
    } catch {
      // Поле, чтение которого бросает, не должно ронять запись журнала.
      out[key] = '[поле не читается]';
    }
  }
  return out;
}

/** Строка журнала. Чистая функция: её проверяют тесты. */
export function formatLine(level: LogLevel, event: string, fields: LogFields = {}, now: Date = new Date()): string {
  const line: LogFields = { time: now.toISOString(), level, event };
  for (const [key, value] of Object.entries(clean(fields, 0) as LogFields)) if (!RESERVED.has(key)) line[key] = value;
  return JSON.stringify(line);
}

const ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };
const shared = globalThis as typeof globalThis & { __hubLogJson?: boolean; __hubLogLevel?: LogLevel; __hubLogSink?: Sink | null };

/**
 * Переводит console процесса в строки JSON. Вызывается один раз при запуске портала и фонового процесса, когда
 * LOG_FORMAT=json (по умолчанию в production). В разработке журнал остаётся текстом: письма печатаются в окне.
 */
export function installJsonConsole(
  target: ConsoleLike = console,
  write: (line: string) => void = (line) => void process.stdout.write(`${line}\n`),
  now: () => Date = () => new Date(),
): void {
  // Сначала убираем закрытые поля объектов. Строку с подстановками проверит formatLine после format.
  const safe = (arg: unknown) => (typeof arg === 'object' ? clean(arg, 0) : arg);
  const method = (level: LogLevel) => (...args: unknown[]) => write(formatLine(level, 'log', { msg: format(...args.map(safe)) }, now()));
  target.debug = method('debug');
  target.info = method('info');
  target.log = method('info');
  target.warn = method('warn');
  target.error = method('error');
}

/** Настройка журнала процесса при запуске: формат и уровень (LOG_FORMAT, LOG_LEVEL). */
export function configureLog(opts: { level: LogLevel; json: boolean }): void {
  shared.__hubLogLevel = opts.level;
  shared.__hubLogJson = opts.json;
  if (opts.json) installJsonConsole();
  applyLogLevel(opts.level);
}

/** Событие с полями: длительность задачи, медленная транзакция, состояние очереди. */
export function logEvent(level: LogLevel, event: string, fields?: LogFields): void {
  if (shared.__hubLogSink) return shared.__hubLogSink(level, event, fields);
  if (ORDER[level] < ORDER[shared.__hubLogLevel ?? 'info']) return;
  if (shared.__hubLogJson) {
    process.stdout.write(`${formatLine(level, event, fields)}\n`);
    return;
  }
  const out = level === 'debug' ? console.debug : level === 'info' ? console.info : level === 'warn' ? console.warn : console.error;
  out(`${event} ${JSON.stringify(clean(fields ?? {}, 0))}`);
}

/** Приёмник событий для тестов. null возвращает обычный журнал. */
export function setLogSinkForTests(sink: Sink | null): void {
  shared.__hubLogSink = sink;
}

/** Задача дольше этого порога пишется на уровне info, быстрее: на debug. */
export const SLOW_JOB_MS = 1000;

/**
 * Выполняет фоновую задачу и пишет её длительность (аудит 23.11.2026, O1): job.done или job.failed с ошибкой.
 * Ошибка пробрасывается: повторы ведёт очередь задач.
 */
export async function timedJob<T>(job: string, run: () => Promise<T>, clock: () => number = () => performance.now()): Promise<T> {
  const startedAt = clock();
  try {
    const result = await run();
    const ms = Math.round(clock() - startedAt);
    logEvent(ms >= SLOW_JOB_MS ? 'info' : 'debug', 'job.done', { job, ms });
    return result;
  } catch (error) {
    logEvent('error', 'job.failed', { job, ms: Math.round(clock() - startedAt), error });
    throw error;
  }
}

/**
 * Шаги одной фоновой задачи по очереди (независимая проверка M8c, находка I4; решение 0134): сбой шага пишется
 * событием job.step_failed и не пропускает следующие шаги. Первая ошибка пробрасывается после всех шагов: задача
 * помечается неудачной, как и раньше.
 */
export async function runJobSteps(job: string, steps: readonly { step: string; run: () => Promise<unknown> }[]): Promise<void> {
  let first: unknown = null;
  for (const { step, run } of steps) {
    try {
      await run();
    } catch (error) {
      logEvent('error', 'job.step_failed', { job, step, error });
      first ??= error;
    }
  }
  if (first !== null) throw first;
}

/**
 * Шаги задачи, у которых свой итог (разбор модуля hdt, план MR1, пункт Б): сбой шага пишется событием
 * job.step_failed, шаг возвращает запасное значение, следующие идут. Список сбоев вызывающий проверяет в конце и
 * завершает задачу ошибкой: тогда её видит сигнал дежурным jobs_failed (ops.watch).
 */
export function jobStepRunner(job: string): { step<T>(step: string, run: () => Promise<T>, fallback: T): Promise<T>; failed: string[] } {
  const failed: string[] = [];
  return {
    failed,
    async step(step, run, fallback) {
      try {
        return await run();
      } catch (error) {
        logEvent('error', 'job.step_failed', { job, step, error });
        failed.push(step);
        return fallback;
      }
    },
  };
}
