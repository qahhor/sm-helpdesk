import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Actor } from '@/db/with-actor';
import { createStubScanner } from '@/modules/hdc/antivirus/stub';
import { MemoryJobQueue, MemoryStorage, setJobQueueForTests, setScannerForTests, setStorageForTests } from '@/modules/hdc/testing';
import { createDraftArticle, readPublishedSolution } from '@/modules/hdk/api/articles';
import { clientSolutionFileResponse } from '@/modules/hdk/api/client';
import { saveSolutionDraft, solutionEditorState } from '@/modules/hdk/api/editor';
import { completeMedia, deleteMedia, listMedia, mediaStatus, presignMedia, saveMediaMeta, scanMedia, staffMediaFileResponse } from '@/modules/hdk/api/media';
import { archiveSolution, publishSolution } from '@/modules/hdk/api/publish';
import { createBlock, publishBlock, saveBlockDraft } from '@/modules/hdk/api/reusable';
import { approve, approveBlock, member, publish as publishAs } from './helpers/kb-flow';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools, system } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';
import { seedAgentToken } from './helpers/agent';

// Веха K1, задача 4 (KB-41, KB-59; ТЗ 18.8, строки 4385-4386; решение 0204): медиатека. Изображение хранится один раз
// и используется во многих статьях; у него пространство загрузки, описание на трёх языках и версия Smartup. Видит
// сотрудник с уровнем 1 в пространстве загрузки или по видимой статье с изображением; клиент получает файл только по
// file_ids видимой ему копии. Использования и аудиторию изображения ведёт база.

let f: Fixture;
let storage: MemoryStorage;
let jobs: MemoryJobQueue;
let moduleId: string;
let serial = 0;
const newId = () => `md${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({
  type: 'paragraph' as const,
  attrs: { id: newId() },
  content: [{ type: 'text' as const, text }],
});
const image = (fileId: string, alt: string | null = null) => ({
  type: 'image' as const,
  attrs: { id: newId(), fileId, alt },
});
const step = (text: string, fileId?: string) => ({
  type: 'step' as const,
  attrs: { id: newId() },
  content: [p(text), ...(fileId ? [image(fileId)] : [])],
});
const withImage = (fileId: string) => ({
  version: 1 as const,
  blocks: [p('Остаток не списывается при проведении заказа'), step('Откройте раздел Склад и проверьте остаток', fileId)],
});
const rows = (actor: Actor, query: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(query, params)).then((r) => r.rows);
const audit = (action: string) => pools.root.query(`select object_id, diff from hdc_audit_log where action = $1 order by created_on`, [action]).then((r) => r.rows);

/** Настоящий PNG 2 x 1: тип по содержимому проходит, размеры читаются из заголовка; цвет делает файлы разными. */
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
  // Несжатый блок deflate: строка фильтра 0 и два пикселя RGB.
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

beforeEach(async () => {
  f = await seedTwoOrgs();
  storage = new MemoryStorage();
  setStorageForTests(storage);
  setScannerForTests(createStubScanner());
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Склад"}') returning module_id`, [`md-${Date.now()}-${Math.random()}`])).rows[0]
    .module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
});
afterEach(() => {
  setStorageForTests(null);
  setScannerForTests(null);
  setJobQueueForTests(null);
});

const l2 = () => staffWithRole('agent_l2').then(staffCtx);

/** Загрузка через медиатеку до "чист": ссылка, файл в карантине, завершение, проверка. */
async function upload(ctx = staffCtx(f.l1), opts: { spaceCode?: string; seed?: number; sha?: boolean } = {}) {
  const bytes = png(opts.seed ?? ++serial);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const presigned = await presignMedia(ctx, {
    spaceCode: opts.spaceCode ?? 'clients',
    fileName: 'shot.png',
    mime: 'image/png',
    size: bytes.byteLength,
    ...(opts.sha ? { sha256 } : {}),
  });
  if (presigned.reused) return { mediaId: presigned.mediaId, reused: true, bytes };
  await storage.put(`quarantine/kb/${presigned.mediaId}`, bytes, 'image/png');
  expect(await completeMedia(ctx, { mediaId: presigned.mediaId })).toEqual({
    status: 'pending',
  });
  expect(await scanMedia(system, presigned.mediaId)).toBe('clean');
  return { mediaId: presigned.mediaId, reused: false, bytes };
}

