import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { FRESH_SIGN_IN_SEC, isFresh, readSetting, type StaffContext, writeSettingTx } from '@/modules/hdc/api';
import { HdkError } from '../error';
import { KB_AI_AUTHORING_SETTING } from '../pref';

// Модуль hdk, слой api: настройка kb.ai_authoring_enabled (веха K5; решения 11 и 17 плана K5). Пока значение не true,
// проверка качества и черновик статьи с Claude модель не вызывают: запрос отвечает отказом, задача не ставится. Меняет
// администратор со входом не старше 15 минут, settings.changed пишет writeSettingTx той же транзакцией.

/** Включены ли проверка качества и черновик статьи с Claude. Нет строки или значение не true: выключены. */
export async function aiAuthoringEnabled(): Promise<boolean> {
  return (await readSetting(KB_AI_AUTHORING_SETTING)) === true;
}

const isAdmin = (ctx: StaffContext) => ctx.actor.type === 'staff' && ctx.actor.staffRole === 'admin';

/** Значение для экрана настроек. Только администратор. */
export async function aiAuthoringSetting(ctx: StaffContext): Promise<boolean> {
  if (!isAdmin(ctx)) throw new HdkError('forbidden');
  return aiAuthoringEnabled();
}

export async function saveAiAuthoring(ctx: StaffContext, input: unknown): Promise<void> {
  if (!isAdmin(ctx)) throw new HdkError('forbidden');
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdkError('stale_session');
  const parsed = z.strictObject({ enabled: z.boolean() }).safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  await withActor(ctx.actor, (tx) => writeSettingTx(tx, KB_AI_AUTHORING_SETTING, parsed.data.enabled));
}
