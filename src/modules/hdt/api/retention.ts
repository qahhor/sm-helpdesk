import 'server-only';
import { and, eq, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { getStorage, readSetting, writeAudit } from '@/modules/hdc/api';
import { contractEndedOrgIds } from '@/modules/hdu/api/orgs';
import { attachments, tickets } from '../schema';

// Модуль hdt, слой api: сроки хранения данных клиентов (ТЗ 14.6, решение 78; волна 7, T2; решение 0162).
//   - вложения хранятся 1 год после закрытия обращения;
//   - обращения и переписка хранятся, пока действует договор, и 3 года после его окончания.
// Ночная задача retention.client_data включается настройкой retention.client_data_enabled. Миграция 0292 записала true
// с записью в журнал аудита (решение 0296, ответ 7; веха CA, решение 0311): удаление вложений включено. Нет строки
// настройки или в ней false (администратор вернул пробный прогон): задача только считает, что подошло бы под удаление,
// пишет числа в журнал работы и ничего не меняет.
//
// Включённая задача удаляет файл вложения из хранилища и ставит строке отметку expired: строка остаётся, клиент её не
// видит (политика отдаёт клиенту только файлы clean). Порядок: сначала файл, потом отметка. Удаление в хранилище
// повторяемо (отсутствующий объект не ошибка), поэтому строка, чей файл удалить не удалось, остаётся clean и попадает в
// следующий прогон; строка, чей файл удалён, а отметка не записалась (сбой базы, остановка процесса), тоже. Обратный
// порядок оставлял файл в хранилище навсегда: помеченную строку задача больше не выбирала (проверка W7, R2).
// Трогаются только проверенные файлы (clean): непроверенные, заражённые и отклонённые ведёт проверка файлов (R7).
//
// Обращения (MR12 часть В, решения 0508, 0511): удаление включает отдельная настройка retention.tickets_enabled, по
// умолчанию выключенная (включается после ответа юриста). Без неё задача только считает такие обращения. Включённая
// задача берёт пачку обращений, удаляет из хранилища все их файлы, затем одной транзакцией вызывает функцию базы
// app.hdt_purge_tickets и пишет запись журнала аудита с числом. Обращение, чей файл хранилище не удалило, в пачку не
// идёт и ждёт следующего прогона. Функция и политики базы сами не пропускают обращение не по сроку и актора не системы.

const RETENTION_ENABLED_SETTING = 'retention.client_data_enabled';
/** Удаление обращений по сроку (решение 0511): по умолчанию выключено, отдельно от удаления вложений. */
const RETENTION_TICKETS_SETTING = 'retention.tickets_enabled';
/** Вложения: год после закрытия обращения. Обращения: три года после окончания договора. */
const ATTACHMENT_RETENTION_DAYS = 365;
const TICKET_RETENTION_YEARS = 3;
/** Файлов в пачке: остальное в следующую ночь. */
const BATCH = 500;
/** Пачек за прогон, если в пачках были неудачи удаления: следующая пачка идёт после неудачных строк. */
const MAX_ROUNDS = 5;
/** Обращений в одной транзакции удаления и пачек за прогон: остальное в следующую ночь. */
const TICKET_BATCH = 100;
const TICKET_ROUNDS = 20;

/** Курсор пачки: время создания текстом базы (микросекунды не теряются, как в Date) и идентификатор. */
type Cursor = { createdOn: string; attachmentId: string };

export type RetentionReport = {
  mode: 'dry_run' | 'delete';
  /** Файлы обращений, закрытых больше года назад (в пределах взятых пачек). */
  attachmentsDue: number;
  /** Файл удалён из хранилища, строка помечена. */
  attachmentsExpired: number;
  /** Хранилище не удалило файл: строка не тронута, файл возьмёт следующий прогон. */
  attachmentsFailed: number;
  /** Организации, договор с которыми кончился больше трёх лет назад, и их обращения. */
  orgsDue: number;
  ticketsDue: number;
  ticketsDeleted: number;
  /** Файлы удаляемых обращений, которые хранилище не удалило: их обращения ждут следующего прогона. */
  ticketFilesFailed: number;
};

/** День ГГГГ-ММ-ДД по UTC за years лет до now. */
function yearsBefore(now: Date, years: number): string {
  const day = new Date(now);
  day.setUTCFullYear(day.getUTCFullYear() - years);
  return day.toISOString().slice(0, 10);
}

export async function runClientDataRetention(system: SystemActor, now: Date = new Date()): Promise<RetentionReport> {
  if (system.type !== 'system') throw new Error('hdt: задача сроков хранения только для системы');
  // MET1. Срок производных связей не зависит от настройки удаления самих обращений.
  await withActor(system, (tx) => tx.execute(sql`delete from hdt_repeat_reviews where expires_on <= ${now.toISOString()}::timestamptz`));
  const enabled = (await readSetting(RETENTION_ENABLED_SETTING)) === true;
  const closedBefore = new Date(now.getTime() - ATTACHMENT_RETENTION_DAYS * 86_400_000);
  const orgIds = await contractEndedOrgIds(system, yearsBefore(now, TICKET_RETENTION_YEARS));

  const batchAfter = (cursor: Cursor | null) =>
    withActor(system, (tx) =>
      tx
        .select({ attachmentId: attachments.attachmentId, storageKey: attachments.storageKey, createdOn: sql<string>`${attachments.createdOn}::text` })
        .from(attachments)
        .innerJoin(tickets, eq(tickets.ticketId, attachments.ticketId))
        .where(
          and(
            isNotNull(attachments.ticketId),
            eq(attachments.scanStatus, 'clean'),
            eq(tickets.status, 'closed'),
            lt(tickets.closedOn, closedBefore),
            cursor ? sql`(${attachments.createdOn}, ${attachments.attachmentId}) > (${cursor.createdOn}::timestamptz, ${cursor.attachmentId}::uuid)` : undefined,
          ),
        )
        .orderBy(attachments.createdOn, attachments.attachmentId)
        .limit(BATCH),
    );
  const ticketsDue = await withActor(system, async (tx) => {
    const [counted] = orgIds.length
      ? await tx.select({ count: sql<number>`count(*)::int` }).from(tickets).where(inArray(tickets.orgId, orgIds))
      : [{ count: 0 }];
    return counted?.count ?? 0;
  });
  let due = await batchAfter(null);

  const report: RetentionReport = { mode: enabled ? 'delete' : 'dry_run', attachmentsDue: due.length, attachmentsExpired: 0, attachmentsFailed: 0, orgsDue: orgIds.length, ticketsDue, ticketsDeleted: 0, ticketFilesFailed: 0 };
  if (orgIds.length > 0 && (await readSetting(RETENTION_TICKETS_SETTING)) === true) await purgeTickets(system, orgIds, now, report);
  if (!enabled || due.length === 0) {
    logEvent(report.ticketFilesFailed > 0 ? 'warn' : 'info', enabled ? 'retention.client_data' : 'retention.client_data_dry_run', { ...report });
    return report;
  }

  // Сначала файлы, затем отметка и запись журнала одной транзакцией, и только по удалённым файлам. Если в полной пачке
  // были неудачи, прогон берёт следующую пачку после неё (курсор по времени и идентификатору), не больше MAX_ROUNDS
  // пачек: файлы, которые хранилище стабильно не удаляет, не держат остальные (проверка 08.12.2026). Неудачные строки
  // остаются clean и попадают в следующий прогон.
  const storage = getStorage();
  const removed: string[] = [];
  for (let round = 1; ; round += 1) {
    let failed = 0;
    for (const row of due) {
      try {
        await storage.remove(row.storageKey);
        removed.push(row.attachmentId);
      } catch {
        failed += 1;
      }
    }
    report.attachmentsFailed += failed;
    const last = due.at(-1);
    if (failed === 0 || due.length < BATCH || round >= MAX_ROUNDS || !last) break;
    due = await batchAfter({ createdOn: last.createdOn, attachmentId: last.attachmentId });
    if (due.length === 0) break;
    report.attachmentsDue += due.length;
  }
  if (removed.length > 0) {
    const marked = await withActor(system, async (tx) => {
      const rows = await tx
        .update(attachments)
        .set({ scanStatus: 'expired' })
        .where(and(inArray(attachments.attachmentId, removed), eq(attachments.scanStatus, 'clean')))
        .returning({ attachmentId: attachments.attachmentId });
      if (rows.length > 0) await writeAudit(tx, { action: 'retention.attachments_expired', objectType: 'retention', objectId: now.toISOString().slice(0, 10), diff: { count: rows.length, olderThanDays: ATTACHMENT_RETENTION_DAYS } });
      return rows;
    });
    report.attachmentsExpired = marked.length;
  }
  logEvent(report.attachmentsFailed > 0 ? 'warn' : 'info', 'retention.client_data', { ...report });
  return report;
}

const uuidArray = (ids: readonly string[]) => sql`ARRAY[${sql.join(ids.map((id) => sql`${id}`), sql`, `)}]::uuid[]`;

/** Удаление обращений организаций с договором, кончившимся больше трёх лет назад (решение 0511). */
async function purgeTickets(system: SystemActor, orgIds: readonly string[], now: Date, report: RetentionReport): Promise<void> {
  const storage = getStorage();
  let after: string | null = null;
  for (let round = 0; round < TICKET_ROUNDS; round += 1) {
    const cursor: string | null = after;
    const batch: { ticketId: string }[] = await withActor(system, (tx) =>
      tx
        .select({ ticketId: tickets.ticketId })
        .from(tickets)
        .where(and(inArray(tickets.orgId, [...orgIds]), cursor ? sql`${tickets.ticketId} > ${cursor}::uuid` : undefined))
        .orderBy(tickets.ticketId)
        .limit(TICKET_BATCH),
    );
    if (batch.length === 0) break;
    after = batch.at(-1)!.ticketId;
    const ids = batch.map((row) => row.ticketId);
    // Все файлы обращений пачки, включая уже помеченные: удаление в хранилище повторяемо.
    const files = await withActor(system, (tx) =>
      tx.select({ ticketId: attachments.ticketId, storageKey: attachments.storageKey }).from(attachments).where(inArray(attachments.ticketId, ids)),
    );
    const blocked = new Set<string>();
    for (const file of files) {
      try {
        await storage.remove(file.storageKey);
      } catch {
        report.ticketFilesFailed += 1;
        if (file.ticketId) blocked.add(file.ticketId);
      }
    }
    const ready = ids.filter((id) => !blocked.has(id));
    if (ready.length === 0) continue;
    const deleted = await withActor(system, async (tx) => {
      const rows = await tx.execute<{ n: number }>(sql`select app.hdt_purge_tickets(${uuidArray(ready)}) as n`);
      const n = Number(rows.rows[0]?.n ?? 0);
      if (n > 0) await writeAudit(tx, { action: 'retention.tickets_deleted', objectType: 'retention', objectId: now.toISOString().slice(0, 10), diff: { count: n, olderThanYears: TICKET_RETENTION_YEARS } });
      return n;
    });
    report.ticketsDeleted += deleted;
    if (batch.length < TICKET_BATCH) break;
  }
}