async function article(
  fileId: string,
  opts: {
    audience?: 'clients' | 'internal';
    spaceCode?: string;
    ctx?: ReturnType<typeof staffCtx>;
  } = {},
) {
  return createDraftArticle(opts.ctx ?? staffCtx(f.l1), {
    summary: 'Ответ в одном предложении.',
    locale: 'ru',
    title: `Остаток не списывается ${++serial}`,
    audience: opts.audience ?? 'clients',
    moduleId,
    doc: withImage(fileId),
    ...(opts.spaceCode ? { spaceCode: opts.spaceCode } : {}),
  });
}

async function publish(number: number, ctx?: Awaited<ReturnType<typeof l2>>) {
  const state = await solutionEditorState(staffCtx(f.l1), { number });
  return publishSolution(ctx ?? (await l2()), {
    number,
    locale: 'ru',
    versionId: state!.current.versionId,
    revision: state!.current.revision,
    confirmFindings: false,
  });
}

const media = (id: string) => pools.root.query(`select * from hdk_media where media_id = $1`, [id]).then((r) => r.rows[0]);

test('поиск по описанию видимого файла до ограничения новейшими 200 строками', async () => {
  const ctx = staffCtx(f.l1);
  const {mediaId} = await upload(ctx);
  await pools.root.query(`update hdk_media set alt='{"ru":"Накладная"}', created_on=now()-interval '1 day' where media_id=$1`,[mediaId]);
  await pools.root.query(`with ids as materialized (select uuidv7() id from generate_series(1,200))
    insert into hdk_media (media_id,space_id,storage_key,file_name,mime,size,scan_status,created_by)
    select id,space_id,'files/kb/media/'||id,'image.png',mime,size,scan_status,created_by
    from hdk_media cross join ids where media_id=$1`,[mediaId]);
  const first = await listMedia(ctx, {spaceCode:'clients'});
  expect(first.map(row => row.mediaId)).not.toContain(mediaId);
  const found = await listMedia(ctx, {spaceCode:'clients',query:'yfrkflyfz'});
  expect(found.map(row => row.mediaId)).toEqual([mediaId]);
});

test('one image is used in two articles and stored once', async () => {
  const { mediaId } = await upload(staffCtx(f.l1), { seed: 77, sha: true });
  expect(await media(mediaId)).toMatchObject({
    storage_key: `files/kb/media/${mediaId}`,
    width: 2,
    height: 1,
    scan_status: 'clean',
    ocr_status: 'pending',
  });
  expect(jobs.sent).toContainEqual({ name: 'kb.ocr', data: { mediaId } });
  const a = await article(mediaId);
  const b = await article(mediaId);
  // Другое изображение в третьей статье: в счёт статей этого снимка не входит.
  await article((await upload()).mediaId);
  // Тот же снимок ещё раз: загрузки нет, медиатека отдаёт уже проверенное изображение.
  const again = await upload(staffCtx(f.l1), { seed: 77, sha: true });
  expect(again).toMatchObject({ mediaId, reused: true });
  expect([...storage.objects.keys()].filter((key) => key.includes(mediaId))).toEqual([`files/kb/media/${mediaId}`]);
  const usages = await pools.root.query(`select article_id from hdk_media_usages where media_id = $1 order by article_id`, [mediaId]);
  expect(usages.rows.map((r) => r.article_id)).toEqual([a.articleId, b.articleId].sort());
  const listed = (await listMedia(staffCtx(f.l1), { spaceCode: 'clients' })).find((row) => row.mediaId === mediaId);
  expect(listed).toMatchObject({
    articles: 2,
    spaceCode: 'clients',
    canEdit: true,
    canDelete: false,
  });
  // Сотрудник получает файл по адресу медиатеки.
  const response = await staffMediaFileResponse(staffCtx(f.l1), { mediaId });
  expect(response.status).toBe(200);
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
});

