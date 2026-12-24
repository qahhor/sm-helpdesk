import 'server-only';
import { searchText } from '@/db/search';
import { and, desc, gt, inArray, lte, type SQL, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { announcements, announcementTranslations } from '../schema';

// Модуль hdp, слой core: запросы объявлений сотрудника (план HDP1, часть З, К3: запросы из api в core).

export type StaffAnnouncementScope = 'current' | 'ended';
type AnnouncementRow = typeof announcements.$inferSelect;
type AnnouncementTextRow = typeof announcementTranslations.$inferSelect;

/**
 * Страница объявлений сотрудника (план HDP1, Г, М2). current: действующие и запланированные, по началу, новые сверху;
 * ended: закончившиеся, по концу, новые сверху. after: идентификатор последнего объявления прошлой страницы, ключ
 * берётся из его строки.
 */
export async function staffAnnouncementsTx(
  tx: Tx,
  opts: { q: string | undefined; scope: StaffAnnouncementScope; after: string | null; limit: number; now: Date },
): Promise<{ rows: AnnouncementRow[]; texts: AnnouncementTextRow[] }> {
  const ended = opts.scope === 'ended';
  const moment = ended ? announcements.endsOn : announcements.startsOn;
  const where: SQL[] = [ended ? lte(announcements.endsOn, opts.now) : gt(announcements.endsOn, opts.now)];
  if (opts.q) where.push(inArray(announcements.announcementId,tx.select({id:announcementTranslations.announcementId}).from(announcementTranslations)
    .where(searchText(sql`concat_ws(' ',${announcementTranslations.title},${announcementTranslations.body})`,opts.q))));
  if (opts.after !== null) {
    // Ключ страницы из строки последнего объявления прошлой страницы: момент и идентификатор.
    const last = ended
      ? sql`(select c.ends_on, c.announcement_id from hdp_announcements c where c.announcement_id = ${opts.after})`
      : sql`(select c.starts_on, c.announcement_id from hdp_announcements c where c.announcement_id = ${opts.after})`;
    where.push(sql`(${moment}, ${announcements.announcementId}) < ${last}`);
  }
  const rows = await tx
    .select()
    .from(announcements)
    .where(and(...where))
    .orderBy(desc(moment), desc(announcements.announcementId))
    .limit(opts.limit);
  const texts = rows.length === 0 ? [] : await tx.select().from(announcementTranslations).where(inArray(announcementTranslations.announcementId, rows.map((r) => r.announcementId)));
  return { rows, texts };
}
