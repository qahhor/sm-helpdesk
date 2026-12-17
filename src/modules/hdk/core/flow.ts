import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { writeAudit } from '@/modules/hdc/api';
import type { VersionState } from '../pref';
import { kbArticleTranslations, kbArticleVersions, kbReviews } from '../schema';
import type { ArticleRow } from './editor';
import { notifyFlowTx } from './flow-notify';
import { refreshVerifiedTx } from './freshness';

// Модуль hdk, слой core: переходы состояния версии и проверка публикации по правилу пространства (веха K2, задача 1;
// ТЗ 18.7, 18.10 assertFourEyes; решения 1-3, 6 плана K2). Работает внутри withActor; окончательно переход разрешает
// триггер базы app.hdk_article_versions_guard(), здесь запрос и понятный ответ слою api. Таблица переходов: ../flow.ts.

/**
 * Переход версии из одного состояния в другое. Ложь: версия уже не в состоянии from (обогнали другой вкладкой).
 * Отклонённая версия больше не черновик языка: строка языка её не держит.
 */
export async function transitionTx(tx: Tx, input: { versionId: string; from: VersionState; to: VersionState; scheduledAt?: Date | null }): Promise<boolean> {
  // Назначивший дату это актор транзакции (сотрудник); уход из scheduled снимает дату и счётчик неудач (HDK2, К19).
  const scheduled =
    input.to === 'scheduled'
      ? { scheduledAt: input.scheduledAt ?? null, scheduledBy: sql<string | null>`app.user_uuid()`, publishFailures: 0 }
      : input.from === 'scheduled'
        ? { scheduledAt: null, publishFailures: 0 }
        : {};
  // audit-exempt: журнал пишет каждый вызывающий (approval.ts, publish-modes.ts) своим действием kb.* той же транзакцией
  const rows = await tx
    .update(kbArticleVersions)
    .set({ state: input.to, ...scheduled })
    .where(and(eq(kbArticleVersions.versionId, input.versionId), eq(kbArticleVersions.state, input.from)))
    .returning({ versionId: kbArticleVersions.versionId });
  if (rows.length !== 1) return false;
  if (input.to === 'rejected') await tx.update(kbArticleTranslations).set({ draftVersionId: null }).where(eq(kbArticleTranslations.draftVersionId, input.versionId));
  return true;
}

/** Функции базы миграций 0160, 0161 одним запросом: прямая публикация, пройдено ли правило, авторы и правило. */
async function versionFactsTx(tx: Tx, article: ArticleRow, version: { versionId: string; locale: Locale; isUrgent: boolean }) {
  const rows = await tx.execute<{ direct: boolean; cleared: boolean; authors: string[]; self_publish: boolean | null }>(sql`
    select app.kb_direct_publish(${article.articleId}::uuid, ${version.locale}, ${version.isUrgent}) as direct,
           app.kb_version_cleared(${version.versionId}::uuid) as cleared,
           app.kb_version_authors(${version.versionId}::uuid)::text[] as authors,
           (app.kb_article_policy(${article.articleId}::uuid) ->> 'self_publish')::boolean as self_publish`);
  const row = rows.rows[0]!;
  return { direct: row.direct, cleared: row.cleared, authors: row.authors ?? [], selfPublish: row.self_publish === true };
}

export type PublishCheck =
  | { ok: true; mode: 'direct' | 'approved' | 'republish' | 'scheduled' }
  // state: версию в этом состоянии не публикуют; review: не пройдено правило пространства; four_eyes: автор версии;
  // public: версия не согласована для публичной аудитории (решение 13 плана K2) или пространство её не допускает.
  | { ok: false; reason: 'state' | 'review' | 'four_eyes' | 'public' };

/**
 * Можно ли публиковать версию сейчас (ТЗ 18.10, assertState и assertFourEyes): черновик только прямой публикацией
 * (перевод, срочная правка поверх опубликованной, правило в один шаг с самопубликацией); утверждённую, если пройдены
 * все шаги правила и при self_publish false публикует не автор; запланированную только система, когда время
 * наступило (now); архивная опубликованная публикуется заново там, где черновик публикуется сразу (в Справке
 * возврат из архива идёт через проверку). makePublic: публикующий открывает статью всем, версия должна быть
 * согласована не автором (app.kb_public_cleared). Ту же проверку повторяют триггеры версии и копии. Вызывает
 * публикация (поток В) вместо проверки состояния.
 */
export async function assertPublishAllowedTx(
  tx: Tx,
  article: ArticleRow,
  input: { locale: Locale; versionId: string; userId?: string | null; makePublic?: boolean; now?: Date },
): Promise<PublishCheck> {
  const [version] = await tx
    .select({ versionId: kbArticleVersions.versionId, state: kbArticleVersions.state, isUrgent: kbArticleVersions.isUrgent, scheduledAt: kbArticleVersions.scheduledAt })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.versionId, input.versionId), eq(kbArticleVersions.articleId, article.articleId), eq(kbArticleVersions.locale, input.locale)))
    .limit(1);
  if (!version) return { ok: false, reason: 'state' };
  const facts = await versionFactsTx(tx, article, { ...version, locale: input.locale });
  const check = await stateCheckTx(tx, article, version, facts, input);
  if (!check.ok || !input.makePublic) return check;
  // Публичной статью делает только согласованная по правилу пространства версия оригинала (ТЗ 18.8, строка 4426).
  if (check.mode !== 'approved' || input.locale !== article.originalLocale || !(await publicClearedTx(tx, article, version.versionId))) return { ok: false, reason: 'public' };
  return check;
}

