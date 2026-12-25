import 'server-only';
import { createTranslator } from 'next-intl';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { cleanUserText } from '@/modules/hdc/pref';
import { ticketSearchKey } from '@/modules/hdt/api/solution-source';
import en from '../../../../messages/en.json';
import ru from '../../../../messages/ru.json';
import uz from '../../../../messages/uz.json';
import { articleByNumberTx } from '../core/editor';
import { markNeedsReviewTx } from '../core/freshness';
import { levelTx } from '../core/spaces';
import { insertNoteTx } from '../core/staff-notes';
import { HdkError } from '../error';
import { ARTICLE_NUMBER_MAX, KB_LEVELS } from '../pref';

// Модуль hdk, слой api: пометка "статью нужно исправить" из обращения (веха K4, поток Г, задача 12; ТЗ KB-23;
// решение 18 плана K4, решение 0237). Сотрудник в обращении отмечает статью из связанных: к статье добавляется
// заметка для сотрудников (hdk_staff_notes: в копию, индекс и модель не попадает) с номером обращения и
// комментарием, статья получает пометку актуальности feedback, владелец статьи задачу "проверить актуальность".
// Новой таблицы нет. Клиент заметку не видит: политик клиента у заметок нет.
//
// Заметку пишет сотрудник от своего имени с уровнем автора (2) в пространстве статьи: так требует политика заметок
// (миграция 0153). Пометку актуальности ниже уровня 4 сотрудник поставить не может (триггер
// app.hdk_articles_freshness_guard), поэтому её ставит система следующей транзакцией, как пометку по оценкам читателей
// (kb.feedback_apply); журнал kb.needs_review_marked пишет она же (решение 0237, пункт о двух транзакциях).

const SYSTEM: SystemActor = { type: 'system', job: 'kb.article_flag' };
const MESSAGES = { ru, uz, en } as const;

/** Комментарий пометки: до 1000 знаков (решение 18 плана K4). */
export const ARTICLE_FLAG_COMMENT_MAX = 1000;

const flagInput = z.strictObject({
  number: z.int().positive().max(ARTICLE_NUMBER_MAX),
  ticketId: z.uuid(),
  comment: z.string().overwrite(cleanUserText).trim().min(1).max(ARTICLE_FLAG_COMMENT_MAX),
  locale: z.enum(LOCALES),
});

/**
 * "Статью нужно исправить" из обращения. marked: статья получила пометку feedback сейчас; false: статья уже ждёт
 * проверки (пометка любой причины) или не опубликована, заметка добавлена всё равно.
 */
export async function flagArticle(ctx: StaffContext, input: unknown): Promise<{ marked: boolean }> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const parsed = flagInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const data = parsed.data;
  // Обращение читается под ролью сотрудника: невидимое и несуществующее неразличимы.
  const ticket = await ticketSearchKey(ctx.actor, { ticketId: data.ticketId });
  if (!ticket) throw new HdkError('not_found');
  const t = createTranslator({ locale: data.locale, messages: MESSAGES[data.locale], namespace: 'agent.ticket.articleFlag' });
  const body = t('noteBody', { ticket: `SUP-${ticket.number}`, comment: data.comment });
  const article = await withActor(ctx.actor, async (tx) => {
    const found = await articleByNumberTx(tx, data.number);
    if (!found) throw new HdkError('not_found');
    if ((await levelTx(tx, found.spaceId)) < KB_LEVELS.author) throw new HdkError('forbidden');
    const noteId = await insertNoteTx(tx, found.articleId, body);
    // В журнале только номера статьи и обращения и заметка: текст комментария остаётся в заметке.
    await writeAudit(tx, { action: 'kb.flagged_from_ticket', objectType: 'article', objectId: found.articleId, diff: { number: found.number, ticket: ticket.number, noteId } });
    return found;
  });
  const marked = await withActor({ ...SYSTEM, wide: 'portal' }, (tx) => markNeedsReviewTx(tx, { reason: 'feedback', articleIds: [article.articleId] }, ctx.actor.userId));
  return { marked: marked > 0 };
}
