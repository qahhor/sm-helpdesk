import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import { type ClientActor, type StaffActor, withActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import { consumeRateLimit, enqueue, rateKey, writeAudit } from '@/modules/hdc/api';
import { RATE_RULES } from '@/modules/hdc/pref';
import { logEvent } from '@/lib/log';
import { articleByNumberTx, readerLocales, sectionByNumberTx } from '../core/reader';
import { HdkError } from '../error';
import { ARTICLE_NUMBER_MAX } from '../pref';

const exportInput = z.strictObject({
  target: z.enum(['article', 'section']),
  number: z.int().positive().max(ARTICLE_NUMBER_MAX),
  locale: z.enum(LOCALES),
  format: z.enum(['pdf', 'docx', 'markdown']),
});

/**
 * Незавершённых выгрузок (в очереди и в работе) на одного пользователя (решение 0253): один читатель
 * не занимает общую очередь export, остальные ждут не дольше нескольких заданий.
 */
export const KB_EXPORT_PENDING_MAX = 3;

/** Постановка задания и аудит проходят в одной транзакции от читателя. */
export async function requestKbExport(actor: ClientActor | StaffActor, input: unknown) {
  const parsed = exportInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const { target, number, locale, format } = parsed.data;
  const limit = await consumeRateLimit(rateKey('kb-export:user', actor.userId), RATE_RULES.kbExportPerUser);
  if (!limit.allowed) throw new HdkError('rate_limited', { retryAfterSec: limit.retryAfterSec });
  const result = await withActor(actor, async (tx) => {
    // Счёт незавершённых и вставка под одной блокировкой пользователя: одновременные запросы предел не обходят.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('kb.export:' || app.user_id(), 0))`);
    const pending = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from hdk_exports where requested_by = app.user_id() and status in ('queued', 'running')
    `);
    if (pending.rows[0]!.n >= KB_EXPORT_PENDING_MAX) throw new HdkError('rate_limited', { retryAfterSec: 60 });
    const visible = target === 'article' ? await articleByNumberTx(tx, number, readerLocales(locale)) : await sectionByNumberTx(tx, number, locale);
    if (!visible) throw new HdkError('not_found');
    // У приложения есть INSERT только на эти четыре столбца. Остальные заполняет база.
    const jobs = await tx.execute<{ export_id: string }>(sql`
      insert into hdk_exports (target, target_number, locale, format)
      values (${target}, ${number}, ${locale}, ${format}) returning export_id
    `);
    const exportId = jobs.rows[0]!.export_id;
    await writeAudit(tx, {
      action: 'kb.export_requested',
      objectType: 'kb_export',
      objectId: exportId,
      orgId: actor.type === 'client' ? actor.orgId : undefined,
      diff: { target, number, locale, format },
    });
    return { exportId, status: 'queued' as const };
  });
  // При недоступной очереди сохранённое задание подберёт ежеминутный обход.
  await enqueue('kb.export', {}).catch(() => logEvent('warn', 'kb.export_wake_failed', {}));
  return result;
}
