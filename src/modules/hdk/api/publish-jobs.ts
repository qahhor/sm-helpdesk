import 'server-only';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { enqueue } from '@/modules/hdc/api';
import { articleByNumberTx } from '../core/editor';
import { archiveDueTx, dueArchivesTx, dueVersionsTx, publishDueTx } from '../core/publish-modes';
import { readAllowedDomains } from './publish';

// Модуль hdk, слой api: фоновые задачи публикации по дате (веха K2, задача 4; KB-24; решения 11, 12 плана K2). Каждую
// минуту kb.publish_due публикует запланированные версии с наступившим временем, kb.archive_due архивирует статьи с
// наступившей датой архива. Обе от system тем же кодом, что и сотрудник; каждая статья в своей транзакции: сбой одной
// не задерживает остальные, повтор задачи безопасен.

/** Сколько версий и статей задача берёт за один запуск. */
const BATCH = 100;

export async function publishDue(actor: SystemActor, now: Date = new Date()): Promise<{ published: number; stale: number }> {
  const due = await withActor(actor, (tx) => dueVersionsTx(tx, now, BATCH));
  const allowedDomains = due.length > 0 ? await readAllowedDomains() : [];
  let published = 0;
  let stale = 0;
  for (const item of due) {
    try {
      const result = await withActor(actor, async (tx) => {
        const article = await articleByNumberTx(tx, item.articleNumber, { lock: true });
        if (!article) return { status: 'skipped' as const, articleId: null };
        return { ...(await publishDueTx(tx, article, item, { now, allowedDomains })), articleId: article.articleId };
      });
      if (result.status === 'published' && result.articleId) {
        published += 1;
        await enqueue('kb.index', { articleId: result.articleId });
      } else if (result.status === 'stale') stale += 1;
    } catch (error) {
      console.error(`Публикация по дате: решение ${item.articleNumber} не опубликовано: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { published, stale };
}

export async function archiveDue(actor: SystemActor, now: Date = new Date()): Promise<{ archived: number }> {
  const numbers = await withActor(actor, (tx) => dueArchivesTx(tx, now, BATCH));
  let archived = 0;
  for (const articleNumber of numbers) {
    try {
      const done = await withActor(actor, async (tx) => {
        const article = await articleByNumberTx(tx, articleNumber, { lock: true });
        return article ? archiveDueTx(tx, article, now) : false;
      });
      if (done) archived += 1;
    } catch (error) {
      console.error(`Архив по дате: решение ${articleNumber} не снято: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { archived };
}
