import 'server-only';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { consumeRateLimit, contentDisposition, enqueue, getStorage, problemResponse, rateKey, scanQuarantinedImage, type StaffContext, StorageObjectMissingError, writeAudit } from '@/modules/hdc/api';
import { RATE_RULES } from '@/modules/hdc/api/rate-rules';
import { articleByNumberTx } from '../core/editor';
import { cleanImageSize, finishScanTx } from '../core/files';
import { createMediaTx, deleteMediaTx, duplicateMediaTx, listMediaTx, markReplacedTx, mediaByIdTx, type MediaRow, updateMediaMetaTx } from '../core/media';
import { cursorOrThrow, pageOf } from '../core/list-page';
import { recognizeStored, saveOcrTx } from '../core/ocr';
import { levelTx, spaceByCodeTx, spacesTx } from '../core/spaces';
import { stripInvisible } from '../doc-rules';
import { HdkError, mapDbError, parseOrThrow } from '../error';
import {
  ARTICLE_NUMBER_MAX,
  FILE_MIMES,
  type FileScanStatus,
  type KbAudience,
  KB_LEVELS,
  MEDIA_ALT_MAX,
  MEDIA_LIST_LIMIT,
  MEDIA_MAX_BYTES,
  MEDIA_STORED_PREFIXES,
  type MediaAlt,
  mediaQuarantineKey,
  mediaStorageKey,
  ownMediaKeys,
  type OcrFinding,
  type OcrStatus,
  PRODUCT_VERSION_PATTERN,
  SPACE_CODE_PATTERN,
} from '../pref';

// Модуль hdk, слой api: медиатека (веха K1, задача 4; KB-41, KB-59; решение 0204) и размытая замена снимка (задача 8;
// UX-W-18; решение 0208). Загрузка как у вложений обращений (решение 0027): строка в карантине, подписанная ссылка на
// 5 минут с типом и размером, браузер кладёт файл прямо в хранилище, "загрузка завершена" ставит антивирус (kb.scan),
// после "чист" поиск персональных данных (kb.ocr). Показывается и публикуется только чистое изображение.
//
// Права по уровню в пространстве загрузки проверяют и код, и база (политики и триггеры 0150): видит уровень 1 (или
// видимая статья с изображением), загружает и описывает уровень 2, удаляет без использований управляющий (уровень 5)
// или загрузивший. Каждое изменение пишет журнал аудита той же транзакцией. Клиенту и посетителю медиатеки нет: файл
// клиенту отдаёт только страница опубликованной статьи по file_ids видимой копии (api/client.ts).

/** Файл, на который ссылается статья (23503), не удаляется: конфликт, а не неверный ввод (план HDK2, К15). */
function mapMediaDbError(error: unknown): never {
  mapDbError(error, { '23503': 'conflict' });
}

function requireStaff(ctx: StaffContext): string {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  return ctx.actor.userId;
}

const mediaId = z.uuid();
const mediaInput = z.strictObject({ mediaId });
// Знаки направления письма и невидимые знаки убирает та же функция, что вставка (решение 0218, находка B5).
const altText = z.string().overwrite(stripInvisible).trim().max(MEDIA_ALT_MAX);
const presignInput = z
  .strictObject({
    spaceCode: z.string().regex(SPACE_CODE_PATTERN).optional(),
    number: z.coerce.number().int().positive().max(ARTICLE_NUMBER_MAX).optional(),
    fileName: z.string().trim().min(1).max(255),
    mime: z.enum(FILE_MIMES),
    size: z.int().min(1),
    sha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
  })
  .refine((value) => (value.spaceCode === undefined) !== (value.number === undefined));
const metaInput = z.strictObject({
  mediaId,
  alt: z.strictObject({
    ru: altText.optional(),
    uz: altText.optional(),
    en: altText.optional(),
  }),
  productVersion: z.union([z.literal(''), z.string().trim().regex(PRODUCT_VERSION_PATTERN)]),
});
const listInput = z.strictObject({
  mediaId: mediaId.optional(),
  spaceCode: z.string().regex(SPACE_CODE_PATTERN).optional(),
  query: z.string().trim().max(100).optional(),
  after: z.string().max(100).optional(),
});
const replaceInput = z.strictObject({ mediaId, replacementId: mediaId });

export type MediaItem = {
  mediaId: string;
  spaceCode: string;
  fileName: string;
  width: number | null;
  height: number | null;
  alt: MediaAlt;
  productVersion: string | null;
  audience: KbAudience | null;
  scanStatus: FileScanStatus;
  ocrStatus: OcrStatus;
  /** Сколько видимых сотруднику статей используют изображение. */
  articles: number;
  createdOn: Date;
  canEdit: boolean;
  canDelete: boolean;
};