test('an image whose file is gone from storage answers 404, a storage failure is not hidden', async () => {
  // Долг K1: строка медиатеки есть, а файла в хранилище уже нет (старая база, потерянный том). Раньше ошибка хранилища
  // уходила наружу ответом 500; изображения нет, это 404, как у неизвестного идентификатора.
  const { mediaId } = await upload(staffCtx(f.l1));
  expect((await staffMediaFileResponse(staffCtx(f.l1), { mediaId })).status).toBe(200);
  storage.objects.delete(`files/kb/media/${mediaId}`);
  const missing = await staffMediaFileResponse(staffCtx(f.l1), { mediaId });
  expect(missing.status).toBe(404);
  expect(missing.headers.get('content-type')).toContain('application/problem+json');
  // Другой сбой хранилища (сеть, отказ бакета) 404 не становится: он должен быть виден в журнале ошибок.
  const { mediaId: other } = await upload(staffCtx(f.l1));
  storage.stream = async () => {
    throw new Error('хранилище R2: GET ответило 503');
  };
  await expect(staffMediaFileResponse(staffCtx(f.l1), { mediaId: other })).rejects.toThrow('503');
});

test('staff without access to the upload space does not see the image unless it is in a visible article', async () => {
  const { mediaId } = await upload(staffCtx(f.l1), { spaceCode: 'internal' });
  const outsider = await member('agent_l1', 0, ['internal']);
  const ctx = staffCtx(outsider);
  await expect(mediaStatus(ctx, { mediaId })).rejects.toMatchObject({
    code: 'not_found',
  });
  expect((await listMedia(ctx)).map((row) => row.mediaId)).not.toContain(mediaId);
  expect((await staffMediaFileResponse(ctx, { mediaId })).status).toBe(404);
  // Поставить чужой снимок в свою статью нельзя: код и база.
  const own = await createDraftArticle(ctx, {
    summary: 'Ответ в одном предложении.',
    locale: 'ru',
    title: 'Свой текст',
    audience: 'clients',
    moduleId,
    doc: { version: 1, blocks: [p('Текст')] },
  });
  const state = await solutionEditorState(ctx, { number: own.number });
  await expect(
    saveSolutionDraft(ctx, {
      number: own.number,
      locale: 'ru',
      versionId: state!.current.versionId,
      revision: state!.current.revision,
      title: 'Свой текст',
      doc: withImage(mediaId),
    }),
  ).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(rows(outsider.actor, `update hdk_article_versions set doc = $2 where version_id = $1`, [state!.current.versionId, JSON.stringify(withImage(mediaId))])).rejects.toMatchObject({
    code: '42501',
  });
  // Автор с доступом к обоим пространствам вставил снимок в статью для клиентов: теперь он виден и через неё.
  await article(mediaId);
  expect(await mediaStatus(ctx, { mediaId })).toMatchObject({
    status: 'clean',
  });
  expect((await listMedia(ctx)).find((row) => row.mediaId === mediaId)).toMatchObject({ articles: 1, canEdit: false, canDelete: false });
});

test('duplicate by sha256 is reused only among visible images', async () => {
  const seed = 200;
  const { mediaId } = await upload(staffCtx(f.l1), {
    spaceCode: 'internal',
    seed,
    sha: true,
  });
  const outsider = staffCtx(await member('agent_l1', 0, ['internal']));
  // Снимок закрытого пространства не находится по хешу: новая строка, существование чужого снимка не выдаётся.
  const own = await upload(outsider, { spaceCode: 'clients', seed, sha: true });
  expect(own.reused).toBe(false);
  expect(own.mediaId).not.toBe(mediaId);
  // Видимый ему снимок находится.
  expect(await upload(outsider, { spaceCode: 'clients', seed, sha: true })).toMatchObject({ mediaId: own.mediaId, reused: true });
});

