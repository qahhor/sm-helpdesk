import 'server-only';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { releaseIdeaIdsTx, visibleIdeaNumbersTx } from '@/modules/hdi/api/board';
import { problemNumbersTx, releaseProblemIdsTx } from '@/modules/hdp/api/agent-drafts';
import { activeModuleIdsTx } from '@/modules/hdr/api';
import { HdkError } from '../error';
import { emptyReleaseTranslations, releaseDraftInput, type ReleaseDraft, type ReleaseDraftInput } from '../release-draft';
import { releaseItems, releaseItemTranslations, releases, releaseTranslations } from '../release-schema';
import { kbArticles } from '../schema';

export function canEditReleases(ctx: StaffContext): boolean {
  return ctx.actor.type === 'staff' && (ctx.actor.staffRole === 'product' || ctx.actor.staffRole === 'admin');
}

/** Ссылка существует, но политика пространства скрывает от сотрудника саму статью. */
export async function hasHiddenReleaseArticlesTx(tx: Tx, releaseId: string): Promise<boolean> {
  const rows = await tx.execute(sql`select 1 from hdk_release_items i where i.release_id=${releaseId}::uuid
    and i.article_id is not null and not exists (select from hdk_articles a where a.article_id=i.article_id) limit 1`);
  return rows.rows.length > 0;
}

export async function listEditorReleases(ctx: StaffContext) {
  if (!canEditReleases(ctx)) throw new HdkError('forbidden');
  return withActor(ctx.actor, (tx) => tx.select({
    releaseId: releases.releaseId, version: releases.version, releasedAt: releases.releasedAt, status: releases.status,
  }).from(releases).orderBy(desc(releases.releasedAt), desc(releases.releaseId)));
}

export async function getReleaseDraft(ctx: StaffContext, input: unknown): Promise<ReleaseDraft> {
  if (!canEditReleases(ctx)) throw new HdkError('forbidden');
  const parsed = z.strictObject({ releaseId: z.uuid() }).safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return withActor(ctx.actor, async (tx) => {
    type StoredItem = Omit<ReleaseDraft['items'][number], 'ideaNumber' | 'problemNumber'> & { ideaId: string | null; problemId: string | null };
    const { rows } = await tx.execute<Omit<ReleaseDraft, 'items' | 'readOnlyLinks'> & { items: StoredItem[] }>(sql`
      select r.release_id as "releaseId", r.version, r.released_at::text as "releasedAt", r.status, r.audience, r.revision, r.module_ids as "moduleIds",
        coalesce((select jsonb_object_agg(t.locale, jsonb_build_object('title', t.title, 'intro', t.intro))
          from hdk_release_translations t where t.release_id=r.release_id),'{}') as translations,
        coalesce((select jsonb_agg(jsonb_build_object('kind', i.kind, 'moduleId', i.module_id, 'articleNumber', a.number,
          'ideaId', i.idea_id, 'problemId', i.known_problem_id, 'texts',
          coalesce((select jsonb_object_agg(t.locale,t.text) from hdk_release_item_translations t where t.item_id=i.item_id),'{}')) order by i.position)
          from hdk_release_items i left join hdk_articles a on a.article_id=i.article_id
          where i.release_id=r.release_id),'[]') as items
      from hdk_releases r where r.release_id=${parsed.data.releaseId}::uuid`);
    const row = rows[0];
    if (!row) throw new HdkError('not_found');
    const ideaNumbers = await visibleIdeaNumbersTx(tx, row.items.flatMap((i) => i.ideaId ? [i.ideaId] : []));
    const problemNumbers = await problemNumbersTx(tx, row.items.flatMap((i) => i.problemId ? [i.problemId] : []));
    return { ...row, readOnlyLinks: await hasHiddenReleaseArticlesTx(tx, row.releaseId), translations: { ...emptyReleaseTranslations(), ...row.translations },
      items: row.items.map(({ ideaId, problemId, ...i }) => ({
        ...i, ideaNumber: ideaId ? ideaNumbers.get(ideaId) ?? null : null, problemNumber: problemId ? problemNumbers.get(problemId) ?? null : null,
        texts: { ...{ ru: '', uz: '', en: '' }, ...i.texts },
      })) };
  });
}

