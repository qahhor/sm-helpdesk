import 'server-only';
import { searchText } from '@/db/search';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { ListCursor } from '../list-cursor';
import { cursorTime, microsOf } from './list-page';
import type { Tx } from '@/db/client';
import { type FileMime, type FileScanStatus, type KbAudience, type MediaAlt, mediaQuarantineKey, type OcrFinding, type OcrStatus } from '../pref';
import type { SolutionDoc } from '../doc-schema';
import { kbMedia } from '../schema';
import { KB_LEVELS } from '../pref';

// Модуль hdk, слой core: медиатека (веха K1, задача 4; KB-41; решение 0204). Работает внутри withActor; права
// проверяет слой api и ещё раз база (политики и триггеры 0150). Использования изображений в версиях статей пишет сама
// база по узлам image документа, код их не пишет.

export type MediaRow = {
  mediaId: string;
  spaceId: string;
  storageKey: string;
  fileName: string;
  mime: FileMime;
  size: number;
  sha256: string | null;
  width: number | null;
  height: number | null;
  alt: MediaAlt;
  productVersion: string | null;
  audience: KbAudience | null;
  scanStatus: FileScanStatus;
  ocrStatus: OcrStatus;
  ocrFindings: OcrFinding[];
  replacedBy: string | null;
  createdBy: string | null;
  createdOn: Date;
};

const mediaColumns = {
  mediaId: kbMedia.mediaId,
  spaceId: kbMedia.spaceId,
  storageKey: kbMedia.storageKey,
  fileName: kbMedia.fileName,
  mime: kbMedia.mime,
  size: kbMedia.size,
  sha256: kbMedia.sha256,
  width: kbMedia.width,
  height: kbMedia.height,
  alt: kbMedia.alt,
  productVersion: kbMedia.productVersion,
  audience: kbMedia.audience,
  scanStatus: kbMedia.scanStatus,
  ocrStatus: kbMedia.ocrStatus,
  ocrFindings: kbMedia.ocrFindings,
  replacedBy: kbMedia.replacedBy,
  createdBy: kbMedia.createdBy,
  createdOn: kbMedia.createdOn,
};

/** Изображение по идентификатору, если оно видно актору (политика hdk_media_staff_select). */
export async function mediaByIdTx(tx: Tx, mediaId: string): Promise<MediaRow | null> {
  const [row] = await tx.select(mediaColumns).from(kbMedia).where(eq(kbMedia.mediaId, mediaId)).limit(1);
  return row ?? null;
}

/** Строка изображения в карантине пространства загрузки: ключ хранилища из идентификатора, его задаёт база. */
export async function createMediaTx(tx: Tx, spaceId: string, upload: { fileName: string; mime: string; size: number }): Promise<string> {
  const result = await tx.execute<{ media_id: string }>(sql`
    insert into hdk_media (media_id, space_id, storage_key, file_name, mime, size, scan_status)
    select id, ${spaceId}::uuid, 'quarantine/kb/' || id, ${upload.fileName}, ${upload.mime}, ${upload.size}, 'pending'
      from (select uuidv7() as id) as generated
    returning media_id`);
  const id = result.rows[0]?.media_id;
  if (!id) throw new Error('hdk: изображение не создано');
  if (mediaQuarantineKey(id).length > 300) throw new Error('hdk: ключ изображения длиннее предела');
  return id;
}

/**
 * Повтор загрузки (решение 5 плана K1): проверенное изображение с тем же хешем, размером и типом среди видимых актору
 * (RLS). Изображение закрытого ему пространства не находится: дубль файла дешевле, чем выдача существования снимка.
 * Заменённый размытым снимок не предлагается.
 */
export async function duplicateMediaTx(tx: Tx, input: { sha256: string; size: number; mime: string }): Promise<string | null> {
  const [row] = await tx
    .select({ mediaId: kbMedia.mediaId })
    .from(kbMedia)
    .where(and(eq(kbMedia.sha256, input.sha256), eq(kbMedia.size, input.size), eq(kbMedia.mime, input.mime as FileMime), eq(kbMedia.scanStatus, 'clean'), sql`${kbMedia.replacedBy} is null`))
    .orderBy(kbMedia.createdOn)
    .limit(1);
  return row?.mediaId ?? null;
}

export type MediaListRow = MediaRow & { articles: number; micros: string };

/**
 * Медиатека: видимые актору изображения, новые сверху; articles: число видимых статей, где изображение использовано.
 * Поиск по имени файла и описанию до ограничения числа строк.
 */
export async function listMediaTx(
  tx: Tx,
  input: {
    spaceId?: string | undefined;
    mediaId?: string | undefined;
    query?: string | undefined;
    /** Строки после курсора (план HDK3, Ж3). */
    after?: ListCursor | undefined;
    limit: number;
  },
): Promise<MediaListRow[]> {
  const rows = await tx
    .select({
      ...mediaColumns,
      articles: sql<number>`(select count(distinct u.article_id)::int from hdk_media_usages u where u.media_id = hdk_media.media_id)`,
      micros: microsOf(kbMedia.createdOn),
    })
    .from(kbMedia)
    .where(and(
      input.query ? sql`(${searchText(kbMedia.fileName, input.query)} or exists
        (select 1 from jsonb_each_text(${kbMedia.alt}) as alt_text where ${searchText(sql`alt_text.value`, input.query)}))` : undefined,
      input.mediaId ? eq(kbMedia.mediaId, input.mediaId) : undefined,
      input.spaceId ? eq(kbMedia.spaceId, input.spaceId) : undefined,
      sql`${kbMedia.replacedBy} is null`,
      input.after ? sql`(${kbMedia.createdOn} < ${cursorTime(input.after)} or (${kbMedia.createdOn} = ${cursorTime(input.after)} and ${kbMedia.mediaId} > ${input.after.key}::uuid))` : undefined,
    ))
    .orderBy(desc(kbMedia.createdOn), kbMedia.mediaId)
    .limit(input.limit);
  return rows;
}

