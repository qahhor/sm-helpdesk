import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { FRESH_SIGN_IN_SEC, isFresh, readSetting, type StaffContext, writeSettingTx } from '@/modules/hdc/api';
import { HdkError } from '../error';
import { asPopularQueries, KB_POPULAR_QUERIES_SETTING, POPULAR_QUERIES_MAX, POPULAR_QUERY_MAX, type PopularQueries } from '../pref';

// Модуль hdk, слой api: "Часто ищут" на главной открытой справки (сверка с холстом 14.12, решение 0389 п. 29). Фразы по
// языкам задаёт администратор со свежим входом на экране "Решения" настроек; запись settings.changed пишет
// writeSettingTx той же транзакцией. Журнал поиска сюда не попадает: там запросы посетителей.

/** Пределы для подписи формы настроек: страницы читают модуль только через слой api. */
export { POPULAR_QUERIES_MAX, POPULAR_QUERY_MAX };

const isAdmin = (ctx: StaffContext) => ctx.actor.type === 'staff' && ctx.actor.staffRole === 'admin';

/** Поле формы: фраза на строку. Пустые строки и повторы убираются; больше POPULAR_QUERIES_MAX или длиннее предела: отказ. */
const linesOf = z
  .string()
  .max(POPULAR_QUERIES_MAX * (POPULAR_QUERY_MAX + 2) + 20)
  .transform((text) => [...new Set(text.split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean))])
  .refine((lines) => lines.length <= POPULAR_QUERIES_MAX && lines.every((line) => line.length <= POPULAR_QUERY_MAX));

const queriesInput = z.strictObject({ ru: linesOf, uz: linesOf, en: linesOf });

/** Фразы для экрана настроек. Только администратор. */
export async function popularQueriesSetting(ctx: StaffContext): Promise<PopularQueries> {
  if (!isAdmin(ctx)) throw new HdkError('forbidden');
  return asPopularQueries(await readSetting(KB_POPULAR_QUERIES_SETTING));
}

/** Сохраняет фразы "Часто ищут" по языкам; все поля пустые: настройка пустая, строки на главной нет. */
export async function savePopularQueries(ctx: StaffContext, input: unknown): Promise<PopularQueries> {
  if (!isAdmin(ctx)) throw new HdkError('forbidden');
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdkError('stale_session');
  const parsed = queriesInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  await withActor(ctx.actor, (tx) => writeSettingTx(tx, KB_POPULAR_QUERIES_SETTING, parsed.data));
  return parsed.data;
}