const altOf = (alt: { ru?: string | undefined; uz?: string | undefined; en?: string | undefined }): MediaAlt =>
  Object.fromEntries(Object.entries(alt).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== '')) as MediaAlt;

/** Медиатека, первая страница: изображения видимых пространств и видимых статей, фильтр по пространству и по имени или описанию. */
export async function listMedia(ctx: StaffContext, input: unknown = {}): Promise<MediaItem[]> {
  return (await mediaPage(ctx, input)).rows;
}

/** Страница медиатеки после курсора after (план HDK3, Ж3); next: курсор следующей или null. */
export async function mediaPage(ctx: StaffContext, input: unknown = {}): Promise<{ rows: MediaItem[]; next: string | null }> {
  const me = requireStaff(ctx);
  const data = parseOrThrow(listInput, input);
  const after = cursorOrThrow(data.after, 'uuid');
  return withActor(ctx.actor, async (tx) => {
    const spaces = await spacesTx(tx);
    const space = data.spaceCode ? spaces.find((row) => row.code === data.spaceCode) : undefined;
    if (data.spaceCode && !space) return { rows: [], next: null };
    const levels = new Map<string, number>();
    for (const row of spaces) levels.set(row.spaceId, await levelTx(tx, row.spaceId));
    const codes = new Map(spaces.map((row) => [row.spaceId, row.code]));
    const { rows, next } = pageOf(await listMediaTx(tx, {
      mediaId: data.mediaId,
      spaceId: space?.spaceId,
      query: data.query || undefined,
      after,
      limit: MEDIA_LIST_LIMIT + 1,
    }), MEDIA_LIST_LIMIT, (row) => row.mediaId);
    return { next, rows: rows.map((row) => {
      const level = levels.get(row.spaceId) ?? 0;
      return {
        mediaId: row.mediaId,
        spaceCode: codes.get(row.spaceId) ?? '',
        fileName: row.fileName,
        width: row.width,
        height: row.height,
        alt: row.alt,
        productVersion: row.productVersion,
        audience: row.audience,
        scanStatus: row.scanStatus,
        ocrStatus: row.ocrStatus,
        articles: row.articles,
        createdOn: row.createdOn,
        canEdit: level >= KB_LEVELS.author,
        canDelete: row.articles === 0 && (level >= KB_LEVELS.manager || (level >= KB_LEVELS.author && row.createdBy === me)),
      };
    }) };
  });
}

/** Пространство загрузки: заданное кодом или пространство статьи по номеру; нужен уровень автора в нём. */
async function uploadSpaceTx(tx: Tx, data: { spaceCode?: string | undefined; number?: number | undefined }): Promise<string> {
  let spaceId: string | null = null;
  if (data.spaceCode) spaceId = (await spaceByCodeTx(tx, data.spaceCode))?.spaceId ?? null;
  else if (data.number !== undefined) spaceId = (await articleByNumberTx(tx, data.number))?.spaceId ?? null;
  if (!spaceId) throw new HdkError('not_found');
  if ((await levelTx(tx, spaceId)) < KB_LEVELS.author) throw new HdkError('forbidden');
  return spaceId;
}

export type PresignedMedia =
  | { mediaId: string; reused: true }
  | {
      mediaId: string;
      reused: false;
      url: string;
      headers: Record<string, string>;
    };

/**
 * Ссылка на загрузку изображения в медиатеку: PNG, JPEG, WebP до 5 МБ, 30 ссылок в час на сотрудника. Браузер прислал
 * хеш, и такое проверенное изображение уже видно сотруднику: загрузки нет, возвращается оно (хранится один раз).
 */
export async function presignMedia(ctx: StaffContext, input: unknown): Promise<PresignedMedia> {
  requireStaff(ctx);
  const data = parseOrThrow(presignInput, input);
  if (data.size > MEDIA_MAX_BYTES) throw new HdkError('file_too_large');
  const limit = await consumeRateLimit(rateKey('kb-upload-presign:user', ctx.actor.userId), RATE_RULES.uploadPresignPerUser);
  if (!limit.allowed) throw new HdkError('rate_limited', { retryAfterSec: limit.retryAfterSec });
  const created = await withActor(ctx.actor, async (tx) => {
    const spaceId = await uploadSpaceTx(tx, data);
    const duplicate = data.sha256
      ? await duplicateMediaTx(tx, {
          sha256: data.sha256,
          size: data.size,
          mime: data.mime,
        })
      : null;
    if (duplicate) return { mediaId: duplicate, reused: true as const };
    return {
      mediaId: await createMediaTx(tx, spaceId, {
        fileName: data.fileName,
        mime: data.mime,
        size: data.size,
      }),
      reused: false as const,
    };
  }).catch(mapMediaDbError);
  if (created.reused) return created;
  const { url, headers } = await getStorage().presignUpload(mediaQuarantineKey(created.mediaId), data.mime, data.size);
  return { mediaId: created.mediaId, reused: false, url, headers };
}

