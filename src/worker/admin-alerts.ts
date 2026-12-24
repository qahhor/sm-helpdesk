import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { adminAlertsSince } from '@/modules/hdc/api';
import { type AdminAlertDeps, adminAlertText, adminDigestText, sendAdminAlert } from '@/modules/hdn/api/admin-alerts';
import { namesOf } from '@/modules/hdu/api/members';

// Задачи ops.admin_action и ops.admin_digest фонового процесса (план HDC2, 0.2; решение 0656). Частью модуля не является:
// отбор и счёт даёт ядро, имена модуль пользователей, отправку модуль уведомлений.

const text = z.string().max(4000).nullable();
const alertJob = z.object({
  action: z.string().max(100),
  objectType: z.string().max(100),
  objectId: text,
  name: text,
  actorId: text,
  job: text,
  ip: text,
  at: z.iso.datetime(),
  from: text,
  to: text,
  previousEmails: text,
  previousChat: text,
});

const uuid = z.uuid();
const PEOPLE = new Set(['staff', 'user']);
const WEEK_MS = 7 * 24 * 3600 * 1000;

/** Никому не ушло. Есть получатели: ошибка, чтобы очередь повторила. Получателей нет: повтор не поможет, след в журнале. */
function requireDelivery(result: { targets: number; delivered: number }, action: string): void {
  if (result.delivered > 0) return;
  logEvent('error', 'ops.admin_alert_undelivered', { action, targets: result.targets });
  if (result.targets > 0) throw new Error('сигнал о действии администратора не доставлен');
}

/** Один сигнал: имена автора и сотрудника подставляются в момент отправки, в задаче только идентификаторы. */
export async function runAdminActionJob(actor: SystemActor, job: { id: string; data: unknown }, deps: AdminAlertDeps = {}): Promise<void> {
  const data = alertJob.parse(job.data);
  const person = PEOPLE.has(data.objectType) ? data.objectId : null;
  const names = await namesOf(actor, [data.actorId, person].filter((id) => uuid.safeParse(id).success));
  // Идентификатор без имени читателю ничего не говорит: подробности есть в журнале аудита.
  const object = data.name ?? (person && names.get(person)) ?? (data.objectId && !uuid.safeParse(data.objectId).success ? data.objectId : null);
  const message = adminAlertText({ ...data, object, who: data.actorId ? (names.get(data.actorId) ?? data.actorId) : null, at: new Date(data.at) });
  requireDelivery(await sendAdminAlert({ text: message, key: job.id, previousEmails: data.previousEmails?.split(',') ?? [], previousChat: data.previousChat }, deps), data.action);
}

/** Сводка за неделю. Уходит и без действий: так видно, что сигналы вообще доходят. */
export async function runAdminDigest(actor: SystemActor, now: Date = new Date(), deps: AdminAlertDeps = {}): Promise<void> {
  const rows = await adminAlertsSince(actor, new Date(now.getTime() - WEEK_MS));
  requireDelivery(await sendAdminAlert({ text: adminDigestText(rows), key: `digest-${now.toISOString().slice(0, 10)}` }, deps), 'digest');
}
