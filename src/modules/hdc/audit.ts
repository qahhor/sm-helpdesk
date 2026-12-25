import 'server-only';
import { isIP } from 'node:net';
import { and, asc, desc, eq, gte, inArray, lt, lte, notInArray, sql } from 'drizzle-orm';
import * as z from 'zod';
import { AUDIT_ACTIONS, type AuditAction } from '@/audit-registry';
import type { Tx } from '@/db/client';
import { type Actor, type SystemActor, withActor } from '@/db/with-actor';
import { queueAdminAlert } from './admin-alerts';
import { AUDIT_GROUP_KEYS, type AuditGroupKey, auditGroupActions } from './audit-groups';
import { deleteInBatches } from './cleanup';
import { HdcError } from './error';
import { RATE_RULES } from './api/rate-rules';
import { AUDIT_OBJECT_TYPES, AUDIT_READ_ACTIONS, type AuditObjectType } from './pref';
import { consumeRateLimit } from './rate-limit';
import { adminGuards, type StaffContext } from './staff-session';
import { rateKey } from './util';
import { auditLog } from './schema';

/** Проверка администратора общая для всех модулей (решение 0656). */
const { requireAdmin, requireFreshAdmin } = adminGuards(HdcError);

// Журнал аудита (ТЗ 14.3). Запись делается в транзакции самого действия: откатилось действие,
// откатилась и запись. Кто действует, функция не принимает: это заполняет база по актору транзакции.

export type AuditEntry = {
  action: AuditAction;
  /** Вид объекта из закрытого перечня AUDIT_OBJECT_TYPES (аудит удобства 06.12.2026, А1). */
  objectType: AuditObjectType;
  objectId?: string;
  /** Организация клиента, которой касается действие. */
  orgId?: string;
  /** Что изменилось. Без секретов и текстов обращений. */
  diff?: Record<string, unknown>;
  ip?: string | null;
};

const KNOWN_ACTIONS: ReadonlySet<string> = new Set(AUDIT_ACTIONS);
const KNOWN_OBJECT_TYPES: ReadonlySet<string> = new Set(AUDIT_OBJECT_TYPES);
// Слова, под которыми в журнал мог бы попасть секрет. Имя поля делится на слова (camelCase, snake_case,
// дефисы), поле со словом из списка отклоняется на любой глубине. Отдельные слова, а не подстроки:
// код сервера (code) и состояние passive секретами не являются (проверка main, Q4).
const SECRET_WORDS = new Set(['password', 'passwd', 'pass', 'secret', 'token', 'hash', 'otp', 'totp', 'backup', 'key', 'apikey', 'cookie', 'credential', 'credentials']);
/** Предел описания изменения в знаках JSON: запись журнала, а не хранилище значений. */
export const AUDIT_DIFF_MAX_CHARS = 4000;

const wordsOf = (key: string) =>
  key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

// Слово code само по себе не секрет (код сервера, код компании), а вместе с этими словами это одноразовый код.
const SECRET_CODE_WORDS = new Set(['link', 'login', 'recovery', 'verification', 'verify', 'auth', 'magic', 'reset', 'confirm', 'invite', 'invitation']);

export function isSecretKey(key: string): boolean {
  const words = wordsOf(key);
  return words.some((word) => SECRET_WORDS.has(word)) || (words.includes('code') && words.some((word) => SECRET_CODE_WORDS.has(word)));
}

function hasSecretKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasSecretKey);
  if (value === null || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, nested]) => isSecretKey(key) || hasSecretKey(nested));
}

/** Добавляет запись в журнал аудита внутри транзакции действия (withActor или withIdentity). */
export async function writeAudit(tx: Tx, entry: AuditEntry): Promise<void> {
  if (!KNOWN_ACTIONS.has(entry.action)) throw new Error('Журнал аудита: неизвестное действие');
  if (!KNOWN_OBJECT_TYPES.has(entry.objectType)) throw new Error('Журнал аудита: неизвестный вид объекта');
  if (entry.diff !== undefined) {
    if (hasSecretKey(entry.diff)) throw new Error('Журнал аудита: в описании изменения есть поле, похожее на секрет');
    if (JSON.stringify(entry.diff).length > AUDIT_DIFF_MAX_CHARS)
      throw new Error('Журнал аудита: описание изменения слишком большое');
  }
  if (entry.ip != null && isIP(entry.ip) === 0) throw new Error('Журнал аудита: неверный адрес запроса');
  await tx.insert(auditLog).values({
    action: entry.action,
    objectType: entry.objectType,
    objectId: entry.objectId,
    orgId: entry.orgId,
    diff: entry.diff,
    ip: entry.ip ?? undefined,
  });
  queueAdminAlert(entry);
}

// --- Просмотр журнала (FR-ADM-07, решение 0019) ---
// Имена авторов и организаций к строкам журнала добавляет модуль пользователей (hdu/api/audit-view.ts): таблицы
// людей и организаций принадлежат ему (аудит 23.11.2026, находка A2).