async function stateCheckTx(
  tx: Tx,
  article: ArticleRow,
  version: { state: VersionState; scheduledAt: Date | null },
  facts: Awaited<ReturnType<typeof versionFactsTx>>,
  input: { userId?: string | null; now?: Date },
): Promise<PublishCheck> {
  if (article.status === 'archived' && version.state === 'published') return facts.direct ? { ok: true, mode: 'republish' } : { ok: false, reason: 'review' };
  if (version.state === 'draft') return facts.direct ? { ok: true, mode: 'direct' } : { ok: false, reason: 'review' };
  const actor = input.userId ?? (await actorUserIdTx(tx));
  // Запланированную публикует только система (пользователя у неё нет), когда время наступило (KB-24).
  if (version.state === 'scheduled') {
    if (actor || !version.scheduledAt || version.scheduledAt.getTime() > (input.now ?? new Date()).getTime()) return { ok: false, reason: 'state' };
    // Правило пространства могли ужесточить после назначения даты (находка B6, решение 0216): версия, которая больше
    // не проходит его шаги, не публикуется и возвращается в утверждённые.
    return facts.cleared ? { ok: true, mode: 'scheduled' } : { ok: false, reason: 'review' };
  }
  if (version.state !== 'approved') return { ok: false, reason: 'state' };
  if (!facts.cleared) return { ok: false, reason: 'review' };
  if (!facts.selfPublish && actor && facts.authors.includes(actor)) return { ok: false, reason: 'four_eyes' };
  return { ok: true, mode: 'approved' };
}

/** Версия согласована для публичной аудитории, и пространство статьи её допускает (миграция 0164). */
async function publicClearedTx(tx: Tx, article: ArticleRow, versionId: string): Promise<boolean> {
  const rows = await tx.execute<{ ok: boolean }>(sql`
    select app.kb_public_cleared(${versionId}::uuid)
           and exists (select 1 from hdk_articles a where a.article_id = ${article.articleId}::uuid and a.space_max_audience = 'public') as ok`);
  return rows.rows[0]?.ok === true;
}

async function actorUserIdTx(tx: Tx): Promise<string | null> {
  const rows = await tx.execute<{ id: string | null }>(sql`select app.user_uuid()::text as id`);
  return rows.rows[0]?.id ?? null;
}

/**
 * После публикации (решения 6 и 10 плана K2). Оригинал, опубликованный сразу по правилу в один шаг с
 * самопубликацией, это утверждение самого публикующего: строка hdk_reviews вида self и журнал kb.review_approved с
 * признаком self. Срочная правка (KB-44) получает последующую проверку второму сотруднику (строка follow_up), журнал
 * kb.urgent_published и уведомление ему. У перевода своей строки нет. Система без пользователя строк не пишет.
 * Публикация оригинала ставит срок актуальности (KB-21, решение 16).
 * userId не задан: актор транзакции.
 */
export async function afterPublishTx(
  tx: Tx,
  article: ArticleRow,
  input: { locale: Locale; versionId: string; mode: PublishMode; userId?: string | null; followUpReviewerId?: string | null },
): Promise<void> {
  // Публикация оригинала любым путём продлевает срок актуальности и снимает пометку "требует проверки" (задача 5).
  if (input.locale === article.originalLocale) await refreshVerifiedTx(tx, article.articleId);
  const userId = input.userId === undefined ? await actorUserIdTx(tx) : input.userId;
  if (input.mode !== 'direct' || !userId) return;
  const [version] = await tx
    .select({ isUrgent: kbArticleVersions.isUrgent, number: kbArticleVersions.number, title: kbArticleVersions.title })
    .from(kbArticleVersions)
    .where(eq(kbArticleVersions.versionId, input.versionId))
    .limit(1);
  if (!version) return;
  if (version.isUrgent) {
    if (!input.followUpReviewerId) return;
    await tx.insert(kbReviews).values({ articleId: article.articleId, versionId: input.versionId, locale: input.locale, reviewerId: input.followUpReviewerId, round: 1, step: 1, kind: 'follow_up' });
    await writeAudit(tx, {
      action: 'kb.urgent_published',
      objectType: 'solution',
      objectId: article.articleId,
      diff: { number: article.number, locale: input.locale, version: version.number, followUpReviewerId: input.followUpReviewerId },
    });
    await notifyFlowTx(tx, { kind: 'kb_follow_up_requested', to: [input.followUpReviewerId], actorId: userId, article, title: version.title });
    return;
  }
  if (input.locale !== article.originalLocale) return;
  await tx.insert(kbReviews).values({ articleId: article.articleId, versionId: input.versionId, locale: input.locale, reviewerId: userId, round: 1, step: 1, kind: 'self' });
  await writeAudit(tx, {
    action: 'kb.review_approved',
    objectType: 'solution',
    objectId: article.articleId,
    diff: { number: article.number, locale: input.locale, version: version.number, step: 1, final: true, self: true },
  });
}

export type PublishMode = Extract<PublishCheck, { ok: true }>['mode'];
