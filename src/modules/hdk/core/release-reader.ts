import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import type { Actor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import { visibleIdeaNumbersTx } from '@/modules/hdi/api/board';
import { visibleProblemNumbersTx } from '@/modules/hdp/api/client';
import { moduleIdsByCodesTx } from '@/modules/hdr/api';
import { readerModuleIdsTx } from '@/modules/hdt/api/reader-modules';
import { PRODUCT_VERSION_PATTERN, READER_TYPES, STAFF_READER_TYPES } from '../pref';
import { helpArticlePath, publicArticlePath, staffKbArticlePath } from '../urls';
import type { ReleaseKind } from '../release-filter';
import { readerLocales } from './reader';

export const listReleaseInput = z.strictObject({ locale: z.enum(LOCALES) });
export const releaseInput = listReleaseInput.extend({ version: z.string().regex(PRODUCT_VERSION_PATTERN) });
export const clientReleaseInput = releaseInput.extend({ module: z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/).optional() });
export type ReleaseSummary = { version: string; releasedAt: string; title: string; intro: string; locale: Locale; read: boolean; /** Виды пунктов и модули выпуска и его пунктов: отбор читателя (план HDK3, Г1). */ kinds: ReleaseKind[]; moduleIds: string[] };
export type ReleaseItem = { kind: 'new' | 'improved' | 'fixed'; text: string; locale: Locale; links: { href: string; kind: 'article' | 'idea' | 'problem'; label: string }[] };
export type ReleaseView = ReleaseSummary & { items: ReleaseItem[] };
// Сотрудник (план HDK3, Б3) читает опубликованные релизы любой аудитории, внутренние тоже: их отдаёт политика выборки
// hdk_releases (0243). Прочтения и подписки у него нет, ссылки на идеи и проблемы ведут в кабинет, поэтому ему не ставятся.
type Reader = Extract<Actor, { type: 'client' | 'public' | 'staff' }>;
const ARTICLE_PATH = { public: publicArticlePath, client: helpArticlePath, staff: staffKbArticlePath } as const;

export async function releaseListTx(tx: Tx, actor: Reader, locale: Locale, version?: string) {
  const seen = actor.type === 'client'
    ? sql`exists (select 1 from hdk_release_reads rd where rd.release_id = r.release_id and rd.user_id = ${actor.userId}::uuid)`
    : sql`false`;
  return (await tx.execute<ReleaseSummary>(sql`
    select r.version, r.released_at::text as "releasedAt", t.title, t.intro, t.locale, ${seen} as read,
           array(select distinct i.kind from hdk_release_items i where i.release_id = r.release_id) as kinds,
           array(select m from unnest(r.module_ids) as m union select i.module_id from hdk_release_items i where i.release_id = r.release_id and i.module_id is not null)::text[] as "moduleIds"
      from hdk_releases r join lateral (
        select locale, title, intro from hdk_release_translations t where t.release_id = r.release_id and btrim(t.title) <> ''
         order by array_position(${sql.param(readerLocales(locale))}::text[], t.locale) limit 1
      ) t on true
     where r.status = 'published' ${version === undefined ? sql`` : sql`and r.version = ${version}`}
     order by r.released_at desc, r.release_id desc
  `)).rows;
}

type ReleaseItemRow = Omit<ReleaseItem, 'links'> & { articleNumber: number | null; articleTitle: string | null; slug: string | null; ideaId: string | null; problemId: string | null };

export async function releaseDetailTx(tx: Tx, actor: Reader, input: z.infer<typeof clientReleaseInput>): Promise<ReleaseView | null> {
  const { locale, version } = input;
  const [release] = await releaseListTx(tx, actor, locale, version);
  if (!release) return null;
  const modules = actor.type === 'client' ? await readerModuleIdsTx(tx, actor) : [];
  if (actor.type === 'client' && input.module) modules.push(...(await moduleIdsByCodesTx(tx, [input.module])).values());
  const languages = sql.param(readerLocales(locale));
  const items = (await tx.execute<ReleaseItemRow>(sql`
    select i.kind, t.text, t.locale, a.article_number::float8 as "articleNumber", a.title as "articleTitle", a.slug,
           i.idea_id as "ideaId", i.known_problem_id as "problemId"
      from hdk_releases r join hdk_release_items i using (release_id)
      join lateral (
        select text, locale from hdk_release_item_translations t where t.item_id = i.item_id
         order by array_position(${languages}::text[], t.locale) limit 1
      ) t on true
      left join lateral (
        select article_number, title, slug from hdk_published p where p.article_id = i.article_id and p.type = any(${sql.param(actor.type === 'staff' ? STAFF_READER_TYPES : READER_TYPES)}::text[])
         order by array_position(${languages}::text[], p.locale) limit 1
      ) a on true
     where r.version = ${version} and r.status = 'published'
     order by coalesce(i.module_id = any(${sql.param(modules)}::uuid[]), false) desc, i.position
  `)).rows;
  const ideas = actor.type === 'client' ? await visibleIdeaNumbersTx(tx, items.flatMap((i) => i.ideaId ? [i.ideaId] : [])) : new Map<string, number>();
  const problems = actor.type === 'client' ? await visibleProblemNumbersTx(tx, items.flatMap((i) => i.problemId ? [i.problemId] : [])) : new Map<string, number>();
  const articlePath = ARTICLE_PATH[actor.type];
  return { ...release, items: items.map((i) => {
    const links: ReleaseItem['links'] = [];
    if (i.articleNumber && i.slug && i.articleTitle) links.push({ kind: 'article', href: articlePath(locale, i.articleNumber, i.slug), label: i.articleTitle });
    const idea = i.ideaId && ideas.get(i.ideaId);
    if (idea) links.push({ kind: 'idea', href: `/${locale}/ideas/${idea}`, label: String(idea) });
    const problem = i.problemId && problems.get(i.problemId);
    if (problem) links.push({ kind: 'problem', href: `/${locale}/problems#problem-${problem}`, label: String(problem) });
    return { kind: i.kind, text: i.text, locale: i.locale, links };
  }) };
}
