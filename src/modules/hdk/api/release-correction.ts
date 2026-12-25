import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { HdkError } from '../error';
import { RELEASE_FIX_REASON_MAX, RELEASE_FIX_REASON_MIN } from '../release-correction';
import { RELEASE_SUBJECT_MARK } from '../release-draft';
import { canEditReleases } from './release-editor';

// Исправление текста опубликованного релиза (план HDK3, Г2; согласие владельца: ответ на вопрос 9 плана, решение 0670).
// Правят product и admin, только уже написанный текст: заголовок, вступление и пункты. Причина обязательна. Каждое поле
// пишется в журнал "было" и "стало" в той же транзакции. Письма, "Что нового" и пометки "требует проверки" не
// повторяются: релиз остаётся той же строкой с той же ревизией. Границы повторяет база (миграция 0621).

const place = { locale: z.enum(LOCALES), from: z.string().min(1).max(4000) };
const input = z.strictObject({
  releaseId: z.uuid(),
  reason: z.string().trim().min(RELEASE_FIX_REASON_MIN).max(RELEASE_FIX_REASON_MAX),
  changes: z.array(z.discriminatedUnion('field', [
    z.strictObject({ ...place, field: z.literal('title'), to: z.string().trim().min(1).max(200) }),
    z.strictObject({ ...place, field: z.literal('intro'), to: z.string().trim().max(4000) }),
    z.strictObject({ ...place, field: z.literal('item'), index: z.int().min(0).max(99), to: z.string().trim().min(1).max(4000).refine((text) => !text.includes(RELEASE_SUBJECT_MARK)) }),
  ])).min(1).max(306),
}).refine(({ changes }) => new Set(changes.map((c) => `${c.locale}.${c.field}.${c.field === 'item' ? c.index : ''}`)).size === changes.length && changes.every((c) => c.from !== c.to));

/** Строка журнала не длиннее AUDIT_DIFF_MAX_CHARS: длинный текст уходит целиком, но частями. */
const AUDIT_PART = 700;

export async function correctReleaseText(ctx: StaffContext, raw: unknown): Promise<{ changed: number }> {
  if (!canEditReleases(ctx)) throw new HdkError('forbidden');
  const parsed = input.safeParse(raw);
  if (!parsed.success) throw new HdkError('invalid_input');
  const { releaseId, reason, changes } = parsed.data;
  return withActor(ctx.actor, async (tx) => {
    const { rows: [release] } = await tx.execute<{ version: string; status: string }>(sql`select version, status from hdk_releases where release_id = ${releaseId}::uuid`);
    if (!release) throw new HdkError('not_found');
    // Черновик правят обычной формой.
    if (release.status !== 'published') throw new HdkError('conflict');
    const { rows: items } = await tx.execute<{ item_id: string }>(sql`select item_id from hdk_release_items where release_id = ${releaseId}::uuid order by position`);
    // Прежний текст в условии: чужая правка между открытием и сохранением даёт отказ, а не затирается.
    const heads = changes.flatMap((c) => (c.field === 'item' ? [] : [{ locale: c.locale, field: c.field, from: c.from, to: c.to }]));
    const texts = changes.flatMap((c) => (c.field === 'item' ? [{ item: items[c.index]?.item_id ?? null, locale: c.locale, from: c.from, to: c.to }] : []));
    let updated = 0;
    if (heads.length > 0) {
      const { rows } = await tx.execute(sql`
        with c as (
          select locale, max("to") filter (where field = 'title') as title, max("from") filter (where field = 'title') as old_title,
            max("to") filter (where field = 'intro') as intro, max("from") filter (where field = 'intro') as old_intro
          from jsonb_to_recordset(${JSON.stringify(heads)}::jsonb) as x(locale text, field text, "from" text, "to" text) group by locale)
        update hdk_release_translations t set title = coalesce(c.title, t.title), intro = coalesce(c.intro, t.intro) from c
        where t.release_id = ${releaseId}::uuid and t.locale = c.locale
          and (c.old_title is null or t.title = c.old_title) and (c.old_intro is null or t.intro = c.old_intro)
        returning t.locale`);
      updated += rows.length;
    }
    if (texts.length > 0) {
      const { rows } = await tx.execute(sql`
        update hdk_release_item_translations t set text = c."to"
        from jsonb_to_recordset(${JSON.stringify(texts)}::jsonb) as c(item uuid, locale text, "from" text, "to" text)
        where t.item_id = c.item and t.locale = c.locale and t.text = c."from" returning t.item_id`);
      updated += rows.length;
    }
    if (updated !== new Set(heads.map((c) => c.locale)).size + texts.length) throw new HdkError('conflict');
    for (const change of changes) {
      const parts = Math.max(1, Math.ceil(Math.max(change.from.length, change.to.length) / AUDIT_PART));
      for (let part = 0; part < parts; part += 1) {
        const cut = (text: string) => text.slice(part * AUDIT_PART, (part + 1) * AUDIT_PART);
        await writeAudit(tx, {
          action: 'kb.release_text_corrected',
          objectType: 'kb_release',
          objectId: releaseId,
          diff: {
            version: release.version, reason, locale: change.locale, field: change.field, ...(change.field === 'item' ? { item: change.index + 1 } : {}),
            from: cut(change.from), to: cut(change.to), ...(parts > 1 ? { part: part + 1, parts } : {}),
          },
        });
      }
    }
    return { changed: changes.length };
  });
}