export type AuditRow = {
  auditId: string;
  createdOn: Date;
  actorType: string;
  actorId: string | null;
  action: AuditAction;
  objectType: string;
  objectId: string | null;
  orgId: string | null;
  diff: Record<string, unknown> | null;
  ip: string | null;
};

/** Строк на странице журнала. */
export const AUDIT_PAGE_SIZE = 50;
/** Период по умолчанию: последние 7 дней. */
const DEFAULT_PERIOD_MS = 7 * 24 * 3600 * 1000;

const auditQuery = z
  .object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    action: z.enum(AUDIT_ACTIONS).optional(),
    actorType: z.enum(['staff', 'client', 'agent', 'system']).optional(),
    actorId: z.string().trim().min(1).max(100).optional(),
    // Вид объекта из закрытого перечня (план HDC1, шаг 7; К5), а не любой шаблон.
    objectType: z.enum(AUDIT_OBJECT_TYPES).optional(),
    objectId: z.string().trim().min(1).max(200).optional(),
    orgId: z.uuid().optional(),
    // Чтения (просмотр обращения, скачивание вложения) по умолчанию скрыты; show показывает их (аудит 06.12.2026, А5).
    reads: z.literal('show').optional(),
    // Группа действий (группы А2): история раздела настроек (UX7, решение 5 плана, Н6).
    group: z.enum(AUDIT_GROUP_KEYS).optional(),
    // Несколько групп сразу: карточка "Последние изменения" (план HDC1, шаг 5, И1).
    groups: z.array(z.enum(AUDIT_GROUP_KEYS)).min(1).max(AUDIT_GROUP_KEYS.length).optional(),
    // Строк на странице, не больше AUDIT_PAGE_SIZE: карточке нужно несколько строк, а не страница (М4).
    limit: z.int().min(1).max(AUDIT_PAGE_SIZE).optional(),
    // Курсор "Дальше": идентификатор последней строки прошлой страницы.
    cursor: z.uuid().optional(),
    // Курсор "Назад": идентификатор первой строки следующей страницы (UX7, решение 4 плана, А7).
    before: z.uuid().optional(),
  })
  .strict()
  .refine((q) => !(q.cursor && q.before), { message: 'cursor and before together' });

export type AuditPage = {
  items: AuditRow[];
  /** Курсор "Дальше" (параметр cursor); null, если старше записей нет. */
  nextCursor: string | null;
  /** Курсор "Назад" (параметр before); null на первой странице. */
  prevCursor: string | null;
};

/**
 * Страница журнала от новых записей к старым, по 50 строк. Читает только администратор портала:
 * запрос идёт через withActor под ролью hub_app, политика hdc_audit_log_admin_select пропускает только его.
 * Имена автора и организации берутся из общих для показа представления и таблицы (hdu_user_profiles,
 * hdu_organizations) подзапросом: модуль hdc не зависит от кода модуля hdu.
 *
 * Листание в обе стороны (UX7, решение 4 плана, А7): cursor берёт строки старше строки-курсора по убыванию, before
 * берёт строки новее строки-курсора по возрастанию и разворачивает страницу. Лишняя строка сверх страницы говорит,
 * есть ли следующая страница в ту же сторону.
 */
export async function listAudit(ctx: { actor: Actor }, input: unknown): Promise<AuditPage> {
  requireAdmin(ctx);
  const q = parseAuditQuery(input);
  const size = q.limit ?? AUDIT_PAGE_SIZE;
  const before = q.before;
  if (before) {
    const rows = await withActor(ctx.actor, (tx) => selectAuditTx(tx, and(auditWhere(q), newerThan(before)), size + 1, 'asc'));
    const items = rows.slice(0, size).reverse();
    return { items, nextCursor: items.at(-1)?.auditId ?? null, prevCursor: rows.length > size ? (items[0]?.auditId ?? null) : null };
  }
  const rows = await withActor(ctx.actor, (tx) => selectAuditTx(tx, and(auditWhere(q), q.cursor ? olderThan(q.cursor) : undefined), size + 1, 'desc'));
  const items = rows.slice(0, size);
  return {
    items,
    nextCursor: rows.length > size ? (items.at(-1)?.auditId ?? null) : null,
    prevCursor: q.cursor ? (items[0]?.auditId ?? null) : null,
  };
}

type AuditQuery = z.infer<typeof auditQuery>;

function parseAuditQuery(input: unknown): AuditQuery {
  const parsed = auditQuery.safeParse(input ?? {});
  if (!parsed.success) throw new HdcError('invalid_input');
  return parsed.data;
}

// Порядок по времени записи, при равном времени по идентификатору: строки одной транзакции имеют одно время.
const olderThan = (id: string) =>
  sql`(${auditLog.createdOn}, ${auditLog.auditId}) < (select c.created_on, c.audit_id from hdc_audit_log c where c.audit_id = ${id})`;
const newerThan = (id: string) =>
  sql`(${auditLog.createdOn}, ${auditLog.auditId}) > (select c.created_on, c.audit_id from hdc_audit_log c where c.audit_id = ${id})`;

