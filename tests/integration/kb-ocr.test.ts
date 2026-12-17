import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { setLogSinkForTests } from '@/lib/log';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { createStubScanner } from '@/modules/hdc/antivirus/stub';
import { MemoryJobQueue, MemoryStorage, setJobQueueForTests, setScannerForTests, setStorageForTests } from '@/modules/hdc/testing';
import { runTranslationJob } from '@/modules/hdk/api/ai-jobs';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { sweepReplacedMedia } from '@/modules/hdk/api/files';
import { completeMedia, markMediaReplaced, mediaStatus, presignMedia, recognizeMediaJob, saveMediaMeta, scanMedia } from '@/modules/hdk/api/media';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { requestMachineTranslation } from '@/modules/hdk/api/translations';
import { setOcrEngineForTests } from '@/modules/hdk/ocr';
import { createStubOcrEngine } from '@/modules/hdk/ocr/stub';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools, system } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха K1, задача 8 (UX-W-18, K-T10 "Тест на примерах"; ТЗ 18.12, строка 4911; решение 0208): поиск персональных
// данных на снимке после антивируса. Движок заглушки берёт слова из файлов-спутников tests/fixtures/ocr; в базе только
// вид находки и прямоугольник. Снимок с находкой в статье для клиентов требует подтверждения при публикации; размытая
// замена это новое изображение через карантин, исходное без использований убирается через сутки. Ни снимок, ни
// распознанный текст в модель не уходят.

const DIR = join(process.cwd(), 'tests/fixtures/ocr');
const sample = (name: string) => new Uint8Array(readFileSync(join(DIR, `${name}.png`)));
let f: Fixture;
let storage: MemoryStorage;
let jobs: MemoryJobQueue;
let stub: StubAiClient;
let moduleId: string;
let serial = 0;
const newId = () => `oc${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({
  type: 'paragraph' as const,
  attrs: { id: newId() },
  content: [{ type: 'text' as const, text }],
});
const docWith = (fileId: string) => ({
  version: 1 as const,
  blocks: [
    p('Почта клиента не видна на снимке окна настроек'),
    {
      type: 'step' as const,
      attrs: { id: newId() },
      content: [p('Откройте окно настроек'), { type: 'image' as const, attrs: { id: newId(), fileId, alt: null } }],
    },
  ],
});

beforeEach(async () => {
  f = await seedTwoOrgs();
  storage = new MemoryStorage();
  setStorageForTests(storage);
  setScannerForTests(createStubScanner());
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  setOcrEngineForTests(createStubOcrEngine(DIR));
  stub = new StubAiClient();
  setAiClientForTests(stub);
  setLogSinkForTests(() => undefined);
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Настройки"}') returning module_id`, [`oc-${Date.now()}-${Math.random()}`])).rows[0]
    .module_id as string;
  await pools.root.query(`delete from hdc_settings where code like 'ai.%' or code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('ai.enabled', 'true'::jsonb), ('kb.allowed_domains', '["smartup.uz"]'::jsonb)`);
});
afterEach(() => {
  setStorageForTests(null);
  setScannerForTests(null);
  setJobQueueForTests(null);
  setOcrEngineForTests(undefined);
  setAiClientForTests();
  setLogSinkForTests(null);
});

/** Снимок через медиатеку до "чист" и поиска персональных данных. */
async function shot(name: string, ctx = staffCtx(f.l1)) {
  const bytes = sample(name);
  const presigned = await presignMedia(ctx, {
    spaceCode: 'clients',
    fileName: `${name}.png`,
    mime: 'image/png',
    size: bytes.byteLength,
  });
  if (presigned.reused) throw new Error('повтор не ожидался');
  await storage.put(`quarantine/kb/${presigned.mediaId}`, bytes, 'image/png');
  await completeMedia(ctx, { mediaId: presigned.mediaId });
  expect(await scanMedia(system, presigned.mediaId)).toBe('clean');
  return presigned.mediaId;
}