test('upload over 5 MB is refused by the signed url and by the database', async () => {
  await expect(
    presignMedia(staffCtx(f.l1), {
      spaceCode: 'clients',
      fileName: 'big.png',
      mime: 'image/png',
      size: 5 * 1024 * 1024 + 1,
    }),
  ).rejects.toMatchObject({ code: 'file_too_large' });
  await expect(
    presignMedia(staffCtx(f.l1), {
      spaceCode: 'clients',
      fileName: 'a.svg',
      mime: 'image/svg+xml',
      size: 10,
    }),
  ).rejects.toMatchObject({ code: 'invalid_input' });
  const ok = await presignMedia(staffCtx(f.l1), {
    spaceCode: 'clients',
    fileName: 'max.png',
    mime: 'image/png',
    size: 5 * 1024 * 1024,
  });
  // Подписанная ссылка несёт объявленный тип и размер: хранилище не примет больше.
  expect(storage.presigned.at(-1)).toEqual({
    key: `quarantine/kb/${ok.mediaId}`,
    mime: 'image/png',
    size: 5 * 1024 * 1024,
  });
  const space = (await pools.root.query(`select space_id from hdk_spaces where code = 'clients'`)).rows[0].space_id;
  await expect(rows(f.l1.actor, `insert into hdk_media (space_id, storage_key, file_name, mime, size) values ($1, 'quarantine/kb/x', 'b.png', 'image/png', 5242881)`, [space])).rejects.toMatchObject({
    code: '23514',
  });
  // Загрузка сразу "чистой" и в чужое пространство без уровня автора закрыты базой.
  await expect(
    rows(f.l1.actor, `insert into hdk_media (space_id, storage_key, file_name, mime, size, scan_status) values ($1, 'quarantine/kb/y', 'b.png', 'image/png', 10, 'clean')`, [space]),
  ).rejects.toMatchObject({ code: '42501' });
  // product с K2 автор "Для клиентов" (ТЗ 18.5, решение 0211): без уровня автора он во "Внутреннем".
  const product = await staffWithRole('product');
  const internal = (await pools.root.query(`select space_id from hdk_spaces where code = 'internal'`)).rows[0].space_id;
  await expect(
    presignMedia(staffCtx(product), {
      spaceCode: 'internal',
      fileName: 'p.png',
      mime: 'image/png',
      size: 10,
    }),
  ).rejects.toMatchObject({ code: 'forbidden' });
  await expect(rows(product.actor, `insert into hdk_media (space_id, storage_key, file_name, mime, size) values ($1, 'quarantine/kb/z', 'b.png', 'image/png', 10)`, [internal])).rejects.toMatchObject({
    code: '42501',
  });
});