/** Отбор по группам действий через перечень их действий (Н6, И1); у пустых групп совпадений нет. */
function groupWhere(groups: AuditGroupKey[]) {
  if (groups.length === 0) return undefined;
  const actions = groups.flatMap((group) => auditGroupActions(group));
  return actions.length > 0 ? inArray(auditLog.action, actions) : sql`false`;
}

/** Условие отбора журнала без курсора: одно и то же для страницы и выгрузки. */
function auditWhere(q: AuditQuery) {
  const from = q.from ?? new Date(Date.now() - DEFAULT_PERIOD_MS);
  return and(
    gte(auditLog.createdOn, from),
    q.to ? lte(auditLog.createdOn, q.to) : undefined,
    q.action ? eq(auditLog.action, q.action) : undefined,
    // Чтения скрыты, если их не просят флажком; отбор по самому действию чтения показывает его и без флажка.
    !q.action && q.reads !== 'show' ? notInArray(auditLog.action, [...AUDIT_READ_ACTIONS]) : undefined,
    q.actorType ? eq(auditLog.actorType, q.actorType) : undefined,
    q.actorId ? eq(auditLog.actorId, q.actorId) : undefined,
    q.objectType ? eq(auditLog.objectType, q.objectType) : undefined,
    q.objectId ? eq(auditLog.objectId, q.objectId) : undefined,
    q.orgId ? eq(auditLog.orgId, q.orgId) : undefined,
    groupWhere([...(q.group ? [q.group] : []), ...(q.groups ?? [])]),
  );
}

async function selectAuditTx(tx: Tx, where: ReturnType<typeof auditWhere>, limit: number, order: 'asc' | 'desc'): Promise<AuditRow[]> {
  const by = order === 'asc' ? asc : desc;
  const rows = await tx
    .select({
      auditId: auditLog.auditId,
      createdOn: auditLog.createdOn,
      actorType: auditLog.actorType,
      actorId: auditLog.actorId,
      action: auditLog.action,
      objectType: auditLog.objectType,
      objectId: auditLog.objectId,
      orgId: auditLog.orgId,
      diff: auditLog.diff,
      ip: sql<string | null>`host(${auditLog.ip})`,
    })
    .from(auditLog)
    .where(where)
    .orderBy(by(auditLog.createdOn), by(auditLog.auditId))
    .limit(limit);
  return rows.map((row) => ({ ...row, action: row.action as AuditAction, diff: row.diff ?? null }));
}

/** Строк в одной выгрузке журнала. */
export const AUDIT_EXPORT_MAX_ROWS = 10_000;

/**
 * Выгрузка журнала по тем же отборам, что и экран (аудит удобства 06.12.2026, А6; решение 0290): только администратор,
 * вход не старше 15 минут, не больше 10 выгрузок в час, не больше AUDIT_EXPORT_MAX_ROWS строк. Сама выгрузка пишется в
 * журнал в той же транзакции: число строк и отборы, без содержимого строк.
 */
export async function exportAudit(ctx: StaffContext, input: unknown, now: Date = new Date()): Promise<{ items: AuditRow[]; truncated: boolean }> {
  requireFreshAdmin(ctx, now);
  // Выгрузка идёт с начала отбора: курсоры страницы экрана не учитываются.
  const q: AuditQuery = { ...parseAuditQuery(input), cursor: undefined, before: undefined };
  const limit = await consumeRateLimit(rateKey('audit-export:user', ctx.actor.userId), RATE_RULES.auditExportPerUser, now);
  if (!limit.allowed) throw new HdcError('rate_limited');
  const filters = Object.fromEntries(Object.entries(q).filter(([, value]) => value !== undefined).map(([key, value]) => [key, value instanceof Date ? value.toISOString() : value]));
  return withActor(ctx.actor, async (tx) => {
    const rows = await selectAuditTx(tx, auditWhere(q), AUDIT_EXPORT_MAX_ROWS + 1, 'desc');
    const items = rows.slice(0, AUDIT_EXPORT_MAX_ROWS);
    await writeAudit(tx, { action: 'audit.exported', objectType: 'audit_log', diff: { rows: items.length, filters } });
    return { items, truncated: rows.length > AUDIT_EXPORT_MAX_ROWS };
  });
}


/** Срок хранения журнала аудита, лет (ТЗ 14.6; решение владельца 24.11.2026). Тот же срок стоит в политике базы. */
export const AUDIT_RETENTION_YEARS = 3;

/**
 * Ночная очистка журнала: записи старше срока хранения, пачками, чтобы не держать долгую блокировку. Возвращает число
 * удалённых записей. Более свежую запись не удалит и ошибочный вызов: её не пускает политика базы.
 */
export async function cleanupAudit(actor: SystemActor, now: Date = new Date()): Promise<number> {
  const before = new Date(now);
  before.setUTCFullYear(before.getUTCFullYear() - AUDIT_RETENTION_YEARS);
  return deleteInBatches(actor, { table: auditLog, id: auditLog.auditId, where: lt(auditLog.createdOn, before) });
}
