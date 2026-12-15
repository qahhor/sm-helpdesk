import 'server-only';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { enqueue, getStorage, problemResponse, type StaffContext, sweepPendingScans } from '@/modules/hdc/api';
import { articleByNumberTx } from '../core/editor';
import { pendingFilesTx, rejectStuckFilesTx, removeReplacedMediaTx } from '../core/files';
import { mediaByIdTx } from '../core/media';
import { HdkError } from '../error';
import { ARTICLE_NUMBER_MAX, type FileScanStatus, MEDIA_REPLACED_TTL_MS, mediaQuarantineKey, ownMediaKeys } from '../pref';
import { completeMedia, mediaStatus, presignMedia, scanMedia, streamMediaResponse } from './media';

// Модуль hdk, слой api: изображения решения в редакторе (UX-W-03; план M5, решения 13 и 16). С вехи K1 (задача 4,
// решение 0204) изображение это строка медиатеки hdk_media в пространстве статьи: точки входа редактора этапа 1
// остаются с теми же именами и работают через медиатеку; с вехи K2 (задача 3, решение 0211) право проверяет медиатека
// уровнем автора в пространстве статьи, а не роль. Загрузка как у
// вложений обращений (решение 0027): строка в карантине, подписанная ссылка, браузер кладёт файл прямо в хранилище,
// затем "загрузка завершена" ставит проверку антивирусом (задача kb.scan). Показывается только чистый файл.

/** Только сотрудник; уровень автора в пространстве статьи проверяет медиатека (presignMedia, uploadSpaceTx). */
function requireWriter(ctx: StaffContext): void {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
}

const number = z.coerce.number().int().positive().max(ARTICLE_NUMBER_MAX);
const presignInput = z.strictObject({
  number,
  fileName: z.string(),
  mime: z.string(),
  size: z.number(),
});
const fileInput = z.strictObject({ fileId: z.uuid() });

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}

export type PresignedFile = {
  fileId: string;
  url: string;
  headers: Record<string, string>;
};

/** Ссылка на загрузку изображения решения в медиатеку пространства статьи: PNG, JPEG, WebP до 5 МБ (KB-59), 30 ссылок в час на сотрудника. */
export async function presignSolutionFile(ctx: StaffContext, input: unknown): Promise<PresignedFile> {
  requireWriter(ctx);
  // Тип, размер и имя проверяет схема медиатеки; хеша редактор этапа 1 не присылает: каждая загрузка новая строка.
  const presigned = await presignMedia(ctx, parse(presignInput, input));
  if (presigned.reused) throw new HdkError('conflict');
  return {
    fileId: presigned.mediaId,
    url: presigned.url,
    headers: presigned.headers,
  };
}

/** Браузер закончил загрузку: размер сверяется, ставится проверка. Повторный вызов безопасен. */
export async function completeSolutionFile(ctx: StaffContext, input: unknown): Promise<{ status: FileScanStatus }> {
  requireWriter(ctx);
  const { fileId } = parse(fileInput, input);
  return completeMedia(ctx, { mediaId: fileId });
}

/** Состояние проверки: страница ждёт clean, чтобы вставить изображение в шаг. Итог поиска персональных данных отдаёт mediaStatus. */
export async function solutionFileStatus(ctx: StaffContext, input: unknown): Promise<{ status: FileScanStatus }> {
  const { fileId } = parse(fileInput, input);
  const { status } = await mediaStatus(ctx, { mediaId: fileId });
  return { status };
}

/** Задача kb.scan фонового процесса. null: строки уже нет. */
export function scanSolutionFile(actor: SystemActor, fileId: string): Promise<FileScanStatus | null> {
  return scanMedia(actor, fileId);
}

/** GET /agent/solutions/{номер}/files/{id}: сотрудник, которому видны статья и изображение медиатеки, только чистое. */
export async function staffSolutionFileResponse(ctx: StaffContext | null, input: { number: string; fileId: string }): Promise<Response> {
  if (!ctx) return problemResponse(401, 'unauthenticated');
  const parsed = z.strictObject({ number, fileId: z.uuid() }).safeParse(input);
  if (!parsed.success) return problemResponse(404, 'not_found');
  const row = await withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, parsed.data.number);
    return article ? mediaByIdTx(tx, parsed.data.fileId) : null;
  });
  if (!row) return problemResponse(404, 'not_found');
  return streamMediaResponse(row);
}

/**
 * Обход зависших проверок изображений (проверка качества, Q5): задача attachment.sweep раз в минуту. Файл pending
 * старше двух минут ставится на проверку снова, старше суток не принимается.
 */
export async function sweepSolutionFiles(actor: SystemActor, now: Date = new Date()): Promise<{ requeued: number; failed: number }> {
  if (actor.type !== 'system') throw new HdkError('forbidden');
  return sweepPendingScans(
    {
      name: 'kb',
      rejectStuck: (before, limit) => withActor(actor, (tx) => rejectStuckFilesTx(tx, before, limit)),
      listPending: (before, limit) => withActor(actor, (tx) => pendingFilesTx(tx, before, limit)),
      quarantineKey: mediaQuarantineKey,
      enqueue: (fileId) => enqueue('kb.scan', { fileId }),
    },
    now,
  );
}

/**
 * Уборка заменённых снимков (веха K1, задача 8; решение 0208): в той же задаче attachment.sweep снимок, заменённый
 * размытым больше суток назад и нигде не использованный, удаляется вместе с файлом. Возвращает число удалённых.
 */
export async function sweepReplacedMedia(actor: SystemActor, now: Date = new Date()): Promise<number> {
  if (actor.type !== 'system') throw new HdkError('forbidden');
  const removed = await withActor(actor, (tx) => removeReplacedMediaTx(tx, new Date(now.getTime() - MEDIA_REPLACED_TTL_MS), 100));
  // Строка ушла первой: файл без строки никто не отдаст, а сбой удаления файла не возвращает строку.
  for (const row of removed) for (const key of ownMediaKeys(row.mediaId, row.storageKey)) await getStorage().remove(key);
  return removed.length;
}