/** Описание и версия Smartup изображения. false: строки нет или прав нет (политика отфильтровала). */
export async function updateMediaMetaTx(tx: Tx, mediaId: string, input: { alt: MediaAlt; productVersion: string | null }): Promise<boolean> {
  const rows = await tx.update(kbMedia).set({ alt: input.alt, productVersion: input.productVersion }).where(eq(kbMedia.mediaId, mediaId)).returning({ mediaId: kbMedia.mediaId });
  return rows.length > 0;
}

/** Удаление изображения без использований. false: строки нет или прав нет. Изображение в статьях: ошибка базы 23503. */
export async function deleteMediaTx(tx: Tx, mediaId: string): Promise<boolean> {
  const rows = await tx.delete(kbMedia).where(eq(kbMedia.mediaId, mediaId)).returning({ mediaId: kbMedia.mediaId });
  return rows.length > 0;
}

/** Снимок заменён размытым (задача 8): время замены ставит база. false: строки нет или прав нет. */
export async function markReplacedTx(tx: Tx, mediaId: string, replacementId: string): Promise<boolean> {
  const rows = await tx.update(kbMedia).set({ replacedBy: replacementId }).where(eq(kbMedia.mediaId, mediaId)).returning({ mediaId: kbMedia.mediaId });
  return rows.length > 0;
}

/**
 * Изображения документа, которые сотрудник не может поставить в эту статью (решение 5 плана K1): не видно ему по
 * уровню 1 в пространстве загрузки и ещё не использовано в этой статье. Та же проверка в базе (триггер использований).
 */
export async function unusableMediaIdsTx(tx: Tx, articleId: string, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const usable = await tx.execute<{ media_id: string }>(sql`
    select m.media_id from hdk_media m
     where m.media_id = any(${sql.param([...ids])}::uuid[])
       and (app.kb_level(m.space_id) >= ${KB_LEVELS.reader}
            or exists (select 1 from hdk_media_usages u where u.media_id = m.media_id and u.article_id = ${articleId}::uuid))`);
  const known = new Set(usable.rows.map((row) => row.media_id.toLowerCase()));
  return ids.filter((id) => !known.has(id.toLowerCase()));
}

export type MediaFacts = {
  alt: MediaAlt;
  scanStatus: FileScanStatus;
  ocrStatus: OcrStatus;
};

/** Описание, итог проверки и поиска персональных данных изображений документа (копия и пункты готовности). */
export async function mediaFactsTx(tx: Tx, ids: readonly string[]): Promise<Map<string, MediaFacts>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({
      mediaId: kbMedia.mediaId,
      alt: kbMedia.alt,
      scanStatus: kbMedia.scanStatus,
      ocrStatus: kbMedia.ocrStatus,
    })
    .from(kbMedia)
    .where(sql`${kbMedia.mediaId} = any(${sql.param([...ids])}::uuid[])`);
  return new Map(rows.map((row) => [row.mediaId.toLowerCase(), { alt: row.alt, scanStatus: row.scanStatus, ocrStatus: row.ocrStatus }]));
}

/**
 * Размеры картинок документа из медиатеки (план IMP2, решение 8; находка P2-10 оценки 11.12.2026): ширину и высоту
 * читает из начала файла проверка (core/files.ts, hdk_media.width и height), сохранение черновика переносит их в узел
 * image. Так размеры есть и у документа, который редактор прислал без них (вставка, медиатека, старый документ).
 * Изображение, которого актор не видит или которое ещё без размеров, остаётся как было. Явные размеры узла не меняются.
 */
export async function withImageSizesTx(tx: Tx, doc: SolutionDoc): Promise<SolutionDoc> {
  const missing = new Set<string>();
  const collect = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(collect);
    if (node === null || typeof node !== 'object') return;
    const { type, attrs, content } = node as { type?: unknown; attrs?: { fileId?: unknown; width?: unknown }; content?: unknown };
    if (type === 'image' && typeof attrs?.fileId === 'string' && attrs.width === undefined) missing.add(attrs.fileId.toLowerCase());
    collect(content);
  };
  collect(doc.blocks);
  if (missing.size === 0) return doc;
  const rows = await tx
    .select({ mediaId: kbMedia.mediaId, width: kbMedia.width, height: kbMedia.height })
    .from(kbMedia)
    .where(sql`${kbMedia.mediaId} = any(${sql.param([...missing])}::uuid[]) and ${kbMedia.width} is not null and ${kbMedia.height} is not null`);
  if (rows.length === 0) return doc;
  const sizes = new Map(rows.map((row) => [row.mediaId.toLowerCase(), { width: row.width!, height: row.height! }]));
  const fill = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(fill);
    if (node === null || typeof node !== 'object') return node;
    const out: Record<string, unknown> = { ...(node as Record<string, unknown>) };
    const attrs = out.attrs as { fileId?: unknown; width?: unknown } | undefined;
    if (out.type === 'image' && attrs && typeof attrs.fileId === 'string' && attrs.width === undefined) {
      const size = sizes.get(attrs.fileId.toLowerCase());
      if (size) out.attrs = { ...attrs, ...size };
    }
    if (Array.isArray(out.content)) out.content = fill(out.content);
    return out;
  };
  return { version: 1, blocks: fill(doc.blocks) as SolutionDoc['blocks'] };
}