test('screenshot with a phone gets status found after scan', async () => {
  const id = await shot('phone');
  // Проверку ставит "чист", а не загрузка.
  expect(jobs.sent).toContainEqual({ name: 'kb.ocr', data: { mediaId: id } });
  expect(await mediaStatus(staffCtx(f.l1), { mediaId: id })).toMatchObject({
    status: 'clean',
    ocrStatus: 'pending',
    findings: [],
  });
  expect(await recognizeMediaJob(system, id)).toBe('found');
  expect(await mediaStatus(staffCtx(f.l1), { mediaId: id })).toEqual({
    status: 'clean',
    ocrStatus: 'found',
    findings: [{ kind: 'phone', box: { x: 0.4, y: 0.2, w: 0.3, h: 0.08 } }],
  });
  // В базе нет распознанного текста.
  const row = (await pools.root.query(`select to_jsonb(m)::text as row from hdk_media m where media_id = $1`, [id])).rows[0].row as string;
  // Ищется слово снимка "+998" целиком: три цифры 998 встречаются в случайной сумме sha256 и в идентификаторе
  // снимка, и проверка падала раз в несколько прогонов (план AU2, И3-4).
  expect(row).not.toMatch(/\+998|123-45-67|Телефон/);
  // Чистый снимок и выключенный движок.
  const clean = await shot('clean');
  expect(await recognizeMediaJob(system, clean)).toBe('clean');
  setOcrEngineForTests(null);
  const off = await shot('email');
  expect(await recognizeMediaJob(system, off)).toBe('skipped');
  // Повтор задачи ничего не меняет; сотрудник итог не пишет.
  expect(await recognizeMediaJob(system, id)).toBe('found');
  await expect(recognizeMediaJob({ type: 'staff' } as never, id)).rejects.toMatchObject({ code: 'forbidden' });
});

test('public or clients article with an unreviewed finding needs confirmation to publish', async () => {
  const id = await shot('email');
  await recognizeMediaJob(system, id);
  await saveMediaMeta(staffCtx(f.l1), {
    mediaId: id,
    alt: { ru: 'Окно настроек' },
    productVersion: '',
  });
  const a = await createDraftArticle(staffCtx(f.l1), {
    summary: 'Ответ в одном предложении.',
    locale: 'ru',
    title: 'Почта в настройках',
    audience: 'clients',
    moduleId,
    doc: docWith(id),
  });
  const state = await solutionEditorState(staffCtx(f.l1), { number: a.number });
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  const input = {
    number: a.number,
    locale: 'ru',
    versionId: state!.current.versionId,
    revision: state!.current.revision,
  };
  expect(await publishSolution(l2, { ...input, confirmFindings: false })).toMatchObject({
    status: 'not_ready',
    readiness: { ready: true, needsConfirm: true, items: { mediaPii: false } },
  });
  expect(await publishSolution(l2, { ...input, confirmFindings: true })).toMatchObject({ status: 'published' });
  // Внутренней статье подтверждение не нужно.
  const internal = await createDraftArticle(staffCtx(f.l1), {
    summary: 'Ответ в одном предложении.',
    locale: 'ru',
    title: 'Почта в настройках, для своих',
    audience: 'internal',
    moduleId,
    doc: docWith(id),
  });
  const inner = await solutionEditorState(staffCtx(f.l1), {
    number: internal.number,
  });
  expect(
    await publishSolution(l2, {
      number: internal.number,
      locale: 'ru',
      versionId: inner!.current.versionId,
      revision: inner!.current.revision,
      confirmFindings: false,
    }),
  ).toMatchObject({ status: 'published' });
});

