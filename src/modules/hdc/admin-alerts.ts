import 'server-only';
import { sql } from 'drizzle-orm';
import { type Actor, afterCommit, type SystemActor, withActor } from '@/db/with-actor';
import type { AuditEntry } from './audit';
import { enqueue } from './jobs';
import type { AuditAction } from '@/audit-registry';

// Сигналы о действиях администратора (план HDC2, 0.2; решение 0656). Отбор идёт по записи журнала аудита: действие из
// закрытого списка ставит задачу ops.admin_action сразу после фиксации своей транзакции. Откатилось действие: нет ни
// записи, ни сигнала. Отправляет фоновый процесс (src/worker/admin-alerts.ts).

/**
 * Настройки, смена которых ослабляет защиту, открывает данные модели или внешней системе, удаляет данные, звонит клиентам.
 * Те же функции помечены sensitive в реестре src/settings-registry.ts, списки сверяет тест settings-registry.
 */
export const SENSITIVE_SETTINGS: ReadonlySet<string> = new Set([
  'staff.second_factor',
  'ai.enabled',
  'ai.triage_enabled',
  'ai.free.mode',
  'ai.actions.enabled',
  'ai.new_org_default',
  'candidates.enabled',
  'kb.answer_enabled',
  'kb.ai_authoring_enabled',
  'telephony.recording',
  'telephony.transcription',
  'telephony.voice_auto',
  'hrm.kpi_export_enabled',
  'retention.client_data_enabled',
  'retention.tickets_enabled',
  'cc1.enabled',
  'cc1.operators',
  'cc1.campaigns',
  'cc1.dial',
  'cc1.analysis',
  'cc1.transcription',
]);

type Rule = true | ((entry: AuditEntry) => boolean);

/** Закрытый список действий с немедленным сигналом. Расширяется решением. */
const ADMIN_ALERTS: Partial<Record<AuditAction, Rule>> = {
  // Роль администратора выдана или снята: смена роли и приглашение сразу администратором.
  'staff.role_changed': ({ diff }) => diff?.from !== diff?.to && (diff?.from === 'admin' || diff?.to === 'admin'),
  'staff.invited': ({ diff }) => diff?.role === 'admin',
  'staff.state_changed': true,
  'staff.reset': true,
  'session.revoked_bulk': true,
  'audit.exported': true,
  'agent.token_issued': true,
  'agent.token_revoked': true,
  'webhook.created': true,
  'webhook.secret_rotated': true,
  'server.added': true,
  'server.disabled': true,
  'server.enabled': true,
  'server.updated': true,
  'server.widget_updated': true,
  'server.context_secret_created': true,
  'server.push_updated': true,
  'server.push_secret_created': true,
  'settings.changed': ({ objectId }) => objectId !== undefined && SENSITIVE_SETTINGS.has(objectId),
  // Получатели самих сигналов: прежние получатели узнают, что их заменили.
  'settings.oncall_changed': true,
  'settings.oncall_bot_replaced': true,
  'channel.recording_changed': true,
  'channel.transcription_changed': true,
  'channel.voice_auto_changed': true,
};

export type AdminAlert = {
  action: AuditAction;
  objectType: string;
  objectId: string | null;
  /** Название объекта из записи журнала (токен, вебхук). */
  name: string | null;
  from: string | null;
  to: string | null;
  /** Кто получал сигналы до смены получателей: адреса через запятую и чат. */
  previousEmails?: string | null;
  previousChat?: string | null;
};

const plain = (value: unknown): string | null => (['string', 'number', 'boolean'].includes(typeof value) ? String(value).slice(0, 200) : null);
const addresses = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

/** Сигнал по записи журнала или null. Списки и объекты из описания изменения в сигнал не идут: они есть в журнале. */
export function adminAlertOf(entry: AuditEntry): AdminAlert | null {
  const rule = ADMIN_ALERTS[entry.action];
  if (!rule || (rule !== true && !rule(entry))) return null;
  const diff = entry.diff ?? {};
  const alert: AdminAlert = {
    action: entry.action,
    objectType: entry.objectType,
    objectId: entry.objectId ?? null,
    name: plain(diff.name),
    from: plain(diff.from),
    to: plain(diff.to) ?? plain(diff.on),
  };
  if (entry.action !== 'settings.oncall_changed') return alert;
  const previous = (diff.previous ?? {}) as Record<string, unknown>;
  const watch = addresses(previous.watchEmails);
  return { ...alert, previousEmails: (watch.length > 0 ? watch : addresses(previous.emails)).join(',') || null, previousChat: plain(previous.chatId) };
}

/** Кто действовал: сотрудник или, если запись пишет система от имени сотрудника, названный в ней автор. */
function authorOf(actor: Actor, entry: AuditEntry): { actorId: string | null; job: string | null } {
  if (actor.type === 'system') return { actorId: plain(entry.diff?.by), job: actor.job };
  return { actorId: actor.type === 'public' ? null : actor.userId, job: null };
}

/**
 * Ставит сигнал, если запись журнала в закрытом списке. Вызывает writeAudit внутри транзакции действия, задача уходит в
 * очередь после её фиксации. В самой транзакции поставить нельзя: роль hub_auth (сотрудники, сессии, серверы) не имеет
 * прав на очередь. Сбой постановки пишет в журнал процесса enqueue, действие он не ломает.
 */
export function queueAdminAlert(entry: AuditEntry): void {
  const alert = adminAlertOf(entry);
  if (!alert) return;
  const at = new Date().toISOString();
  afterCommit((actor) =>
    enqueue('ops.admin_action', {
      ...alert,
      previousEmails: alert.previousEmails ?? null,
      previousChat: alert.previousChat ?? null,
      ...authorOf(actor, entry),
      ip: entry.ip ?? ('ip' in actor ? (actor.ip ?? null) : null),
      at,
    }),
  );
}

/**
 * Сколько сигналов каждого вида поставлено с этого времени: для сводки за неделю. Журнал аудита системе не виден
 * (политика базы), поэтому считаются задачи очереди: выполненные хранятся 15 суток (scripts/db/pgboss.mjs).
 */
export async function adminAlertsSince(actor: SystemActor, since: Date): Promise<{ action: string; count: number }[]> {
  const result = await withActor(actor, (tx) =>
    tx.execute<{ action: string; count: number }>(
      sql`select data->>'action' as action, count(*)::int as count from pgboss.job where name = 'ops.admin_action' and created_on > ${since} group by 1 order by 2 desc, 1`,
    ),
  );
  return result.rows;
}
