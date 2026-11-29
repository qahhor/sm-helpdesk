import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { writeAudit } from '@/modules/hdc/api';
import type { VersionState } from '../pref';
import { kbArticleTranslations, kbArticleVersions, kbReviews } from '../schema';
import type { ArticleRow } from './editor';

// Модуль hdk, слой core: переходы состояния версии и проверка публикации по правилу пространства (веха K2, задача 1;
// ТЗ 18.7, 18.10 assertFourEyes; решения 1-3, 6 плана K2). Работает внутри withActor; окончательно переход разрешает
// триггер базы app.hdk_article_versions_guard(), здесь запрос и понятный ответ слою api. Таблица переходов: ../flow.ts.

/**
 * Переход версии из одного состояния в другое. Ложь: версия уже не в состоянии from (обогнали другой вкладкой).
 * Отклонённая версия больше не черновик языка: строка языка её не держит.
 */
export async function transitionTx(tx: Tx, input: { versionId: string; from: VersionState; to: VersionState; scheduledAt?: Date | null }): Promise<boolean> {
  const scheduled = input.to === 'scheduled' ? { scheduledAt: input.scheduledAt ?? null } : input.from === 'scheduled' ? { scheduledAt: null } : {};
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
  | { ok: true; mode: 'direct' | 'approved' | 'republish' }
  // state: версию в этом состоянии не публикуют; review: не пройдено правило пространства; four_eyes: автор версии.
  | { ok: false; reason: 'state' | 'review' | 'four_eyes' };

/**
 * Можно ли публиковать версию сейчас (ТЗ 18.10, assertState и assertFourEyes): черновик только прямой публикацией
 * (перевод, срочная правка поверх опубликованной, правило в один шаг с самопубликацией); утверждённую, если пройдены
 * все шаги правила и при self_publish false публикует не автор; архивная опубликованная публикуется заново, как на
 * этапе 1. Ту же проверку повторяет триггер версии. Вызывает публикация (поток В) вместо проверки состояния.
 */
export async function assertPublishAllowedTx(tx: Tx, article: ArticleRow, input: { locale: Locale; versionId: string; userId?: string | null }): Promise<PublishCheck> {
  const [version] = await tx
    .select({ versionId: kbArticleVersions.versionId, state: kbArticleVersions.state, isUrgent: kbArticleVersions.isUrgent })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.versionId, input.versionId), eq(kbArticleVersions.articleId, article.articleId), eq(kbArticleVersions.locale, input.locale)))
    .limit(1);
  if (!version) return { ok: false, reason: 'state' };
  if (article.status === 'archived' && version.state === 'published') return { ok: true, mode: 'republish' };
  const facts = await versionFactsTx(tx, article, { ...version, locale: input.locale });
  if (version.state === 'draft') return facts.direct ? { ok: true, mode: 'direct' } : { ok: false, reason: 'review' };
  if (version.state !== 'approved') return { ok: false, reason: 'state' };
  if (!facts.cleared) return { ok: false, reason: 'review' };
  const actor = input.userId ?? (await actorUserIdTx(tx));
  if (!facts.selfPublish && actor && facts.authors.includes(actor)) return { ok: false, reason: 'four_eyes' };
  return { ok: true, mode: 'approved' };
}

async function actorUserIdTx(tx: Tx): Promise<string | null> {
  const rows = await tx.execute<{ id: string | null }>(sql`select app.user_uuid()::text as id`);
  return rows.rows[0]?.id ?? null;
}

/**
 * После публикации (решение 6 плана K2): оригинал, опубликованный сразу по правилу в один шаг с самопубликацией, это
 * утверждение самого публикующего: строка hdk_reviews вида self и журнал kb.review_approved с признаком self. У
 * перевода и срочной правки своей строки нет (срочной правке последующую проверку ставит поток В). Система без
 * пользователя строки не пишет.
 */
export async function afterPublishTx(tx: Tx, article: ArticleRow, input: { locale: Locale; versionId: string; mode: 'direct' | 'approved' | 'republish'; userId: string | null }): Promise<void> {
  if (input.mode !== 'direct' || !input.userId || input.locale !== article.originalLocale) return;
  const [version] = await tx.select({ isUrgent: kbArticleVersions.isUrgent, number: kbArticleVersions.number }).from(kbArticleVersions).where(eq(kbArticleVersions.versionId, input.versionId)).limit(1);
  if (!version || version.isUrgent) return;
  await tx.insert(kbReviews).values({ articleId: article.articleId, versionId: input.versionId, locale: input.locale, reviewerId: input.userId, round: 1, step: 1, kind: 'self' });
  await writeAudit(tx, {
    action: 'kb.review_approved',
    objectType: 'solution',
    objectId: article.articleId,
    diff: { number: article.number, locale: input.locale, version: version.number, step: 1, final: true, self: true },
  });
}
