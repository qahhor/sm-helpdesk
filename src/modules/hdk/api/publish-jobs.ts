import 'server-only';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { enqueue } from '@/modules/hdc/api';
import { articleByNumberTx } from '../core/editor';
import { archiveDueTx, dueArchivesTx, dueVersionsTx, publishDueTx, recordDueFailureTx } from '../core/publish-modes';
import { errorCodeOf } from '../error';
import { readAllowedDomains } from './publish';

// Модуль hdk, слой api: фоновые задачи публикации по дате (веха K2, задача 4; KB-24; решения 11, 12 плана K2). Каждую
// минуту kb.publish_due публикует запланированные версии с наступившим временем, kb.archive_due архивирует статьи с
// наступившей датой архива. Обе от system тем же кодом, что и сотрудник; каждая статья в своей транзакции: сбой одной
// не задерживает остальные, повтор задачи безопасен. Сбой статьи пишется событием с кодом, без текста ошибки; после
// прохода пачки задача завершается ошибкой, и сбой видит сигнал дежурным jobs_failed (разбор hdk-improve К3, решение 0513).

/** Сколько версий и статей задача берёт за один запуск. */
const BATCH = 100;

export async function publishDue(actor: SystemActor, now: Date = new Date()): Promise<{ published: number; stale: number }> {
  const due = await withActor(actor, (tx) => dueVersionsTx(tx, now, BATCH));
  const allowedDomains = due.length > 0 ? await readAllowedDomains() : [];
  let published = 0;
  let stale = 0;
  let failed = 0;
  for (const item of due) {
    let result: { status: string; articleId: string | null };
    try {
      result = await withActor(actor, async (tx) => {
        const article = await articleByNumberTx(tx, item.articleNumber, { lock: true });
        if (!article) return { status: 'skipped' as const, articleId: null };
        return { ...(await publishDueTx(tx, article, item, { now, allowedDomains })), articleId: article.articleId };
      });
    } catch (error) {
      failed += 1;
      logEvent('error', 'kb.publish_due_failed', { articleNumber: item.articleNumber, code: errorCodeOf(error) });
      // Неудача учитывается после отката; на третьей версия уходит в утверждённые (план HDK2, К19).
      try {
        const recorded = await withActor(actor, async (tx) => {
          const article = await articleByNumberTx(tx, item.articleNumber, { lock: true });
          return article ? recordDueFailureTx(tx, article, item) : 'skipped';
        });
        if (recorded === 'returned') stale += 1;
      } catch (recordError) {
        logEvent('error', 'kb.publish_due_record_failed', { articleNumber: item.articleNumber, code: errorCodeOf(recordError) });
      }
      continue;
    }
    if (result.status === 'published' && result.articleId) {
      published += 1;
      // enqueue не бросает: сбой очереди он пишет сам, публикация уже зафиксирована.
      await enqueue('kb.index', { articleId: result.articleId });
    } else if (result.status === 'stale') stale += 1;
  }
  if (failed > 0) throw new Error(`kb.publish_due: не опубликовано ${failed} из ${due.length}`);
  return { published, stale };
}

export async function archiveDue(actor: SystemActor, now: Date = new Date()): Promise<{ archived: number }> {
  const numbers = await withActor(actor, (tx) => dueArchivesTx(tx, now, BATCH));
  let archived = 0;
  let failed = 0;
  for (const articleNumber of numbers) {
    try {
      const done = await withActor(actor, async (tx) => {
        const article = await articleByNumberTx(tx, articleNumber, { lock: true });
        return article ? archiveDueTx(tx, article, now) : false;
      });
      if (done) archived += 1;
    } catch (error) {
      failed += 1;
      logEvent('error', 'kb.archive_due_failed', { articleNumber, code: errorCodeOf(error) });
    }
  }
  if (failed > 0) throw new Error(`kb.archive_due: не снято ${failed} из ${numbers.length}`);
  return { archived };
}