/** Браузер закончил загрузку: размер сверяется, ставится проверка. Повторный вызов безопасен. */
export async function completeMedia(ctx: StaffContext, input: unknown): Promise<{ status: FileScanStatus }> {
  requireStaff(ctx);
  const { mediaId: id } = parseOrThrow(mediaInput, input);
  const limit = await consumeRateLimit(rateKey('kb-upload-complete:user', ctx.actor.userId), RATE_RULES.uploadCompletePerUser);
  if (!limit.allowed) throw new HdkError('rate_limited', { retryAfterSec: limit.retryAfterSec });
  const row = await withActor(ctx.actor, (tx) => mediaByIdTx(tx, id));
  if (!row) throw new HdkError('not_found');
  if (row.scanStatus !== 'pending') return { status: row.scanStatus };
  const stored = await getStorage().head(mediaQuarantineKey(id));
  // Файла нет или он другого размера: проверка его отклонит, ставится сразу (строку меняет только система).
  if (!stored || stored.size !== row.size) await getStorage().remove(mediaQuarantineKey(id));
  await enqueue('kb.scan', { fileId: id });
  return { status: 'pending' };
}

export type MediaStatus = {
  status: FileScanStatus;
  ocrStatus: OcrStatus;
  findings: OcrFinding[];
};

/** Состояние проверки и поиска персональных данных: окно вставки ждёт clean и предлагает размыть найденное. */
export async function mediaStatus(ctx: StaffContext, input: unknown): Promise<MediaStatus> {
  requireStaff(ctx);
  const { mediaId: id } = parseOrThrow(mediaInput, input);
  const row = await withActor(ctx.actor, (tx) => mediaByIdTx(tx, id));
  if (!row) throw new HdkError('not_found');
  return {
    status: row.scanStatus,
    ocrStatus: row.ocrStatus,
    findings: row.ocrFindings,
  };
}

/** Описание на трёх языках и версия Smartup снимка; журнал kb.media_saved без текста описания (только языки). */
export async function saveMediaMeta(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parseOrThrow(metaInput, input);
  const alt = altOf(data.alt);
  const productVersion = data.productVersion === '' ? null : data.productVersion;
  await withActor(ctx.actor, async (tx) => {
    const row = await mediaByIdTx(tx, data.mediaId);
    if (!row) throw new HdkError('not_found');
    if ((await levelTx(tx, row.spaceId)) < KB_LEVELS.author) throw new HdkError('forbidden');
    if (!(await updateMediaMetaTx(tx, row.mediaId, { alt, productVersion }))) throw new HdkError('forbidden');
    await writeAudit(tx, {
      action: 'kb.media_saved',
      objectType: 'kb_media',
      objectId: row.mediaId,
      diff: {
        locales: Object.keys(alt).sort(),
        productVersion,
        from: {
          locales: Object.keys(row.alt).sort(),
          productVersion: row.productVersion,
        },
      },
    });
  }).catch(mapMediaDbError);
}

/** Удаление изображения без использований: управляющий пространства загрузки или загрузивший автор. */
export async function deleteMedia(ctx: StaffContext, input: unknown): Promise<void> {
  const me = requireStaff(ctx);
  const { mediaId: id } = parseOrThrow(mediaInput, input);
  const removed = await withActor(ctx.actor, async (tx) => {
    const row = await mediaByIdTx(tx, id);
    if (!row) throw new HdkError('not_found');
    const level = await levelTx(tx, row.spaceId);
    if (!(level >= KB_LEVELS.manager || (level >= KB_LEVELS.author && row.createdBy === me))) throw new HdkError('forbidden');
    if (!(await deleteMediaTx(tx, row.mediaId))) throw new HdkError('forbidden');
    await writeAudit(tx, {
      action: 'kb.media_deleted',
      objectType: 'kb_media',
      objectId: row.mediaId,
      diff: { spaceId: row.spaceId, fileName: row.fileName },
    });
    return row;
  }).catch(mapMediaDbError);
  for (const key of ownMediaKeys(removed.mediaId, removed.storageKey)) await getStorage().remove(key);
}

/**
 * Размытая замена снимка (задача 8): новое изображение того же сотрудника, уже прошедшее карантин, заменяет снимок с
 * находкой. Исходный без использований удалит уборка через сутки. Журнал kb.ocr_blurred: исходный и новый. Заменяет
 * загрузивший исходный снимок или управляющий, как при удалении.
 */
