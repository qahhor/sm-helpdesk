import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { FRESH_SIGN_IN_SEC, isFresh, readSetting, type StaffContext, writeSettingTx } from '@/modules/hdc/api';
import { HdkError } from '../error';
import { KB_CURRENT_PRODUCT_VERSION_SETTING, PRODUCT_VERSION_MAX, PRODUCT_VERSION_PATTERN } from '../pref';

// Модуль hdk, слой api: текущая версия Smartup для напоминания о снимках из старой версии (веха K5, задача 13; UX-W-19,
// решение 19 плана K5, ответ владельца 0245). Настройку kb.current_product_version задаёт администратор со входом не
// старше 15 минут, запись settings.changed пишет writeSettingTx той же транзакцией. Пустое значение снимает настройку:
// напоминаний о снимках нет. Релизы K6 заменят настройку последним опубликованным релизом.
//
// Значение хранится объектом { version: "5.12" }, а не строкой: строку вида числа чтение настройки через drizzle
// разбирает второй раз и получает число (5.10 стало бы 5.1).

const isAdmin = (ctx: StaffContext) => ctx.actor.type === 'staff' && ctx.actor.staffRole === 'admin';

const versionInput = z.strictObject({
  version: z
    .string()
    .trim()
    .max(PRODUCT_VERSION_MAX)
    .refine((value) => value === '' || PRODUCT_VERSION_PATTERN.test(value)),
});

/** Значение настройки неверного вида читается как пустое. */
const asVersion = (value: unknown): string | null => {
  const version = value && typeof value === 'object' ? (value as { version?: unknown }).version : null;
  return typeof version === 'string' && PRODUCT_VERSION_PATTERN.test(version) ? version : null;
};

/** Текущая версия Smartup для экрана настроек. Только администратор. */
export async function currentProductVersionSetting(ctx: StaffContext): Promise<string | null> {
  if (!isAdmin(ctx)) throw new HdkError('forbidden');
  return asVersion(await readSetting(KB_CURRENT_PRODUCT_VERSION_SETTING));
}

/** Сохраняет текущую версию Smartup (5.12 или 5.12.3); пустая строка снимает настройку. */
export async function saveCurrentProductVersion(ctx: StaffContext, input: unknown): Promise<{ version: string | null }> {
  if (!isAdmin(ctx)) throw new HdkError('forbidden');
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdkError('stale_session');
  const parsed = versionInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const version = parsed.data.version === '' ? null : parsed.data.version;
  await withActor(ctx.actor, (tx) => writeSettingTx(tx, KB_CURRENT_PRODUCT_VERSION_SETTING, version === null ? null : { version }));
  return { version };
}
