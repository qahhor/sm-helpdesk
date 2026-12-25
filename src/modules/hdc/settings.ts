import 'server-only';
import { createHash } from 'node:crypto';
import { eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { AUDIT_DIFF_MAX_CHARS, isSecretKey, writeAudit } from './audit';
import { appSettings } from './schema';

// Модуль hdc: настройки портала, которые администратор меняет без выкладки (hdc_settings, раздел 10.5).
// Читает система: клиенту таблица не видна, а значения нужны и его страницам (например, срок повторного открытия).

const SYSTEM = { type: 'system', job: 'settings.read', wide: 'portal' } as const;

/** Значение настройки по коду. Нет строки: пусто. */
export async function readSetting(code: string): Promise<unknown> {
  const rows = await withActor(SYSTEM, (tx) => tx.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.code, code)).limit(1));
  return rows[0]?.value;
}

/**
 * Несекретные сроки, которые сотрудник читает в своей транзакции (план AU1, И2; миграция 0542, решение 0566). Список
 * совпадает с политикой hdc_settings_staff_timing_select: новый код без правки политики сотрудник не прочитает, и
 * тест au1-sla-settings сверяет оба списка.
 */
export const STAFF_TIMING_SETTINGS = ['sla.live_first_response_minutes', 'sla.callback_minutes', 'sla.sales_first_response_minutes', 'lines.pickup_minutes'] as const;
export type StaffTimingSetting = (typeof STAFF_TIMING_SETTINGS)[number];

/** Срок из закрытого списка в транзакции вызывающего: виден системе, администратору и сотруднику. */
export function readTimingSettingTx(tx: Tx, code: StaffTimingSetting): Promise<unknown> {
  return readSettingTx(tx, code);
}

/**
 * Значение настройки в транзакции вызывающего (без вложенной транзакции). Только для транзакции системы или
 * администратора: для других акторов политика не отдаёт строку, значение пустое, и вызывающий молча берёт значение по
 * умолчанию (аудит 16.12.2026, A1). Сроки в транзакции сотрудника читает readTimingSettingTx.
 */
export async function readSettingTx(tx: Tx, code: string): Promise<unknown> {
  const rows = await tx.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.code, code)).limit(1);
  return rows[0]?.value;
}

/**
 * Значения нескольких настроек одной выборкой (проверка качества, Q3): экран или задача, которым нужно несколько
 * настроек, не открывают по транзакции на каждую. Кода без строки в ответе нет.
 */
export async function readSettings(codes: readonly string[]): Promise<Map<string, unknown>> {
  if (codes.length === 0) return new Map();
  const rows = await withActor(SYSTEM, (tx) => tx.select({ code: appSettings.code, value: appSettings.value }).from(appSettings).where(inArray(appSettings.code, [...new Set(codes)])));
  return new Map(rows.map((row) => [row.code, row.value]));
}

/**
 * Значение настройки с блокировкой до конца транзакции администратора: чтение и запись списка одной транзакцией без
 * потерянных правок (независимая проверка M9, M4). Строка есть: SELECT ... FOR UPDATE. Строки ещё нет: блокировка
 * транзакции по коду настройки, затем чтение заново: вторая такая же транзакция ждёт и видит строку первой.
 */
export async function lockSettingTx(tx: Tx, code: string): Promise<unknown> {
  const read = async () => (await tx.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.code, code)).limit(1).for('update'))[0];
  const row = await read();
  if (row) return row.value;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`hdc_settings:${code}`}, 0))`);
  return (await read())?.value;
}

/**
 * Запись настройки в транзакции администратора (политика базы пускает только его) с записью журнала. Секретов в
 * настройках нет (раздел 11.11): значение в журнале безопасно. Код со словом секрета (ключ, токен, пароль) запись
 * отклоняет: такое место хранения секретов, а не настроек (MR11, решение 0506).
 *
 * Журнал (план HDC1, шаг 1; решение 0514): { code, from, to }, from только когда строка уже была. То же значение
 * (равенство jsonb, порядок ключей не важен) не пишется ни в таблицу, ни в журнал. Запись больше предела журнала
 * сокращается до размеров и отпечатков значений: сохранение настройки из-за журнала не падает.
 */
export async function writeSettingTx(tx: Tx, code: string, value: unknown, opts: { audit?: boolean } = {}): Promise<void> {
  if (code.split('.').some(isSecretKey)) throw new Error(`Настройка ${code}: секрет в настройках не хранится (раздел 11.11)`);
  // Значение идёт в базу текстом JSON с приведением: пустое значение хранится как JSON null, а не пустая ячейка
  // (колонка обязательная; дежурные без чата Telegram, проверка волны 0).
  const to = value ?? null;
  const json = JSON.stringify(to);
  const [prev] = await tx
    .select({ value: appSettings.value, same: sql<boolean>`${appSettings.value} = ${json}::jsonb` })
    .from(appSettings)
    .where(eq(appSettings.code, code))
    .limit(1)
    .for('update');
  if (prev?.same) return;
  const stored = sql`${json}::jsonb`;
  if (prev) await tx.update(appSettings).set({ value: stored }).where(eq(appSettings.code, code));
  else await tx.insert(appSettings).values({ code, value: stored });
  // Несколько настроек одного экрана вызывающий может записать одной своей записью журнала.
  if (opts.audit !== false) await writeAudit(tx, { action: 'settings.changed', objectType: 'setting', objectId: code, diff: settingDiff(code, prev, to) });
}

/** Отпечаток значения для сокращённой записи журнала: первые 16 знаков SHA-256 от JSON. */
const fingerprint = (json: string) => createHash('sha256').update(json).digest('hex').slice(0, 16);

/** Описание изменения настройки для журнала; слишком большое заменяется размерами и отпечатками значений. */
function settingDiff(code: string, prev: { value: unknown } | undefined, to: unknown): Record<string, unknown> {
  const full = prev ? { code, from: prev.value, to } : { code, to };
  if (JSON.stringify(full).length <= AUDIT_DIFF_MAX_CHARS) return full;
  const toJson = JSON.stringify(to);
  const fromJson = prev ? JSON.stringify(prev.value) : null;
  return {
    code,
    truncated: true,
    ...(fromJson === null ? {} : { fromSize: fromJson.length }),
    toSize: toJson.length,
    ...(fromJson === null ? {} : { fromSha256: fingerprint(fromJson) }),
    toSha256: fingerprint(toJson),
  };
}
