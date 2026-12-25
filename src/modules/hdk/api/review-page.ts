import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import type { StaffContext } from '@/modules/hdc/api';
import { type ReviewView, reviewViewTx } from '../core/approval';
import { articleByNumberTx, versionsTx } from '../core/editor';
import { levelTx, spaceByIdTx } from '../core/spaces';
import { type Block, collectBlockIds, safeParseSolutionDoc, type SolutionDoc } from '../doc-schema';
import { HdkError } from '../error';
import { ARTICLE_NUMBER_MAX, type KbAudience, type SpaceAudience, type VersionState } from '../pref';
import { changedBlockIds } from '../translation';
import { KB_LEVELS } from '../pref';

// Модуль hdk, слой api: данные страницы рецензии /agent/kb/review/{номер} (веха K2, задача 7; ТЗ 18.9 строки 4562-4580,
// UX-W-14; решение 0214). Читает сотрудник с уровнем 1 в пространстве статьи (политики базы); что ему можно сделать,
// считается здесь по уровню и назначению, а действия всё равно проверяют api/approval.ts, api/publish.ts и база.
// "Было" это действующая опубликованная версия того же языка, "стало" рабочая версия (как в reviewOf).

export type ReviewPageData = {
  articleId: string;
  number: number;
  locale: Locale;
  originalLocale: Locale;
  audience: KbAudience;
  archived: boolean;
  spaceCode: string;
  spaceMaxAudience: SpaceAudience;
  /** Уровень сотрудника в пространстве статьи (app.kb_level). */
  level: number;
  /** Сотрудник среди авторов версии (app.kb_version_authors): создал, правил текст последним, отправил. */
  isAuthor: boolean;
  version: { versionId: string; number: number; state: VersionState; title: string; doc: SolutionDoc; revision: string; scheduledAt: string | null };
  base: { versionNumber: number; title: string; doc: SolutionDoc } | null;
  /** Блоки верхнего уровня, которых не было или которые изменились с опубликованной версии. */
  changedBlockIds: string[];
  /** Блоки опубликованной версии, которых в рабочей больше нет. */
  removedBlocks: Block[];
  review: ReviewView;
  /** Замечание к блоку верхнего уровня рабочей версии (замечание к вложенному абзацу шага тоже его); null: абзац удалён. */
  commentBlocks: Record<string, string | null>;
  /** Мой ждущий шаг: показываются "Вернуть автору" и "Утвердить". */
  myReview: { reviewId: string; step: number; last: boolean; needsCustomerData: boolean } | null;
  canComment: boolean;
  canSubmit: boolean;
  canWithdraw: boolean;
  canPublish: boolean;
  canReject: boolean;
  /** Отменить дату публикации (KB-24) и закрыть проверку после срочной правки (KB-44; план HDK3, Ж1). */
  canUnschedule: boolean;
  followUpId: string | null;
};

const input = z.strictObject({ number: z.coerce.number().int().positive().max(ARTICLE_NUMBER_MAX), locale: z.enum(LOCALES).optional() });

const WORKING: readonly VersionState[] = ['draft', 'in_review', 'approved'];

export async function reviewPage(ctx: StaffContext, raw: unknown): Promise<ReviewPageData | null> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const parsed = input.safeParse(raw);
  if (!parsed.success) throw new HdkError('invalid_input');
  const userId = ctx.actor.userId;
  return withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, parsed.data.number);
    if (!article) return null;
    const locale = parsed.data.locale ?? article.originalLocale;
    const versions = await versionsTx(tx, article.articleId, locale);
    const current = versions.find((v) => WORKING.includes(v.state)) ?? versions.find((v) => v.state === 'scheduled') ?? versions[0];
    if (!current) return null;
    const review = await reviewViewTx(tx, article, locale);
    const space = await spaceByIdTx(tx, article.spaceId);
    if (!review || !space) return null;
    const level = await levelTx(tx, article.spaceId);
    const authors = await tx.execute<{ authors: string[] }>(sql`select app.kb_version_authors(${current.versionId}::uuid)::text[] as authors`);
    const isAuthor = (authors.rows[0]?.authors ?? []).includes(userId);
    const doc = parseDoc(current.doc);
    const published = versions.find((v) => v.state === 'published' && v.versionId !== current.versionId) ?? null;
    const baseDoc = published ? parseDoc(published.doc) : null;
    const after = new Set(doc.blocks.map((block) => block.attrs.id));
    const owners = doc.blocks.map((block) => ({ id: block.attrs.id, ids: new Set(collectBlockIds({ blocks: [block] })) }));
    const commentBlocks = Object.fromEntries(review.comments.map((c) => [c.commentId, owners.find((o) => o.ids.has(c.blockId))?.id ?? null]));
    const mine = review.reviews.find((r) => r.reviewerId === userId && r.state === 'requested' && r.kind === 'step' && review.state === 'in_review');
    const last = mine ? mine.step >= review.policy.steps : false;
    const state = current.state;
    return {
      articleId: article.articleId,
      number: article.number,
      locale,
      originalLocale: article.originalLocale,
      audience: article.audience,
      archived: article.status === 'archived',
      spaceCode: space.code,
      spaceMaxAudience: space.maxAudience,
      level,
      isAuthor,
      version: { versionId: current.versionId, number: current.number, state, title: current.title, doc, revision: current.revision, scheduledAt: current.scheduledAt?.toISOString() ?? null },
      base: published && baseDoc ? { versionNumber: published.number, title: published.title, doc: baseDoc } : null,
      changedBlockIds: baseDoc ? changedBlockIds(baseDoc, doc) : doc.blocks.map((block) => block.attrs.id),
      removedBlocks: baseDoc ? baseDoc.blocks.filter((block) => !after.has(block.attrs.id)) : [],
      review,
      commentBlocks,
      myReview: mine ? { reviewId: mine.reviewId, step: mine.step, last, needsCustomerData: last && space.maxAudience === 'public' } : null,
      canUnschedule: state === 'scheduled' && level >= KB_LEVELS.publisher,
      followUpId: review.reviews.find((r) => r.reviewerId === userId && r.state === 'requested' && r.kind === 'follow_up')?.reviewId ?? null,
      canComment: state === 'in_review' && level >= KB_LEVELS.reviewer,
      canSubmit: state === 'draft' && level >= KB_LEVELS.author && article.status === 'active' && locale === article.originalLocale,
      canWithdraw: state === 'approved' && (isAuthor || level >= KB_LEVELS.publisher),
      canPublish: state === 'approved' && level >= KB_LEVELS.publisher,
      canReject: (state === 'draft' && level >= KB_LEVELS.author) || (['in_review', 'approved', 'scheduled'].includes(state) && level >= KB_LEVELS.manager),
    };
  });
}

/** Документ в базе прошёл схему при записи; если схема с тех пор сузилась, страница показывает пустой документ. */
function parseDoc(value: unknown): SolutionDoc {
  const doc = safeParseSolutionDoc(value);
  return doc.success ? doc.data : { version: 1, blocks: [] };
}
