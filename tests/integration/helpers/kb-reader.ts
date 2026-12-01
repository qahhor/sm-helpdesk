import { createHash } from 'node:crypto';
import type { MemoryStorage } from '@/modules/hdc/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { saveSolutionDraft, solutionEditorState } from '@/modules/hdk/api/editor';
import { completeMedia, presignMedia, saveMediaMeta, scanMedia } from '@/modules/hdk/api/media';
import { publishSolution } from '@/modules/hdk/api/publish';
import { saveSection } from '@/modules/hdk/api/spaces';
import { startManualTranslation } from '@/modules/hdk/api/translations';
import type { ArticleType } from '@/modules/hdk/pref';
import { staffCtx } from './auth';
import { pools } from './db';
import { approve, type Draft, type Member, member, publish, READY } from './kb-flow';

// Общие данные тестов чтения вехи K3 (поток А: kb-reader-matrix, kb-addresses, kb-nested-leaks, kb-leak-paths). Статьи
// создаются точками входа api, как экранами: публичная копия появляется только из версии, согласованной по правилу
// Справки (решение 0212), поэтому прямой вставкой в hdk_published её не сделать.

export const VISITOR = { type: 'public' } as const;
export const SYSTEM = { type: 'system', job: 'integration-test' } as const;

type Doc = { version: 1; blocks: readonly unknown[] };

export type ReaderStaff = { admin: Member; author: Member; tech: Member; care: Member; publisher: Member; moduleId: string };

/** Сотрудники правила Справки: автор, рецензент технической точности, Customer Care; публикующий "Для клиентов". */
export async function readerStaff(): Promise<ReaderStaff> {
  const moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Склад"}') returning module_id`, [`rd-${Date.now()}-${Math.random()}`])).rows[0]
    .module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  return {
    admin: await member('admin'),
    author: await member('agent_l1'),
    tech: await member('agent_l2', 3, ['help']),
    care: await member('care'),
    publisher: await member('agent_l2'),
    moduleId,
  };
}

/** Раздел пространства с названиями по языкам. */
export async function section(staff: ReaderStaff, code: string, names: { ru: string; uz?: string; en?: string }, parentId: string | null = null, sectionId?: string) {
  return saveSection(staffCtx(staff.admin), { code, parentId, names, ...(sectionId ? { sectionId } : {}) });
}

export type ArticleOptions = {
  title: string;
  /** Пространство: help (правило из двух шагов) или clients, internal (публикует вторая линия). */
  space?: 'help' | 'clients' | 'internal';
  /** public: статья Справки, открытая всем решением публикующего. */
  audience?: 'public' | 'clients' | 'internal';
  sectionId?: string;
  type?: ArticleType;
  summary?: string;
  doc?: Doc;
  /** false: остаётся черновиком. */
  publish?: boolean;
};

/** Статья, опубликованная (или черновик) с нужной аудиторией, видом и разделом. */
export async function article(staff: ReaderStaff, options: ArticleOptions): Promise<Draft> {
  const space = options.space ?? 'help';
  const audience = options.audience ?? 'public';
  const inHelp = space === 'help';
  const author = inHelp ? staff.author : staff.publisher;
  const d = await createDraftArticle(staffCtx(author), {
    summary: options.summary ?? 'Ответ в одном предложении.',
    locale: 'ru',
    title: options.title,
    audience: audience === 'internal' ? 'internal' : 'clients',
    moduleId: staff.moduleId,
    spaceCode: space,
    doc: options.doc ?? READY,
    ...(options.type ? { type: options.type } : {}),
    ...(options.sectionId ? { sectionId: options.sectionId } : {}),
  });
  if (options.publish === false) return d;
  if (inHelp) await approve(author, d, d.versionId, { first: staff.tech, final: staff.care });
  const outcome = await publish(inHelp ? staff.care : staff.publisher, d, d.versionId, audience === 'public' ? { makePublic: true } : {});
  if (outcome.status !== 'published') throw new Error(`статья не опубликована: ${JSON.stringify(outcome)}`);
  return d;
}

/** Перевод опубликованной статьи на язык, опубликованный Customer Care (перевод публичной статьи идёт без второго лица). */
export async function translate(staff: ReaderStaff, d: Draft, locale: 'uz' | 'en', title: string): Promise<void> {
  await startManualTranslation(staffCtx(staff.care), { number: d.number, locale });
  const state = await pools.root.query(`select version_id, modified_on::text as r from hdk_article_versions where article_id = $1 and locale = $2 and state = 'draft'`, [d.articleId, locale]);
  const versionId = state.rows[0].version_id as string;
  const saved = await saveSolutionDraft(staffCtx(staff.care), { number: d.number, locale, versionId, revision: state.rows[0].r, title, doc: READY, summary: 'Qisqa javob.' });
  if (saved.status !== 'saved') throw new Error(`перевод не сохранён: ${saved.status}`);
  const revision = (await pools.root.query(`select modified_on::text as r from hdk_article_versions where version_id = $1`, [versionId])).rows[0].r as string;
  const outcome = await publishSolution(staffCtx(staff.care), { number: d.number, locale, versionId, revision, confirmFindings: false });
  if (outcome.status !== 'published') throw new Error(`перевод не опубликован: ${JSON.stringify(outcome)}`);
}

