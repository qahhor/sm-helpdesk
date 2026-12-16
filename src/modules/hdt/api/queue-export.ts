import 'server-only';
import { namesOf, type OrgSummary, orgSummaries, type StaffContext } from '@/modules/hdu/api';
import { loadSlaConfigForRequest } from '@/modules/hdr/api';
import { type QueueAfter, queueCountUpToTx, type QueueExportRecord, queueExportBatchTx, type QueueKey, queueViewTx, saveQueueViewTx } from '../core/agent-queues';
import { HdtError } from '../error';
import { consumeRateLimit, rateKey } from '@/modules/hdc/api';
import { RATE_RULES } from '@/modules/hdc/pref';
import { CSV_BOM, CSV_MAX_ROWS, CSV_SEPARATOR, csvCell, type CsvValue, localMinute } from '../metrics-util';
import { auditAsStaff } from '../core/metrics';
import { parseInput, queueInput, queueViewInput } from '../input';
import { METRICS_BREAKDOWN_ROLES, QUEUE_HIDEABLE_COLUMNS, type QueueHideableColumn } from '../pref';
import { queueFilterOf, searchOf } from './agent';

// Модуль hdt, слой api: выгрузка очереди в CSV и выбор столбцов (MR12, решение 0509). Вынесено из agent.ts
// (HDT2, К21): рабочее место сотрудника и его выгрузка в разных файлах.

// --- Выгрузка очереди в CSV и выбор столбцов (MR12, решение 0509; правило интерфейса 5 ТЗ) ---

export type QueueView = { hidden: QueueHideableColumn[] };

/** Скрытые столбцы своей очереди. Чужой вид не читается: политика RLS пускает только к своей строке. */
export async function getQueueView(ctx: StaffContext): Promise<QueueView> {
  const stored = await queueViewTx(ctx.actor);
  return { hidden: QUEUE_HIDEABLE_COLUMNS.filter((column) => stored.includes(column)) };
}

export async function saveQueueView(ctx: StaffContext, input: unknown): Promise<void> {
  const data = parseInput(queueViewInput, input ?? {});
  await saveQueueViewTx(ctx.actor, data.hidden);
}

/**
 * Столбцы файла: ключи, заголовки на языке сотрудника подставляет обработчик адреса. Темы обращения нет (решение 16):
 * в ней бывает текст клиента. Скрытый в очереди столбец не попадает и в файл.
 */
const EXPORT_QUEUE_COLUMNS = ['number', 'priority', 'status', 'sla', 'assignee', 'org', 'channel', 'line', 'created'] as const;
export type QueueExportColumn = (typeof EXPORT_QUEUE_COLUMNS)[number];

export type QueueExport = { queue: QueueKey; columns: QueueExportColumn[]; rows: CsvValue[][]; truncated: boolean };

/** Выгружают те же роли, что показатели (решение 16): Customer Care, продукт, администратор и руководители линий. */
export function canExportQueue(ctx: StaffContext): boolean {
  return ctx?.actor?.type === 'staff' && ((METRICS_BREAKDOWN_ROLES as readonly string[]).includes(ctx.actor.staffRole) || ctx.isLead === true);
}

/** Строк в одной пачке выгрузки: одна короткая транзакция и один запрос имён на пачку (план HDT1, М2). */
const EXPORT_BATCH_ROWS = 1000;

/**
 * Выгрузка, готовая к записи (план HDT1, М2): столбцы, усечение и число строк известны до первой строки файла,
 * строки читаются пачками по ключу листания, когда их просит поток ответа. batches можно пройти один раз.
 */
export type QueueExportStream = { queue: QueueKey; columns: QueueExportColumn[]; truncated: boolean; rows: number; batches: () => AsyncGenerator<CsvValue[][]> };

/**
 * Очередь в CSV (MR12, решение 0509): те же условия и права RLS, что у экрана, все строки до CSV_MAX_ROWS (поиск по
 * тексту до 250 лучших совпадений, как на экране). Не больше 20 выгрузок в час на сотрудника, каждая в журнале аудита.
 * Статус, приоритет, канал и линия кодами, как в выгрузке показателей; время в часовом поясе календаря сроков.
 * Поток (план HDT1, М2): узкий запрос без темы пачками по EXPORT_BATCH_ROWS после ключа (значение сортировки и
 * ticket_id), каждая пачка своей транзакцией, имена организаций и исполнителей пачками и только ещё не известные.
 * Память не растёт с размером выгрузки. batchSize и maxRows задают только тесты; вход сотрудника их не меняет.
 */