test('blurred replacement is a new media row through quarantine and the original without usages is removed after 24 hours', async () => {
  const original = await shot('pinfl');
  await recognizeMediaJob(system, original);
  // Размытая копия загружается обычной загрузкой (карантин и антивирус) и заменяет снимок.
  const blurred = await shot('clean');
  await recognizeMediaJob(system, blurred);
  await markMediaReplaced(staffCtx(f.l1), {
    mediaId: original,
    replacementId: blurred,
  });
  const audit = await pools.root.query(`select object_id, diff from hdc_audit_log where action = 'kb.ocr_blurred'`);
  expect(audit.rows).toEqual([{ object_id: original, diff: { from: original, to: blurred, findings: 1 } }]);
  // Чужая замена и замена непроверенным изображением не принимаются.
  const other = await shot('inn', staffCtx(await staffWithRole('agent_l1')));
  await expect(
    markMediaReplaced(staffCtx(f.l1), {
      mediaId: blurred,
      replacementId: other,
    }),
  ).rejects.toMatchObject({ code: 'invalid_input' });
  // Снимок, заменённый в статье, но ещё используемый, уборка не трогает.
  const used = await shot('phone');
  await recognizeMediaJob(system, used);
  await createDraftArticle(staffCtx(f.l1), {
    summary: 'Ответ в одном предложении.',
    locale: 'ru',
    title: 'Телефон в окне',
    audience: 'internal',
    moduleId,
    doc: docWith(used),
  });
  const usedBlur = await shot('email');
  await markMediaReplaced(staffCtx(f.l1), {
    mediaId: used,
    replacementId: usedBlur,
  });
  // Через сутки: исходный без использований удалён вместе с файлом, остальные на месте.
  expect(await sweepReplacedMedia(system, new Date(Date.now() + 60_000))).toBe(0);
  expect(await sweepReplacedMedia(system, new Date(Date.now() + 25 * 60 * 60 * 1000))).toBe(1);
  const left = (await pools.root.query(`select media_id from hdk_media where media_id = any($1)`, [[original, blurred, used, usedBlur]])).rows.map((r) => r.media_id).sort();
  expect(left).toEqual([blurred, used, usedBlur].sort());
  expect(storage.objects.has(`files/kb/media/${original}`)).toBe(false);
  expect(storage.objects.has(`files/kb/media/${blurred}`)).toBe(true);
});

test('no image or recognised text is sent to the model stub', async () => {
  const id = await shot('email');
  await recognizeMediaJob(system, id);
  await saveMediaMeta(staffCtx(f.l1), {
    mediaId: id,
    alt: { ru: 'Окно настроек' },
    productVersion: '',
  });
  const a = await createDraftArticle(staffCtx(f.l1), {
    summary: 'Ответ в одном предложении.',
    locale: 'ru',
    title: 'Почта в настройках',
    audience: 'clients',
    moduleId,
    doc: docWith(id),
  });
  const state = await solutionEditorState(staffCtx(f.l1), { number: a.number });
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  expect(
    await publishSolution(l2, {
      number: a.number,
      locale: 'ru',
      versionId: state!.current.versionId,
      revision: state!.current.revision,
      confirmFindings: true,
    }),
  ).toMatchObject({ status: 'published' });
  expect(
    await requestMachineTranslation(staffCtx(f.l1), {
      number: a.number,
      locale: 'uz',
    }),
  ).toBe('started');
  await runTranslationJob({ type: 'system', job: 'kb.translate' }, { articleId: a.articleId, locale: 'uz' });
  expect(stub.calls.length).toBeGreaterThanOrEqual(1);
  const bytes = Buffer.from(sample('email')).toString('base64').slice(0, 40);
  for (const call of stub.calls) {
    const sent = `${call.system}\n${call.data}`;
    // Распознанная почта, снимок (base64) и ключ хранилища в модель не уходят.
    expect(sent).not.toContain('bahor@example.uz');
    expect(sent).not.toContain(bytes);
    expect(sent).not.toContain('files/kb/');
  }
});

test('a colleague image cannot be marked replaced by another author, the sweep writes an audit row', async () => {
  // Находка B4 второго прохода (решение 0218): заменять снимок может загрузивший его или управляющий, как удалять.
  const colleague = staffCtx(await staffWithRole('agent_l1'));
  const victim = await shot('phone', colleague);
  const mine = await shot('clean');
  await expect(markMediaReplaced(staffCtx(f.l1), { mediaId: victim, replacementId: mine })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(asActor(pools.app, f.l1.actor, (c) => c.query(`update hdk_media set replaced_by = $2, replaced_on = now() where media_id = $1`, [victim, mine]))).rejects.toMatchObject({
    code: '42501',
  });
  expect(await sweepReplacedMedia(system, new Date(Date.now() + 25 * 60 * 60 * 1000))).toBe(0);
  // Управляющий заменяет чужой снимок своим; уборка удаляет исходный и пишет журнал от системы.
  const admin = await staffWithRole('admin');
  const adminBlur = await shot('clean', staffCtx(admin));
  await markMediaReplaced(staffCtx(admin), { mediaId: victim, replacementId: adminBlur });
  expect(await sweepReplacedMedia(system, new Date(Date.now() + 25 * 60 * 60 * 1000))).toBe(1);
  const rows = (await pools.root.query(`select actor_type, object_id from hdc_audit_log where action = 'kb.media_deleted'`)).rows;
  expect(rows).toEqual([{ actor_type: 'system', object_id: victim }]);
});
