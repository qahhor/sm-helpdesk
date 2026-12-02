import 'server-only';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { type MyTasks, myTasksTx } from '../core/tasks';
import { HdkError } from '../error';

// Модуль hdk, слой api: "Мои задачи" сотрудника (веха K2, задача 7; UX-W-10, KB-20; решение 18 плана K2). Видит любой
// сотрудник; строки только пространств, где у него уровень не ниже 1 (политики базы). Идентификатор сотрудника из
// актора, не из запроса.

export type { BlockReviewTaskRow, MyTasks, ReturnedTaskRow, ReviewTaskRow, TaskRow, TranslationTaskRow, VerificationTaskRow } from '../core/tasks';

export async function myTasks(ctx: StaffContext): Promise<MyTasks> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  return withActor(ctx.actor, (tx) => myTasksTx(tx, ctx.actor.userId));
}
