'use server';

import { resultRedirect } from '@/app/[locale]/(agent)/agent/kb/_flow/result-redirect';
import { getLocale } from 'next-intl/server';
import { isLocale } from '@/i18n/locales';
import { addReviewComment, decideReview, rejectVersion, replyReviewComment, resolveReviewComment, submitForReview, withdrawApproval } from '@/modules/hdk/api/approval';
import { type HdkErrorReason, isHdkError } from '@/modules/hdk/api/errors';
import { cancelSchedule, closeFollowUp, publishSolution } from '@/modules/hdk/api/publish';
import { requireStaffActor } from '@/modules/hdu/api';
import { decisionErrorCode } from './decision-error';

// Действия страницы рецензии и панели согласования (веха K2, задача 7; ТЗ 18.7, 18.9 строки 4562-4580, UX-W-14;
// решение 0214). Сессию, уровень в пространстве статьи, назначение рецензента, данные (Zod) и журнал аудита проверяет
// модуль hdk (api/approval.ts, api/publish.ts) и база; действие собирает поля формы и открывает страницу рецензии
// заново с итогом кодом. Публикация утверждённой версии идёт через publishSolution: сразу, по дате или с решением
// открыть статью всем (поток В, решение 0212).

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const NUMBER = /^\d{1,12}$/;

/**
 * Итог на странице рецензии этой статьи и языка; номер не по образцу ведёт на "Мои задачи". Веха K2, поток Д: панель в
 * редакторе (back=editor) возвращает в редактор с итогом в своих параметрах flowDone и flowError: параметры done и
 * error редактора уже заняты его собственными итогами.
 */
async function back(form: FormData, result: string): Promise<never> {
  const page = await getLocale();
  const number = text(form, 'number');
  const locale = text(form, 'locale');
  if (!NUMBER.test(number)) resultRedirect(`/${page}/agent/kb/tasks`);
  if (text(form, 'back') === 'editor')
    resultRedirect(`/${page}/agent/solutions/${number}?${isLocale(locale) ? `locale=${locale}&` : ''}${result.replace(/^done=/, 'flowDone=').replace(/^error=/, 'flowError=')}`);
  resultRedirect(`/${page}/agent/kb/review/${number}?${isLocale(locale) ? `locale=${locale}&` : ''}${result}`);
}

/** Действие с итогом done или error; invalid_input решения рецензента получает свой текст (условия 18.7). */
async function run(form: FormData, done: string | (() => Promise<string>), opts: { invalid?: (reason: HdkErrorReason | undefined) => string } = {}): Promise<never> {
  let result: string;
  try {
    result = typeof done === 'string' ? done : await done();
  } catch (error) {
    if (!isHdkError(error)) throw error;
    result = `error=${error.code === 'invalid_input' && opts.invalid ? opts.invalid(error.reason) : error.code}`;
  }
  return back(form, result);
}

const versionRef = (form: FormData) => ({ number: text(form, 'number'), locale: text(form, 'locale'), versionId: text(form, 'versionId') });

/** "На проверку": черновик выбранному рецензенту; панель готовности не пройдена: not_ready. */
export async function submitForReviewAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await run(form, async () => {
    // Правка в редакторе ещё не сохранена (поле версии строки пустое): свой код, а не "проверьте поля" (проверка K1-K2, F4).
    if (text(form, 'revision') === '') return 'error=unsaved';
    const outcome = await submitForReview(staff, { ...versionRef(form), revision: text(form, 'revision'), reviewerId: text(form, 'reviewerId') });
    return outcome.status === 'in_review' ? 'done=submitted' : `error=${outcome.status}`;
  });
}

/** "Утвердить" или "Вернуть автору" назначенным рецензентом. */
export async function decideReviewAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const decision = text(form, 'decision');
  const next = text(form, 'nextReviewerId');
  await run(
    form,
    async () => {
      await decideReview(staff, {
        reviewId: text(form, 'reviewId'),
        decision,
        ...(decision === 'approve' && next ? { nextReviewerId: next } : {}),
        ...(decision === 'approve' && form.has('customerDataChecked') ? { customerDataChecked: true } : {}),
      });
      return decision === 'return' ? 'done=returned' : 'done=approved';
    },
    { invalid: decisionErrorCode },
  );
}

/** Замечание рецензента к абзацу (UX-W-14). */
export async function addCommentAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await run(form, async () => {
    await addReviewComment(staff, { number: text(form, 'number'), versionId: text(form, 'versionId'), blockId: text(form, 'blockId'), body: text(form, 'body') });
    return 'done=commented';
  });
}

/** Ответ автора или рецензента на замечание. */
export async function replyCommentAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await run(form, async () => {
    await replyReviewComment(staff, { number: text(form, 'number'), commentId: text(form, 'commentId'), body: text(form, 'body') });
    return 'done=replied';
  });
}

/** Закрыть замечание: его автор или автор версии, по одному. */
export async function resolveCommentAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await run(form, async () => {
    await resolveReviewComment(staff, { number: text(form, 'number'), commentId: text(form, 'commentId') });
    return 'done=resolved';
  });
}

/** Утверждённую версию обратно в черновик: автор версии или публикующий. */
export async function withdrawApprovalAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await run(form, async () => {
    await withdrawApproval(staff, versionRef(form));
    return 'done=withdrawn';
  });
}

/** Отклонить версию: черновик автор, иное управляющий. */
export async function rejectVersionAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await run(form, async () => {
    await rejectVersion(staff, versionRef(form));
    return 'done=rejected';
  });
}

/** "Опубликовать" утверждённую версию (публикующий). Не готово, конфликт, отказ: общий текст с советом. */
export async function publishApprovedAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await run(form, async () => {
    // Веха K2, поток В: сразу или по дате (поле datetime-local по Ташкенту), открыть статью всем. Выбор и дата уходят
    // как есть: "Сразу" с датой и "По дате" без даты модуль отклоняет (invalid_input), дата молча не отбрасывается
    // (проверка K1-K2, F1).
    const at = text(form, 'scheduledAt');
    const scheduled = form.get('mode') === 'schedule';
    const outcome = await publishSolution(staff, {
      ...versionRef(form),
      revision: text(form, 'revision'),
      confirmFindings: form.has('confirmFindings'),
      ...(scheduled ? { mode: 'schedule' } : {}),
      ...(at ? { scheduledAt: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at) ? `${at}:00+05:00` : at } : {}),
      ...(form.has('makePublic') ? { makePublic: true } : {}),
    });
    if (outcome.status === 'published') return 'done=published';
    if (outcome.status === 'scheduled') return 'done=scheduled';
    return outcome.status === 'not_allowed' ? `error=publish_${outcome.reason}` : 'error=publish';
  });
}

/** Отмена публикации по дате (план HDK3, Ж1): версия возвращается в утверждённые. */
export async function cancelScheduleAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await run(form, async () => {
    await cancelSchedule(staff, versionRef(form));
    return 'done=unscheduled';
  });
}

/** "Проверено" второго сотрудника после срочной правки (план HDK3, Ж1). */
export async function closeFollowUpAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await run(form, async () => {
    await closeFollowUp(staff, { reviewId: text(form, 'reviewId') });
    return 'done=checked';
  });
}
