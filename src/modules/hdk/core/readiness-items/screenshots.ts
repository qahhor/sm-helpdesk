import 'server-only';
import { sql } from 'drizzle-orm';
import { collectImageFileIds, type SolutionDoc } from '../../doc-schema';
import { PRODUCT_VERSION_PATTERN } from '../../pref';
import type { ReadinessItem } from './index';

// Пункт готовности "снимки из старой версии Smartup" (веха K5, задача 13; UX-W-19, решение 19 плана K5, ответ
// владельца 0245). Снимок медиатеки, у которого версия Smartup меньше текущей по паре "старшая.младшая" или версии нет,
// напоминает автору переснять его. Текущую версию задаёт администратор настройкой kb.current_product_version до релизов
// K6; без неё напоминаний нет. Пункт предупреждает, публикацию не закрывает (решение 19).
//
// Настройку сотрудник прочитать не может (политики hdc_settings), а вторая транзакция внутри транзакции готовности
// запрещена: значение отдаёт функция базы app.kb_current_product_version() (миграция 0235), только сотруднику с
// доступом к знаниям и системе.

export type ScreenshotVersion = { mediaId: string; productVersion: string | null };

/** Пара "старшая.младшая" версии вида 5.12 или 5.12.3; неверный вид: null. */
function majorMinor(version: string | null): [number, number] | null {
  if (version === null || !PRODUCT_VERSION_PATTERN.test(version)) return null;
  const [major, minor] = version.split('.').map(Number) as [number, number];
  return [major, minor];
}

/**
 * Снимки документа из старой версии, по порядку появления и без повторов: версия меньше текущей по паре
 * "старшая.младшая", версии нет или она неверного вида. Снимок без строки среди media считается снимком без версии.
 * Текущей версии нет или она неверного вида: пусто.
 */
export function oldScreenshots(doc: SolutionDoc, media: readonly ScreenshotVersion[], current: string | null): ScreenshotVersion[] {
  const now = majorMinor(current);
  if (!now) return [];
  const versions = new Map(media.map((row) => [row.mediaId.toLowerCase(), row.productVersion]));
  return collectImageFileIds(doc).flatMap((mediaId) => {
    const productVersion = versions.get(mediaId) ?? null;
    const shot = majorMinor(productVersion);
    const old = !shot || shot[0] < now[0] || (shot[0] === now[0] && shot[1] < now[1]);
    return old ? [{ mediaId, productVersion }] : [];
  });
}

export const screenshotsItem: ReadinessItem = {
  key: 'screenshots',
  check: async (tx, { doc }) => {
    const ids = collectImageFileIds(doc);
    // Без снимков база не читается.
    if (ids.length === 0) return { ok: true, blocking: false };
    const current = await tx.execute<{ v: string | null }>(sql`select app.kb_current_product_version() as v`);
    const version = current.rows[0]?.v ?? null;
    if (version === null) return { ok: true, blocking: false };
    const rows = await tx.execute<{ media_id: string; product_version: string | null }>(sql`
      select media_id::text, product_version from hdk_media where media_id = any(${sql.param(ids)}::uuid[])`);
    const media = rows.rows.map((row) => ({ mediaId: row.media_id, productVersion: row.product_version }));
    return { ok: oldScreenshots(doc, media, version).length === 0, blocking: false };
  },
};