/** Адрес действующей копии статьи на языке (как его записала публикация). */
export const slugOf = (articleId: string, locale = 'ru') =>
  pools.root.query(`select slug from hdk_published where article_id = $1 and locale = $2`, [articleId, locale]).then((r) => r.rows[0]?.slug as string | undefined);

// --- Документы с изображением, подписью и ссылкой-блоком ---

let serial = 0;
const blockId = () => `rd${String(++serial).padStart(9, '0')}`;
const paragraph = (text: string) => ({ type: 'paragraph' as const, attrs: { id: blockId() }, content: [{ type: 'text' as const, text }] });
const step = (text: string, extra: unknown[] = []) => ({ type: 'step' as const, attrs: { id: blockId() }, content: [paragraph(text), ...extra] });

/** Документ, готовый к публикации: абзац, два шага, в первом шаге изображения; затем ссылки-блоки на статьи. */
export function docWith(options: { text?: string; images?: { fileId: string; caption?: string }[]; links?: number[] } = {}): Doc {
  const images = (options.images ?? []).map((image) => ({ type: 'image' as const, attrs: { id: blockId(), fileId: image.fileId, alt: null, caption: image.caption ?? null } }));
  return {
    version: 1,
    blocks: [
      paragraph(options.text ?? 'Остаток не списывается при проведении заказа'),
      step('Откройте раздел Склад и проверьте остаток', images),
      step('Проведите документ ещё раз'),
      ...(options.links ?? []).map((articleNumber) => ({ type: 'articleLink' as const, attrs: { id: blockId(), articleNumber } })),
    ],
  };
}

/** Настоящий PNG 2 x 1: тип по содержимому проходит, размеры читаются из заголовка; seed делает файлы разными. */
function png(seed: number): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: number[]) => {
    let c = 0xffffffff;
    for (const b of bytes) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const chunk = (type: string, data: number[]) => {
    const body = [...type].map((ch) => ch.charCodeAt(0)).concat(data);
    return [...u32(data.length), ...body, ...u32(crc(body))];
  };
  const raw = [0, seed & 255, 10, 20, 30, 40, 50];
  let a = 1;
  let b = 0;
  for (const x of raw) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  const zlib = [0x78, 0x01, 0x01, raw.length & 255, raw.length >> 8, ~raw.length & 255, (~raw.length >> 8) & 255, ...raw, ...u32(((b << 16) | a) >>> 0)];
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('IHDR', [...u32(2), ...u32(1), 8, 2, 0, 0, 0]), ...chunk('IDAT', zlib), ...chunk('IEND', [])]);
}

/** Изображение медиатеки Справки до "чист", с описанием: загрузка, карантин, завершение, проверка. */
export async function uploadImage(staff: ReaderStaff, storage: MemoryStorage, spaceCode = 'help'): Promise<{ mediaId: string; bytes: Uint8Array }> {
  const ctx = staffCtx(staff.admin);
  const bytes = png(++serial);
  const presigned = await presignMedia(ctx, { spaceCode, fileName: 'shot.png', mime: 'image/png', size: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') });
  if (presigned.reused) throw new Error('изображение уже есть в медиатеке');
  await storage.put(`quarantine/kb/${presigned.mediaId}`, bytes, 'image/png');
  await completeMedia(ctx, { mediaId: presigned.mediaId });
  const status = await scanMedia(SYSTEM, presigned.mediaId);
  if (status !== 'clean') throw new Error(`изображение не проверено: ${status}`);
  await saveMediaMeta(ctx, { mediaId: presigned.mediaId, alt: { ru: 'Снимок экрана' }, productVersion: '' });
  return { mediaId: presigned.mediaId, bytes };
}

/** Новая версия опубликованной статьи Справки с другим документом, согласованная и опубликованная. */
export async function republish(staff: ReaderStaff, d: Draft, title: string, doc: Doc): Promise<void> {
  const state = await solutionEditorState(staffCtx(staff.author), { number: d.number });
  const saved = await saveSolutionDraft(staffCtx(staff.author), { number: d.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, title, doc });
  if (saved.status !== 'saved') throw new Error(`черновик не сохранён: ${saved.status}`);
  await approve(staff.author, d, saved.versionId, { first: staff.tech, final: staff.care });
  const outcome = await publish(staff.care, d, saved.versionId);
  if (outcome.status !== 'published') throw new Error(`версия не опубликована: ${JSON.stringify(outcome)}`);
}