export async function markMediaReplaced(ctx: StaffContext, input: unknown): Promise<void> {
  const me = requireStaff(ctx);
  const data = parseOrThrow(replaceInput, input);
  if (data.mediaId === data.replacementId) throw new HdkError('invalid_input');
  await withActor(ctx.actor, async (tx) => {
    const original = await mediaByIdTx(tx, data.mediaId);
    const replacement = await mediaByIdTx(tx, data.replacementId);
    if (!original || !replacement) throw new HdkError('not_found');
    if (replacement.createdBy !== me || replacement.scanStatus !== 'clean' || replacement.spaceId !== original.spaceId) throw new HdkError('invalid_input');
    // Замена ведёт к удалению исходного уборкой: право то же, что у удаления (решение 0218, находка B4).
    const level = await levelTx(tx, original.spaceId);
    if (!(level >= KB_LEVELS.manager || (level >= KB_LEVELS.author && original.createdBy === me))) throw new HdkError('forbidden');
    if (!(await markReplacedTx(tx, original.mediaId, replacement.mediaId))) throw new HdkError('forbidden');
    await writeAudit(tx, {
      action: 'kb.ocr_blurred',
      objectType: 'kb_media',
      objectId: original.mediaId,
      diff: {
        from: original.mediaId,
        to: replacement.mediaId,
        findings: original.ocrFindings.length,
      },
    });
  }).catch(mapMediaDbError);
}

/**
 * Файл из хранилища потоком: тип задаёт портал, показ на странице, без угадывания типа браузером и без кеша. Только
 * чистое изображение с постоянным ключом. Файла в хранилище нет: 404.
 */
export async function streamMediaResponse(row: MediaRow): Promise<Response> {
  if (row.scanStatus !== 'clean' || !MEDIA_STORED_PREFIXES.some((prefix) => row.storageKey.startsWith(prefix))) return problemResponse(404, 'not_found');
  let body: ReadableStream<Uint8Array>;
  try {
    ({ body } = await getStorage().stream(row.storageKey));
  } catch (error) {
    // Строка есть, а файла в хранилище нет (старая база, потерянный том): изображения нет, а не сбой портала (долг K1).
    // Другой сбой хранилища уходит дальше как ошибка.
    if (error instanceof StorageObjectMissingError) return problemResponse(404, 'not_found');
    throw error;
  }
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': row.mime,
      'Content-Length': String(row.size),
      'Content-Disposition': contentDisposition('inline', row.fileName),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}

/** GET /agent/kb/media/{id}/file: сотрудник, которому видно изображение (RLS), только чистое. */
export async function staffMediaFileResponse(ctx: StaffContext | null, input: { mediaId: string }): Promise<Response> {
  if (!ctx) return problemResponse(401, 'unauthenticated');
  const parsed = mediaId.safeParse(input.mediaId);
  if (!parsed.success || ctx.actor.type !== 'staff') return problemResponse(404, 'not_found');
  const row = await withActor(ctx.actor, (tx) => mediaByIdTx(tx, parsed.data));
  if (!row) return problemResponse(404, 'not_found');
  return streamMediaResponse(row);
}

/**
 * Проверка изображения медиатеки (задача kb.scan). Антивирус не ответил: исключение, файл остаётся pending, задача
 * повторится. Тип по содержимому, антивирус и перенос делает общая проверка изображений модуля hdc (та же у
 * изображений идей). Повтор по проверенному файлу только убирает карантин.
 */
async function scanFile(actor: SystemActor, mediaId: string): Promise<FileScanStatus | null> {
  const row = await withActor(actor, (tx) => mediaByIdTx(tx, mediaId));
  if (!row) return null;
  if (row.scanStatus !== 'pending') {
    await getStorage().remove(mediaQuarantineKey(row.mediaId));
    return row.scanStatus;
  }
  const result = await scanQuarantinedImage({ quarantineKey: mediaQuarantineKey(row.mediaId), targetKey: mediaStorageKey(row.mediaId), mime: row.mime, size: row.size });
  const size = await cleanImageSize(row, result);
  return withActor(actor, (tx) => finishScanTx(tx, row, result, size));
}

/** Задача kb.scan фонового процесса; после "чист" ставится поиск персональных данных (kb.ocr). null: строки нет. */
export async function scanMedia(actor: SystemActor, id: string): Promise<FileScanStatus | null> {
  const status = await scanFile(actor, id);
  if (status === 'clean') await enqueue('kb.ocr', { mediaId: id });
  return status;
}

/** Задача kb.ocr фонового процесса (только система). */
export async function recognizeMediaJob(actor: SystemActor, id: string): Promise<OcrStatus | null> {
  if (actor.type !== 'system') throw new HdkError('forbidden');
  const row = await withActor(actor, (tx) => mediaByIdTx(tx, id));
  if (!row) return null;
  if (row.ocrStatus !== 'pending' || row.scanStatus !== 'clean') return row.ocrStatus;
  const { status, findings } = await recognizeStored(row);
  await withActor(actor, (tx) => saveOcrTx(tx, id, status, findings));
  return status;
}
