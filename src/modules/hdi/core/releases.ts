import 'server-only';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { ideas } from '../schema';

// Модуль hdi, слой core: идеи для заметок о выпуске (план W-релизы, HDI1, часть А). Запросы раньше жили в слое api
// (board.ts, release-sources.ts); hdk берёт их оттуда реэкспортом, слой api остаётся тонким.

/** Идентификаторы идей релиза по номерам: в работе или уже выпущенные этой версией. */
export async function releaseIdeaIdsTx(tx: Tx, numbers: number[], version: string): Promise<Map<number, string>> {
  if (!numbers.length) return new Map<number, string>();
  const rows = await tx
    .select({ id: ideas.ideaId, number: ideas.number })
    .from(ideas)
    .where(and(inArray(ideas.number, numbers), or(eq(ideas.status, 'in_development'), and(eq(ideas.status, 'released'), eq(ideas.releasedIn, version)))));
  return new Map(rows.map((row) => [row.number, row.id]));
}

/** Ссылки релиза на идеи: номера только из строк, которые оставляет политика доски для читателя. */
export async function visibleIdeaNumbersTx(tx: Tx, ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map<string, number>();
  const rows = await tx.select({ id: ideas.ideaId, number: ideas.number }).from(ideas).where(inArray(ideas.ideaId, ids));
  return new Map(rows.map((r) => [r.id, r.number]));
}

/** Опубликованные идеи в работе с заголовком на языке читателя (иначе оригинал): источник для черновика заметок. */
export async function releaseIdeaSourcesTx(tx: Tx, locale: Locale, numbers?: number[]) {
  if (numbers && !numbers.length) return [];
  const { rows } = await tx.execute<{ number: number; title: string; moduleId: string | null }>(sql`
    select i.number::int as number, t.title, i.module_id as "moduleId" from hdi_ideas i
    cross join lateral (select t.title from hdi_idea_translations t where t.idea_id=i.idea_id
      and t.status not in ('outdated','rejected') order by (t.locale=${locale}) desc, (t.locale=i.original_locale) desc, t.locale limit 1) t
    where i.published_on is not null and i.status = 'in_development'
      ${numbers ? sql`and i.number in (${sql.join(numbers.map((n) => sql`${n}`), sql`,`)})` : sql``}
    order by i.number desc limit 100`);
  return rows;
}
