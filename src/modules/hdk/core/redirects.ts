import 'server-only';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type KbAudience, READER_TYPES } from '../pref';
import { kbArticles, kbRedirects } from '../schema';

// Модуль hdk, слой core: прежние адреса справки (веха K3, задача А2; KB-42, K-T3, K-I14; решения 2-4 плана K3,
// решение 0230). Статья и раздел ищутся по номеру, поэтому здесь только то, что по номеру не найти: строка
// hdk_redirects и замена архивной статьи. Все функции файла вызываются от системы: строку перенаправления и признак
// архивной статьи читатель не видит. Цель после этого читает актор запросившего (слой api): цель ему не видна, значит
// "не найдено" без заголовка.

export type RedirectRow = { redirectId: string; toArticleId: string | null; toPath: string | null };

/** Строка перенаправления по прежнему пути без языка (/kb/...). Читает система. */
export async function redirectByPathTx(tx: Tx, path: string): Promise<RedirectRow | null> {
  const [row] = await tx
    .select({ redirectId: kbRedirects.redirectId, toArticleId: kbRedirects.toArticleId, toPath: kbRedirects.toPath })
    .from(kbRedirects)
    .where(eq(kbRedirects.fromPath, path))
    .limit(1);
  return row ?? null;
}

/** Счётчик перенаправлений строки. Пишет система: у приложения право только на колонку hits. */
export async function countHitTx(tx: Tx, redirectId: string): Promise<void> {
  await tx
    .update(kbRedirects)
    .set({ hits: sql`${kbRedirects.hits} + 1` })
    .where(eq(kbRedirects.redirectId, redirectId));
}

/**
 * Архивная статья с номером number, которая была опубликована с одной из аудиторий audiences: её замена (KB-24,
 * решение 0212, пункт 15) или null, если статьи с таким прошлым нет. Открытая зона передаёт только public: номер
 * клиентской и внутренней статьи не должен выдавать себя перенаправлением. Статья, у которой не было опубликованной
 * версии, и статья вида не для чтения (фрагмент для AI) не считаются. Читает система; видна ли замена запросившему,
 * проверяет вызывающий его актором.
 */
export async function archivedArticleTx(tx: Tx, number: number, audiences: readonly KbAudience[]): Promise<{ replacedById: string | null } | null> {
  if (audiences.length === 0) return null;
  const [row] = await tx
    .select({ replacedById: kbArticles.replacedById })
    .from(kbArticles)
    .where(
      and(
        eq(kbArticles.number, number),
        eq(kbArticles.status, 'archived'),
        inArray(kbArticles.audience, [...audiences]),
        // Только вид для чтения: архивный фрагмент для AI читателю "не найдено", как живой (решение 0237, п. 4).
        inArray(kbArticles.type, [...READER_TYPES]),
        sql`exists (select 1 from hdk_article_versions v where v.article_id = ${kbArticles.articleId} and v.state in ('published', 'superseded'))`,
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Идентификатор статьи-замены архивной статьи или null (нет архивной статьи такой аудитории или замена не задана). */
export async function replacementOfArchivedTx(tx: Tx, number: number, audiences: readonly KbAudience[] = ['public']): Promise<string | null> {
  return (await archivedArticleTx(tx, number, audiences))?.replacedById ?? null;
}
