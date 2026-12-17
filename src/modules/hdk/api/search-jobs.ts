import 'server-only';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { deleteInBatches } from '@/modules/hdc/api';
import { embeddingText, expiredDeflections, outOfSyncPageTx, syncArticleIndexTx, writeEmbeddingTx } from '../core/search-index';
import { inBatches } from '../discovery';
import { EmbeddingUnavailableError, getEmbedder } from '../embeddings';
import { KB_EMBED_BATCH, KB_RECONCILE_BREAKER } from '../pref';
import { jobInputOrNull } from './job-input';

// Модуль hdk, слой api: задачи фонового процесса для поискового индекса (план M5, задача 9, решения 5, 11, 12).
// Узкий файл: его тянет фоновый процесс, страниц и Next.js в нём нет. В задаче только идентификатор статьи.
//
// kb.index ставит публикация, архив, возврат из архива и смена модуля или аудитории, всегда после фиксации. Строки
// индекса пишутся сразу, вектор после них: если сервис векторов недоступен, полнотекстовый поиск уже работает, а задача
// бросает ошибку, и pg-boss повторяет её с растущей паузой. Пропущенное находит ночная сверка kb.reconcile.

const indexJob = z.strictObject({ articleId: z.uuid() });

/** Сколько ждать вектор документа: задаче спешить некуда, в отличие от подсказки (150 мс). */
export const INDEX_EMBED_TIMEOUT_MS = 15_000;
/** Сколько статей сверка переиндексирует за ночь: остальное догонит следующая ночь. */
const RECONCILE_BATCH = 500;

export type IndexResult = { indexed: number; removed: number; embedded: number };

async function indexArticle(system: SystemActor, articleId: string): Promise<IndexResult> {
  const { indexed, removed, pending } = await withActor(system, (tx) => syncArticleIndexTx(tx, articleId));
  if (pending.length === 0) return { indexed, removed, embedded: 0 };
  // Пачками по KB_EMBED_BATCH, векторы пишутся после каждой: сбой пачки оставляет записанные, повтор досчитывает
  // остальное (HDK1 М1, решение 0513).
  let embedded = 0;
  for (const batch of inBatches(pending, KB_EMBED_BATCH)) {
    let vectors: number[][];
    try {
      vectors = await getEmbedder().embed(batch.map(embeddingText), { timeoutMs: INDEX_EMBED_TIMEOUT_MS });
    } catch (error) {
      // В журнал только причина и статья, без текста (решение 5).
      logEvent('warn', 'kb.index_embedding_unavailable', { articleId, reason: error instanceof EmbeddingUnavailableError ? error.reason : 'error' });
      throw error;
    }
    await withActor(system, async (tx) => {
      for (const [i, row] of batch.entries()) if (await writeEmbeddingTx(tx, row, vectors[i]!)) embedded++;
    });
  }
  return { indexed, removed, embedded };
}

/** kb.index: строки индекса статьи по её копиям для читателей, строка на язык и часть (веха K4), и векторы к ним. */
export async function runIndexJob(system: SystemActor, data: unknown): Promise<IndexResult> {
  const job = jobInputOrNull(indexJob, data, 'kb.index');
  if (!job) return { indexed: 0, removed: 0, embedded: 0 };
  return indexArticle(system, job.articleId);
}

/**
 * kb.reconcile, ночью: статьи, индекс которых расходится с копиями для читателей (нет строки или части, нет вектора,
 * другой отпечаток разбиения на части), и исходы подсказки старше 13 месяцев. Сбой векторов у одной статьи не останавливает остальные.
 * Очистка исходов идёт первой, а KB_RECONCILE_BREAKER отказов сервиса векторов подряд останавливают цикл с событием:
 * при лежащем TEI сверка не тратит срок очереди на 500 статей по 15 с (HDK1 М2, решение 0513).
 */
export async function reconcileSearchIndex(system: SystemActor, now: Date = new Date()): Promise<{ articles: number; failed: number; deflections: number }> {
  // Пачками, каждая своей транзакцией (план HDK2, М30).
  const deflections = await deleteInBatches(system, expiredDeflections(now));
  // План HDK2, М29: каждая страница сверки своей транзакцией, проход не держит одну длинную транзакцию.
  const ids: string[] = [];
  let after: string | null = null;
  do {
    const page: { ids: string[]; next: string | null } = await withActor(system, (tx) => outOfSyncPageTx(tx, after));
    for (const id of page.ids) if (ids.length < RECONCILE_BATCH && !ids.includes(id)) ids.push(id);
    after = page.next;
  } while (after !== null && ids.length < RECONCILE_BATCH);
  let failed = 0;
  let down = 0;
  for (const [index, articleId] of ids.entries()) {
    try {
      await indexArticle(system, articleId);
      down = 0;
    } catch (error) {
      failed++;
      down = error instanceof EmbeddingUnavailableError ? down + 1 : 0;
      if (down >= KB_RECONCILE_BREAKER) {
        failed += ids.length - index - 1;
        logEvent('warn', 'kb.reconcile_stopped', { reason: error instanceof EmbeddingUnavailableError ? error.reason : 'error', left: ids.length - index - 1 });
        break;
      }
    }
  }
  return { articles: ids.length, failed, deflections };
}
