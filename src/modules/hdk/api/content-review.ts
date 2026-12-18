import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import type { Locale } from '@/i18n/locales';
import { languageSummary } from '../content-review';
import { RELEASE_SUBJECT_MARK } from '../release-draft';
import { HdkError, parseOrThrow } from '../error';
import { canEditReleases } from './release-editor';

export { documentReview, ATTENTION_REASONS } from './attention';
export { ARTICLE_TYPES } from '../pref';
export { isHdkError } from '../error';

const pagination = z.strictObject({ page: z.coerce.number().int().min(1).max(1000000).default(1) });
const limit = 12;

export async function contentAccess(ctx: StaffContext) {
  if (ctx?.actor?.type !== 'staff') throw new HdkError('forbidden');
  const result = await withActor(ctx.actor, (tx) => tx.execute<{ documents: boolean; api: boolean }>(sql`
    select cardinality(app.kb_spaces(2)) > 0 documents, cardinality(app.kb_spaces(5)) > 0 api`));
  return { ...result.rows[0]!, releases: canEditReleases(ctx) };
}

export async function searchReview(ctx: StaffContext, input: unknown) {
  if (!(await contentAccess(ctx)).documents) return null;
  const { from, to } = parseOrThrow(z.strictObject({ from: z.date(), to: z.date() }), input);
  const { rows } = await withActor(ctx.actor, (tx) => tx.execute<{
    zone: string; locale: Locale; total: number; empty: number; observed: number; ignored: number;
  }>(sql`
    select zone, locale, count(*)::int total, count(*) filter (where results_count = 0)::int empty,
      count(*) filter (where results_count > 0 and created_on <= now()-interval '24 hours')::int observed,
      count(*) filter (where results_count > 0 and created_on <= now()-interval '24 hours' and clicked_on is null)::int ignored
    from hdk_search_log where created_on >= ${from.toISOString()}::timestamptz and created_on < ${to.toISOString()}::timestamptz
    group by zone, locale order by empty desc, total desc, zone, locale`));
  return rows;
}

type Run = {
  id: string; locale: Locale; status: string; created: string; linked: number; published: number;
  detached: number; failed: number; skipped: number; warnings: string[]; code: string;
};

export async function importReview(ctx: StaffContext, input: unknown) {
  if (!(await contentAccess(ctx)).api) throw new HdkError('forbidden');
  const { page } = parseOrThrow(pagination, input);
  const { rows } = await withActor(ctx.actor, (tx) => tx.execute<Run>(sql`
    with runs as (
      select * from hdk_import_runs r where r.source = 'openapi'
        and r.space_id = any((select app.kb_spaces(5))::uuid[])
      order by r.created_on desc, r.run_id limit ${limit + 1} offset ${(page - 1) * limit}
    )
    select r.run_id id, r.locale, r.status, r.created_on created, s.code,
      count(distinct a.article_id) filter (where i.status = 'created')::int linked,
      count(distinct p.article_id) filter (where i.status = 'created')::int published,
      count(*) filter (where i.status = 'created' and a.article_id is null)::int detached,
      count(*) filter (where i.status = 'failed')::int failed, count(*) filter (where i.status = 'skipped')::int skipped,
      array(select distinct w from hdk_import_items j, jsonb_array_elements_text(j.warnings) w where j.run_id = r.run_id order by w) warnings
    from runs r join hdk_spaces s using (space_id)
    left join hdk_import_items i on i.run_id = r.run_id
    left join hdk_articles a on a.article_id = i.article_id and a.space_id = r.space_id
    left join hdk_published p on p.article_id = a.article_id and p.locale = r.locale
    group by r.run_id, r.locale, r.status, r.created_on, s.code order by r.created_on desc, r.run_id`));
  return { page, more: rows.length > limit, items: rows.slice(0, limit) };
}

type Release = {
  classified:number|null; required:number|null; verified:number|null; overdue:number;
  id: string; version: string; date: string; status: string; audience: string; total: number; unlinked: number; pending: number;
  titles: Locale[]; translated: Record<Locale, number>; linked: Partial<Record<Locale, number>>;
};

export async function releaseReview(ctx: StaffContext, input: unknown) {
  if (!canEditReleases(ctx)) throw new HdkError('forbidden');
  const { page, status } = parseOrThrow(pagination.extend({status:z.enum(['all','draft','published']).default('all')}), input);
  const { rows } = await withActor(ctx.actor, (tx) => tx.execute<Release>(sql`
    with runs as (
      select * from hdk_releases where (${status}='all' or status=${status}) order by released_at desc, release_id
      limit ${limit + 1} offset ${(page - 1) * limit}
    )
    select r.release_id id, r.version, r.released_at::text date, r.status, r.audience,
      case when r.status='draft' then (
        select count(*)::int from hdk_release_items i where i.release_id=r.release_id and
          (select decision->>'reason' from hdk_release_scopes sc,jsonb_array_elements(sc.items) decision
           where sc.release_id=r.release_id and sc.revision=r.revision and not sc.published
             and decision->>'id'=i.item_id::text order by sc.created_on desc,sc.scope_id desc limit 1)<>'pending'
      ) else at_launch.classified end classified,at_launch.required,at_launch.verified,
      (select count(*)::int from hdk_release_checks c where c.release_id=r.release_id and c.revision=r.revision
        and c.verdict='pending' and c.due_on<now()) overdue,
      (select count(*)::int from hdk_release_items i where i.release_id = r.release_id) total,
      (select count(*)::int from hdk_release_items i where i.release_id = r.release_id and i.article_id is null) unlinked,
      (select count(*)::int from hdk_articles a where a.status = 'active' and a.module_id = any(r.module_ids)
         and a.needs_review_reason is not null and a.space_id = any((select app.kb_spaces(2))::uuid[])) pending,
      array(select locale from hdk_release_translations t where t.release_id = r.release_id and btrim(t.title) <> '') titles,
      (select jsonb_object_agg(l.locale, (select count(*) from hdk_release_items i
        join hdk_release_item_translations t using (item_id)
        where i.release_id = r.release_id and t.locale = l.locale and btrim(t.text) <> '' and strpos(t.text,${RELEASE_SUBJECT_MARK})=0)) from unnest(array['ru','uz','en']) l(locale)) translated,
      (select jsonb_object_agg(l.locale, (select count(*) from hdk_release_items i
        join hdk_published p on p.article_id = i.article_id and p.locale = l.locale
        where i.release_id = r.release_id and not p.is_outdated and not p.is_machine
        and (p.audience=r.audience or p.audience='public' or r.audience='internal'))) from unnest(array['ru','uz','en']) l(locale)) linked
    from runs r left join lateral (
      select count(*) filter(where item->>'reason'<>'pending')::int classified,
        count(*) filter(where item->>'reason'='required')::int required,
        count(*) filter(where item->>'reason'='required' and item->>'ready'='true')::int verified
      from hdk_release_scopes sc, jsonb_array_elements(sc.items) item
      where sc.release_id=r.release_id and sc.revision=r.revision and sc.published
      group by sc.scope_id,sc.created_on order by sc.created_on desc,sc.scope_id desc limit 1
    ) at_launch on true order by r.released_at desc, r.release_id`));
  return { page, status, more: rows.length > limit, items: rows.slice(0, limit).map((r) => {
    const language = (locale: Locale) => ({
      title: r.titles.includes(locale), ...languageSummary(r.total, r.titles.includes(locale), r.translated[locale]),
    });
    return { ...r, languages: { ru: language('ru'), uz: language('uz'), en: language('en') } };
  }) };
}