async function resolveTargets(tx: Tx, items: ReleaseDraftInput['items'], version: string) {
  const numbers = (key: 'articleNumber' | 'ideaNumber' | 'problemNumber') => items.flatMap((i) => i[key] ? [i[key]] : []) as number[];
  const articles = await tx.select({ id: kbArticles.articleId, number: kbArticles.number }).from(kbArticles).where(inArray(kbArticles.number, numbers('articleNumber')));
  const ids = {
    article: new Map(articles.map((a) => [a.number, a.id])),
    idea: await releaseIdeaIdsTx(tx, numbers('ideaNumber'), version),
    problem: await releaseProblemIdsTx(tx, numbers('problemNumber')),
  };
  return (kind: 'article' | 'idea' | 'problem', number: number | null) => {
    if (number === null) return null;
    const id = ids[kind].get(number);
    if (!id) throw new HdkError(kind === 'idea' ? 'idea_not_in_development' : 'invalid_input');
    return id;
  };
}

export async function saveReleaseDraft(ctx: StaffContext, input: unknown): Promise<{ releaseId: string; revision: number }> {
  if (!canEditReleases(ctx)) throw new HdkError('forbidden');
  const parsed = releaseDraftInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const d = parsed.data;
  if (d.audience === 'internal' && d.items.some((i) => i.ideaNumber !== null)) throw new HdkError('release_audience_conflict');
  const moduleIds = [...new Set([...d.moduleIds, ...d.items.flatMap((i) => i.moduleId ? [i.moduleId] : [])])];
  try {
    return await withActor(ctx.actor, async (tx) => {
      if (moduleIds.length) {
        if ((await activeModuleIdsTx(tx, moduleIds)).length !== moduleIds.length) throw new HdkError('invalid_input');
      }
      const fields = { version: d.version, audience: d.audience, releasedAt: d.releasedAt, moduleIds };
      const returning = { releaseId: releases.releaseId, revision: releases.revision };
      const [row] = d.releaseId
        ? await tx.update(releases).set({ ...fields, revision: sql`${releases.revision} + 1` })
          .where(and(eq(releases.releaseId, d.releaseId), eq(releases.revision, d.revision!), eq(releases.status, 'draft'))).returning(returning)
        : await tx.insert(releases).values(fields).returning(returning);
      if (!row) throw new HdkError('conflict');
      const { releaseId } = row;
      if (d.releaseId) {
        if (await hasHiddenReleaseArticlesTx(tx, releaseId)) throw new HdkError('release_hidden_link');
        await tx.delete(releaseItems).where(eq(releaseItems.releaseId, releaseId));
        await tx.delete(releaseTranslations).where(eq(releaseTranslations.releaseId, releaseId));
      }
      const translations = LOCALES.filter((locale) => d.translations[locale].title || d.translations[locale].intro)
        .map((locale) => ({ releaseId, locale, ...d.translations[locale] }));
      if (translations.length) await tx.insert(releaseTranslations).values(translations);
      if (d.items.length) {
        const target = await resolveTargets(tx, d.items, d.version);
        const added = await tx.insert(releaseItems).values(d.items.map((i, position) => ({
          releaseId, position, kind: i.kind, moduleId: i.moduleId,
          articleId: target('article', i.articleNumber), ideaId: target('idea', i.ideaNumber), knownProblemId: target('problem', i.problemNumber),
        }))).returning({ itemId: releaseItems.itemId, position: releaseItems.position });
        const texts = added.flatMap(({ itemId, position }) => LOCALES.filter((locale) => d.items[position].texts[locale])
          .map((locale) => ({ itemId, locale, text: d.items[position].texts[locale] })));
        if (texts.length) await tx.insert(releaseItemTranslations).values(texts);
      }
      await writeAudit(tx, { action: 'kb.release_draft_saved', objectType: 'kb_release', objectId: releaseId, diff: { revision: row.revision } });
      return row;
    });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === '23505') throw new HdkError('conflict');
    throw error;
  }
}