export async function openQueueExport(ctx: StaffContext, input: unknown, opts: { now?: Date; batchSize?: number; maxRows?: number } = {}): Promise<QueueExportStream> {
  if (!canExportQueue(ctx)) throw new HdtError('forbidden');
  const data = parseInput(queueInput, input ?? {});
  const limit = await consumeRateLimit(rateKey('queue-export:user', ctx.actor.userId), RATE_RULES.queueExportPerUser, opts.now ?? new Date());
  if (!limit.allowed) throw new HdtError('rate_limited', { retryAfterSec: limit.retryAfterSec });
  const batchSize = Math.max(1, opts.batchSize ?? EXPORT_BATCH_ROWS);
  const maxRows = Math.max(1, opts.maxRows ?? CSV_MAX_ROWS);
  const hidden = (await getQueueView(ctx)).hidden as readonly string[];
  const columns = EXPORT_QUEUE_COLUMNS.filter((column) => !hidden.includes(column));
  const search = await searchOf(ctx, data.q);
  const scope = search === 'too_short' ? null : { queue: data.queue, sort: data.sort, search, tagId: data.tag, filter: queueFilterOf(ctx, data) };
  // Сколько строк будет, до первой строки файла: строка об усечении идёт первой. Подсчёт не дальше предела + 1.
  const found = scope ? await queueCountUpToTx(ctx.actor, scope, maxRows + 1) : 0;
  const truncated = found > maxRows;
  const total = Math.min(found, maxRows);
  const zone = (await loadSlaConfigForRequest(ctx.actor)).calendar.timeZone;
  await auditAsStaff(ctx.actor, { action: 'queue.exported', objectType: 'queue', diff: { queue: data.queue, rows: total, truncated, filtered: Boolean(data.q || data.tag || data.priority || data.status || data.assignee || data.channel || data.org) } });
  const orgNames = new Map<string, string>();
  const staffNames = new Map<string, string>();
  const cell = (row: QueueExportRecord, column: QueueExportColumn): CsvValue => {
    switch (column) {
      case 'number': return row.number;
      case 'priority': return row.priority;
      case 'status': return row.status;
      case 'sla': return localMinute(row.dueOn, zone);
      case 'assignee': return row.assigneeId ? (staffNames.get(row.assigneeId) ?? '') : '';
      case 'org': return orgNames.get(row.orgId) ?? '';
      case 'channel': return row.source;
      case 'line': return row.queue;
      case 'created': return localMinute(row.createdOn, zone);
    }
  };
  async function* batches(): AsyncGenerator<CsvValue[][]> {
    if (!scope) return;
    let after: QueueAfter | undefined;
    let left = total;
    while (left > 0) {
      const take = Math.min(batchSize, left);
      const records = await queueExportBatchTx(ctx.actor, { ...scope, limit: take, ...(after ? { after } : {}) });
      if (records.length === 0) return;
      left -= records.length;
      // Имена пачкой и только те, которых ещё нет: у выгрузки в 50 тысяч строк организации и исполнители повторяются.
      const newOrgs = [...new Set(records.map((row) => row.orgId))].filter((id) => !orgNames.has(id));
      const newStaff = [...new Set(records.map((row) => row.assigneeId).filter((id): id is string => id !== null && !staffNames.has(id)))];
      const [orgs, names] = await Promise.all([
        newOrgs.length > 0 ? orgSummaries(ctx, newOrgs) : new Map<string, OrgSummary>(),
        newStaff.length > 0 ? namesOf(ctx.actor, newStaff) : new Map<string, string>(),
      ]);
      for (const id of newOrgs) orgNames.set(id, orgs.get(id)?.name ?? '');
      for (const id of newStaff) staffNames.set(id, names.get(id) ?? '');
      yield records.map((row) => columns.map((column) => cell(row, column)));
      if (records.length < take) return;
      const last = records.at(-1)!;
      after = { key: last.sortKey, ticketId: last.ticketId };
    }
  }
  return { queue: data.queue, columns, truncated, rows: total, batches };
}

/** Вся выгрузка строками в памяти: для проверок и небольших списков. Файл ответа пишет queueCsvStream. */
export async function exportQueue(ctx: StaffContext, input: unknown, now: Date = new Date()): Promise<QueueExport> {
  const out = await openQueueExport(ctx, input, { now });
  const rows: CsvValue[][] = [];
  for await (const batch of out.batches()) rows.push(...batch);
  return { queue: out.queue, columns: out.columns, rows, truncated: out.truncated };
}

/**
 * Файл CSV потоком (план HDT1, М2): те же байты, что buildCsv (метка порядка байтов, точка с запятой, CRLF после
 * каждой строки, строка об усечении первой), но пачка за пачкой: следующая читается, когда сотрудник забрал прошлую.
 * Сотрудник прервал загрузку: чтение пачек останавливается.
 */
export function queueCsvStream(header: readonly string[], batches: AsyncGenerator<readonly (readonly CsvValue[])[]>, opts: { notice?: string } = {}): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const line = (row: readonly CsvValue[]) => `${row.map(csvCell).join(CSV_SEPARATOR)}\r\n`;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(`${CSV_BOM}${opts.notice ? `${csvCell(opts.notice)}\r\n` : ''}${line(header)}`));
    },
    async pull(controller) {
      const next = await batches.next();
      if (next.done) return controller.close();
      controller.enqueue(encoder.encode(next.value.map(line).join('')));
    },
    async cancel() {
      await batches.return(undefined);
    },
  });
}