test('alt per language reaches the client copy in its language', async () => {
  const { mediaId } = await upload();
  await saveMediaMeta(staffCtx(f.l1), {
    mediaId,
    alt: {
      ru: 'Окно склада с остатком',
      uz: 'Ombor oynasi',
      en: 'Warehouse window',
    },
    productVersion: '5.12.3',
  });
  expect(await media(mediaId)).toMatchObject({
    alt: {
      ru: 'Окно склада с остатком',
      uz: 'Ombor oynasi',
      en: 'Warehouse window',
    },
    product_version: '5.12.3',
  });
  expect((await audit('kb.media_saved')).map((r) => r.diff)).toEqual([
    {
      locales: ['en', 'ru', 'uz'],
      productVersion: '5.12.3',
      from: { locales: [], productVersion: null },
    },
  ]);
  const a = await article(mediaId);
  expect(await publish(a.number)).toMatchObject({ status: 'published' });
  const read = await readPublishedSolution(await clientCtx(f.aUser), {
    number: a.number,
    locale: 'ru',
  });
  expect(JSON.stringify(read!.doc)).toContain('"alt":"Окно склада с остатком"');
  // Версия документа описания не получила: подставляет только копия.
  expect(JSON.stringify((await pools.root.query(`select doc from hdk_article_versions where article_id = $1`, [a.articleId])).rows[0].doc)).not.toContain('Окно склада');
  // Неверное описание и версия Smartup отклоняются; читатель (уровень 1) описание не правит.
  await expect(
    saveMediaMeta(staffCtx(f.l1), {
      mediaId,
      alt: { ru: 'x'.repeat(301) },
      productVersion: '',
    }),
  ).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveMediaMeta(staffCtx(f.l1), { mediaId, alt: {}, productVersion: 'пять' })).rejects.toMatchObject({ code: 'invalid_input' });
  // Читатель пространства изображения (личный уровень 1; product там с K2 автор, решение 0211) описание не меняет.
  const reader = await staffWithRole('product');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 1 from hdk_spaces where code = 'clients'`, [reader.userId]);
  await expect(
    saveMediaMeta(staffCtx(reader), {
      mediaId,
      alt: {},
      productVersion: '',
    }),
  ).rejects.toMatchObject({ code: 'forbidden' });
  // Ключ хранилища, итог проверки и аудиторию сотрудник не меняет даже напрямую.
  await expect(rows(f.l1.actor, `update hdk_media set storage_key = 'files/kb/media/other' where media_id = $1`, [mediaId])).rejects.toMatchObject({ code: '42501' });
  await expect(rows(f.l1.actor, `update hdk_media set audience = 'public' where media_id = $1`, [mediaId])).rejects.toMatchObject({ code: '42501' });
});

test('public or clients article with an image without alt is not ready', async () => {
  const { mediaId } = await upload();
  const a = await article(mediaId);
  expect(await publish(a.number)).toMatchObject({
    status: 'not_ready',
    readiness: { ready: false, items: { mediaAlt: false } },
  });
  // Внутренней статье описание не обязательно.
  const internal = await article(mediaId, { audience: 'internal' });
  expect(await publish(internal.number)).toMatchObject({ status: 'published' });
  // Своё описание в документе тоже годится.
  const state = await solutionEditorState(staffCtx(f.l1), { number: a.number });
  const doc = {
    version: 1 as const,
    blocks: [
      p('Остаток не списывается при проведении заказа'),
      {
        type: 'step' as const,
        attrs: { id: newId() },
        content: [p('Откройте Склад'), image(mediaId, 'Склад')],
      },
    ],
  };
  await saveSolutionDraft(staffCtx(f.l1), {
    number: a.number,
    locale: 'ru',
    versionId: state!.current.versionId,
    revision: state!.current.revision,
    title: 'Остаток не списывается',
    doc,
  });
  expect(await publish(a.number)).toMatchObject({ status: 'published' });
});

test('media audience is the widest published usage and narrows after archive', async () => {
  const { mediaId } = await upload();
  await saveMediaMeta(staffCtx(f.l1), {
    mediaId,
    alt: { ru: 'Снимок склада' },
    productVersion: '',
  });
  const clients = await article(mediaId);
  const internal = await article(mediaId, { audience: 'internal' });
  expect((await media(mediaId)).audience).toBeNull();
  expect(await publish(internal.number)).toMatchObject({ status: 'published' });
  expect((await media(mediaId)).audience).toBe('internal');
  expect(await publish(clients.number)).toMatchObject({ status: 'published' });
  expect((await media(mediaId)).audience).toBe('clients');
  await archiveSolution(await l2(), { number: clients.number });
  expect((await media(mediaId)).audience).toBe('internal');
  await archiveSolution(await l2(), { number: internal.number });
  expect((await media(mediaId)).audience).toBeNull();
});

test('client gets the file only if it is in file_ids of a copy visible to them', async () => {
  const published = await upload();
  const internalOnly = await upload();
  const draftOnly = await upload();
  for (const id of [published.mediaId, internalOnly.mediaId])
    await saveMediaMeta(staffCtx(f.l1), {
      mediaId: id,
      alt: { ru: 'Снимок' },
      productVersion: '',
    });
  const a = await article(published.mediaId);
  const b = await article(internalOnly.mediaId, { audience: 'internal' });
  expect(await publish(a.number)).toMatchObject({ status: 'published' });
  expect(await publish(b.number)).toMatchObject({ status: 'published' });
  // Новый черновик статьи a с другим снимком: копия прежняя, файла черновика клиенту нет.
  const state = await solutionEditorState(staffCtx(f.l1), { number: a.number });
  await saveSolutionDraft(staffCtx(f.l1), {
    number: a.number,
    locale: 'ru',
    versionId: state!.current.versionId,
    revision: state!.current.revision,
    title: 'Черновик',
    doc: withImage(draftOnly.mediaId),
  });
  const client = await clientCtx(f.aUser);
  const ok = await clientSolutionFileResponse(client, {
    ref: String(a.number),
    fileId: published.mediaId,
  });
  expect(ok.status).toBe(200);
  expect(new Uint8Array(await ok.arrayBuffer())).toEqual(published.bytes);
  expect(
    (
      await clientSolutionFileResponse(client, {
        ref: String(b.number),
        fileId: internalOnly.mediaId,
      })
    ).status,
  ).toBe(404);
  expect(
    (
      await clientSolutionFileResponse(client, {
        ref: String(a.number),
        fileId: draftOnly.mediaId,
      })
    ).status,
  ).toBe(404);
  // Снимок статьи b по адресу статьи a тоже не отдаётся; без входа 401.
  expect(
    (
      await clientSolutionFileResponse(client, {
        ref: String(a.number),
        fileId: internalOnly.mediaId,
      })
    ).status,
  ).toBe(404);
  expect(
    (
      await clientSolutionFileResponse(null, {
        ref: String(a.number),
        fileId: published.mediaId,
      })
    ).status,
  ).toBe(401);
});

test('image in use cannot be deleted', async () => {
  const used = await upload();
  await article(used.mediaId);
  await expect(deleteMedia(staffCtx(f.l1), { mediaId: used.mediaId })).rejects.toMatchObject({ code: 'conflict' });
  // Прямой запрос управляющего тоже: база держит использование.
  const admin = await staffWithRole('admin');
  await expect(rows(admin.actor, `delete from hdk_media where media_id = $1`, [used.mediaId])).rejects.toMatchObject({ code: '23503' });
  // Неиспользованное удаляет загрузивший, но не другой автор; управляющий удаляет любое.
  const mine = await upload();
  const otherAuthor = staffCtx(await staffWithRole('agent_l1'));
  await expect(deleteMedia(otherAuthor, { mediaId: mine.mediaId })).rejects.toMatchObject({ code: 'forbidden' });
  expect(await rows(otherAuthor.actor, `delete from hdk_media where media_id = $1 returning media_id`, [mine.mediaId])).toEqual([]);
  await deleteMedia(staffCtx(f.l1), { mediaId: mine.mediaId });
  expect(await media(mine.mediaId)).toBeUndefined();
  expect(storage.objects.has(`files/kb/media/${mine.mediaId}`)).toBe(false);
  const another = await upload();
  await deleteMedia(staffCtx(admin), { mediaId: another.mediaId });
  expect((await audit('kb.media_deleted')).map((r) => r.object_id)).toEqual([mine.mediaId, another.mediaId]);
});

test('client, public and agent read zero rows of media and usages', async () => {
  const { mediaId } = await upload();
  await article(mediaId);
  const token = await seedAgentToken();
  for (const actor of [(await clientCtx(f.aUser)).actor, { type: 'public' } as const, token.actor]) {
    expect(await rows(actor, `select media_id from hdk_media`)).toEqual([]);
    expect(await rows(actor, `select media_id from hdk_media_usages`)).toEqual([]);
  }
});

test('a changed alt does not reach the published copy by a block rebuild, only by a new publication', async () => {
  // Описание фиксирует публикация версии (решение 0216, находка B2): пересборка копии блоком той же версией берёт
  // описание из опубликованной копии, правка в медиатеке ждёт новой публикации статьи.
  const { mediaId } = await upload();
  await saveMediaMeta(staffCtx(f.l1), { mediaId, alt: { ru: 'Старое описание' }, productVersion: '' });
  const { blockId } = await createBlock(staffCtx(f.l1), { spaceCode: 'clients', name: 'Предупреждение склада', audience: 'clients', locale: 'ru' });
  const blockDoc = (text: string) => ({ version: 1 as const, blocks: [{ type: 'callout' as const, attrs: { id: 'calloutmedia', tone: 'warning' as const }, content: [p(text)] }] });
  await saveBlockDraft(staffCtx(f.l1), { blockId, locale: 'ru', doc: blockDoc('Сначала закройте смену') });
  await publishBlock(await l2(), { blockId, locale: 'ru' });
  const doc = { ...withImage(mediaId), blocks: [...withImage(mediaId).blocks, { type: 'reusableBlock' as const, attrs: { id: newId(), blockId } }] };
  const a = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Остаток и смена', audience: 'clients', moduleId, doc });
  expect(await publish(a.number)).toMatchObject({ status: 'published' });
  const copy = () => pools.root.query(`select doc::text as doc from hdk_published where article_id = $1`, [a.articleId]).then((r) => r.rows[0].doc as string);
  await saveMediaMeta(staffCtx(f.l1), { mediaId, alt: { ru: 'Новое описание' }, productVersion: '' });
  expect(await copy()).toContain('Старое описание');
  await saveBlockDraft(staffCtx(f.l1), { blockId, locale: 'ru', doc: blockDoc('Сначала закройте смену и обмен') });
  expect(await publishBlock(await l2(), { blockId, locale: 'ru' })).toMatchObject({ copies: 1 });
  expect(await copy()).toContain('и обмен');
  expect(await copy()).toContain('Старое описание');
  expect(await copy()).not.toContain('Новое описание');
  // Новая публикация статьи берёт описание медиатеки.
  const state = await solutionEditorState(staffCtx(f.l1), { number: a.number });
  await saveSolutionDraft(staffCtx(f.l1), { number: a.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, title: 'Остаток и смена', doc });
  expect(await publish(a.number)).toMatchObject({ status: 'published' });
  expect(await copy()).toContain('Новое описание');
});

test('a public article with an image and a block keeps its copy through rebuild, urgent edit and archive', async () => {
  // Решение 0218 (находка B1): база сверяет публичную копию со сборкой из версии. Законные пути проходят: публикация с
  // описанием медиатеки, пересборка блоком с прежним описанием, срочная правка и архив.
  const author = await member('agent_l1');
  const care = await member('care');
  const { mediaId } = await upload(staffCtx(author), { spaceCode: 'help' });
  await saveMediaMeta(staffCtx(author), { mediaId, alt: { ru: 'Окно склада' }, productVersion: '' });
  const { blockId } = await createBlock(staffCtx(author), { spaceCode: 'help', name: 'Касса', audience: 'clients', locale: 'ru' });
  await pools.root.query(`update hdk_reusable_blocks set audience = 'public' where block_id = $1`, [blockId]);
  const blockDoc = (text: string) => ({ version: 1 as const, blocks: [{ type: 'callout' as const, attrs: { id: 'calloutpub1', tone: 'warning' as const }, content: [p(text)] }] });
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Сначала закройте смену') });
  const doc = { ...withImage(mediaId), blocks: [...withImage(mediaId).blocks, { type: 'reusableBlock' as const, attrs: { id: newId(), blockId } }] };
  const d = await createDraftArticle(staffCtx(author), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Остаток и смена', audience: 'clients', moduleId, spaceCode: 'help', doc });
  // Блок с аудиторией public стоит в статье Справки: его текст проходит шаги правила до того, как статья откроется
  // всем (проверка W15, I1; решение 0228). Раньше заготовка публиковала блок одним сотрудником, пока он нигде не стоял.
  await approveBlock(blockId, author, await member('agent_l2', 3, ['help']), care);
  await publishBlock(staffCtx(care), { blockId, locale: 'ru' });
  await approve(author, d, d.versionId, { first: await member('agent_l2', 3, ['help']), final: care });
  expect(await publishAs(care, d, d.versionId, { makePublic: true })).toMatchObject({ status: 'published' });
  const copy = () => pools.root.query(`select audience, doc::text as doc, body_text from hdk_published where article_id = $1 and locale = 'ru'`, [d.articleId]).then((r) => r.rows[0]);
  expect(await copy()).toMatchObject({ audience: 'public' });
  expect((await copy()).doc).toContain('Окно склада');
  expect((await copy()).body_text).toContain('Сначала закройте смену');

  // Пересборка блоком той же версией: новый текст блока, описание прежнее.
  await saveMediaMeta(staffCtx(author), { mediaId, alt: { ru: 'Новое описание' }, productVersion: '' });
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: blockDoc('Сначала закройте смену и обмен') });
  // Блок уже стоит в публичной статье: его текст проходит шаги правила Справки (W15, строка A2.1; решение 0225).
  await approveBlock(blockId, author, await member('agent_l2', 3, ['help']), care);
  expect(await publishBlock(staffCtx(care), { blockId, locale: 'ru' })).toMatchObject({ copies: 1 });
  expect((await copy()).body_text).toContain('и обмен');
  expect((await copy()).doc).toContain('Окно склада');

  // Срочная правка публикующим: новая версия, описание медиатеки.
  const state = await solutionEditorState(staffCtx(care), { number: d.number });
  const saved = await saveSolutionDraft(staffCtx(care), { number: d.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, title: 'Остаток и смена: срочно', doc });
  if (saved.status !== 'saved') throw new Error('черновик не сохранён');
  expect(await publishAs(care, d, saved.versionId, { urgent: true, followUpReviewerId: (await member('agent_l1', 3, ['help'])).userId })).toMatchObject({ status: 'published' });
  expect(await copy()).toMatchObject({ audience: 'public' });
  expect((await copy()).doc).toContain('Новое описание');

  // Архив удаляет публичную копию (возврат из архива в Справке идёт через проверку, это обычная публикация).
  await archiveSolution(staffCtx(care), { number: d.number });
  expect(await copy()).toBeUndefined();
});

test('a staff insert with a foreign storage key is refused, delete removes only own keys', async () => {
  // Находка B2 второго прохода (решение 0218): ключ хранилища строки медиатеки задаёт база, удаление стирает только
  // ключи своего вида.
  const victimKey = 'files/ideas/org-1/victim-attachment';
  await storage.put(victimKey, new Uint8Array([1, 2, 3]), 'image/png');
  const space = (await pools.root.query(`select space_id from hdk_spaces where code = 'clients'`)).rows[0].space_id as string;
  for (const key of [victimKey, 'files/kb/media/00000000-0000-4000-8000-000000000000', 'quarantine/kb/other']) {
    await expect(rows(f.l1.actor, `insert into hdk_media (space_id, storage_key, file_name, mime, size) values ($1, $2, 'x.png', 'image/png', 3) returning media_id`, [space, key])).rejects.toMatchObject({
      code: '42501',
    });
  }
  // Строка с чужим ключом, записанная в обход (владельцем базы), не стирает чужой файл при удалении.
  await expect(pools.root.query(`insert into hdk_media (space_id, storage_key, file_name, mime, size, created_by) values ($1, $2, 'x.png', 'image/png', 3, $3)`, [space, victimKey, f.l1.userId])).rejects.toMatchObject({
    code: '23514',
  });
  const own = await upload();
  await deleteMedia(staffCtx(f.l1), { mediaId: own.mediaId });
  expect(storage.objects.has(`files/kb/media/${own.mediaId}`)).toBe(false);
  expect(storage.objects.has(victimKey)).toBe(true);
});

test('media alt loses direction overrides and is checked for personal data on publication', async () => {
  // Находка B5 второго прохода (решение 0218): описание медиатеки чистится той же функцией, что вставка, и попадает в
  // поиск персональных данных публикации для клиентов.
  const { mediaId } = await upload();
  await saveMediaMeta(staffCtx(f.l1), { mediaId, alt: { ru: 'Окно‮ скл​ада' }, productVersion: '' });
  expect((await media(mediaId)).alt).toEqual({ ru: 'Окно склада' });
  // База тоже не принимает знаки направления письма в описании.
  await expect(rows(f.l1.actor, `update hdk_media set alt = '{"ru": "a‮b"}' where media_id = $1`, [mediaId])).rejects.toMatchObject({ code: '23514' });
  await saveMediaMeta(staffCtx(f.l1), { mediaId, alt: { ru: 'Окно клиента +998 90 123-45-67' }, productVersion: '' });
  const a = await article(mediaId);
  const outcome = await publish(a.number);
  expect(outcome).toMatchObject({ status: 'not_ready' });
  expect((outcome as { findings: { kind: string }[] }).findings.map((x) => x.kind)).toContain('phone');
});
