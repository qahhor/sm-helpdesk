import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import { logEvent } from '@/lib/log';
import { enqueueRequired, getStorage, type StaffContext, writeAudit } from '@/modules/hdc/api';
import { invisibleArticleLinksTx } from '../core/article-links';
import { createDraftTx } from '../core/articles';
import { requireLevel } from '../core/levels';
import { createMediaTx, duplicateMediaTx, mediaByIdTx } from '../core/media';
import { levelsTx, sectionsTx, spaceByCodeTx, spaceByIdTx, spacesTx, spaceTextsTx } from '../core/spaces';
import { docMeasures, DOC_IMAGES_MAX, DOC_TEXT_MAX_BYTES, stripInvisible } from '../doc-rules';
import { errorCodeOf, HdkError, pgCodeOf } from '../error';
import { FILE_MIMES, type FileMime, KB_LEVELS, MEDIA_MAX_BYTES, mediaQuarantineKey, mediaStorageKey, SPACE_CODE_PATTERN, TITLE_MAX } from '../pref';
import { importedDocument } from '../transfer/import-document';
import { importFailureCode } from '../transfer/errors';
import { parseTransferHtml, parseTransferInput, type ParsedTransferArticle } from '../transfer/input';
import type { TransferImageAsset } from '../transfer/model';
import { fetchImportResource, importSiteUrl, oldImportPath } from '../transfer/source-fetch';
import { readAllowedDomains } from './publish';

export const IMPORT_UPLOAD_LIMIT = 25 * 1024 * 1024;
export const IMPORT_URL_LIMIT = 20;
const IMPORT_PAGE_LIMIT = 2 * 1024 * 1024;
const SOURCE_REF_LIMIT = 2048;
const fileSources = ['notion', 'markdown', 'docx', 'openapi'] as const;
const common = { spaceCode: z.string().regex(SPACE_CODE_PATTERN), sectionId: z.uuid().optional(), locale: z.enum(LOCALES) };
const inputSchema = z.union([
  z.strictObject({
    ...common,
    source: z.enum(fileSources),
    filename: z.string().trim().max(255).min(1).refine((value) => !value.includes('\u0000')),
    bytes: z.instanceof(Uint8Array).refine((value) => value.byteLength > 0 && value.byteLength <= IMPORT_UPLOAD_LIMIT),
  }),
  z.strictObject({
    ...common,
    source: z.literal('site'),
    urls: z.array(z.string().trim().min(1).max(SOURCE_REF_LIMIT)).min(1).max(IMPORT_URL_LIMIT),
  }),
]);
const extensions = { notion: /\.zip$/i, markdown: /\.(?:md|markdown)$/i, docx: /\.docx$/i, openapi: /\.(?:json|ya?ml)$/i };

/** Вид материала по имени файла (план HDK3, А7); незнакомое расширение: null. */
export const importSourceOf = (filename: string): (typeof fileSources)[number] | null => fileSources.find((source) => extensions[source].test(filename.trim())) ?? null;

type ImportSource = (typeof fileSources)[number] | 'site';
type RunStatus = 'queued' | 'running' | 'completed' | 'partial' | 'failed';
type ItemStatus = 'created' | 'skipped' | 'failed';
type Counts = Record<ItemStatus, number>;
type RunInfo = { run_id: string; source: ImportSource; status: RunStatus; locale: Locale; counts: Counts; created_on: Date; space_code: string; retryable: boolean };
type RunWork = { source: ImportSource; space_id: string; section_id: string | null; locale: Locale; filename: string | null; upload: Buffer | null; urls: string[] | null };
type Item = { source_ref: string; title: string; status: ItemStatus; warnings: string[]; article_number: string | null };
type ImportLease = { runId: string; leaseId: string; spaceId: string };

/**
 * Аренда прогона потеряна: срок вышел или прогон забрал другой процесс (план HDK2, К18). Прогон останавливается сразу,
 * без загрузки остальных картинок: строку прогона ведёт новый владелец аренды.
 */
class ImportLeaseLost extends Error {
  constructor() {
    super('hdk: import lease lost');
    this.name = 'ImportLeaseLost';
  }
}
type Material = {
  key: string;
  title?: string;
  article?: ParsedTransferArticle;
  baseUrl?: URL;
  oldPath?: string;
  media?: Map<string, string>;
  status?: 'skipped' | 'failed';
  warnings: Set<string>;
};

function checkStaff(ctx: StaffContext) {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
}

function parseId(input: unknown) {
  const id = z.uuid().safeParse(input);
  if (!id.success) throw new HdkError('invalid_input');
  return id.data;
}

export async function kbImportSpaces(ctx: StaffContext) {
  checkStaff(ctx);
  return withActor(ctx.actor, async (tx) => {
    const [spaces, levels] = await Promise.all([spacesTx(tx), levelsTx(tx)]);
    const managed = spaces.filter((space) => (levels.get(space.spaceId) ?? 0) >= KB_LEVELS.manager);
    const texts = await spaceTextsTx(tx, managed.map((space) => space.spaceId));
    return managed.map(({ code, spaceId }) => ({ code, names: texts.get(spaceId)?.names ?? {} }));
  });
}

const reportColumns = sql`r.run_id, r.source, r.status, r.locale, r.counts, r.created_on, s.code as space_code,
  (r.status in ('queued', 'partial', 'failed') or (r.status = 'running' and r.lease_until <= now())) as retryable`;

export async function listKbImports(ctx: StaffContext) {
  checkStaff(ctx);
  return withActor(ctx.actor, async (tx) => (await tx.execute<RunInfo>(sql`
    select ${reportColumns} from hdk_import_runs r join hdk_spaces s using (space_id)
    order by r.created_on desc, r.run_id desc limit 30
  `)).rows);
}

export async function getKbImport(ctx: StaffContext, id: unknown) {
  checkStaff(ctx);
  const runId = parseId(id);
  return withActor(ctx.actor, async (tx) => {
    const { rows: [run] } = await tx.execute<RunInfo>(sql`
      select ${reportColumns} from hdk_import_runs r join hdk_spaces s using (space_id) where run_id = ${runId}::uuid
    `);
    if (!run) throw new HdkError('not_found');
    const { rows: items } = await tx.execute<Item>(sql`
      select i.source_ref, i.title, i.status, i.warnings || coalesce(media.warnings, '[]'::jsonb) as warnings, a.number::text as article_number
      from hdk_import_items i left join hdk_articles a using (article_id)
      left join lateral (
        select jsonb_agg(distinct (case when m.scan_status = 'pending' then 'image_pending:' else 'image_rejected:' end) || m.file_name) as warnings
        from hdk_media_usages u join hdk_article_versions v using (version_id) join hdk_media m using (media_id)
        where u.article_id = i.article_id and v.number = 1 and m.scan_status <> 'clean'
      ) media on true
      where run_id = ${runId}::uuid order by i.source_ref
    `);
    return { ...run, items };
  });
}

export async function startKbImport(ctx: StaffContext, input: unknown): Promise<string> {
  checkStaff(ctx);
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const data = parsed.data;
  const payload = data.source === 'site' ? null : data;
  if (payload && !extensions[payload.source].test(payload.filename)) throw new HdkError('invalid_input');
  const domains = data.source === 'site' ? await readAllowedDomains() : [];
  let urls: string[] | null = null;
  if (data.source === 'site') {
    try {
      urls = [...new Set(data.urls.map((url) => importSiteUrl(url).href))];
    } catch {
      throw new HdkError('invalid_input');
    }
    if (domains.length === 0) throw new HdkError('invalid_input');
  }
  return withActor(ctx.actor, async (tx) => {
    const space = await spaceByCodeTx(tx, data.spaceCode);
    if (!space) throw new HdkError('not_found');
    await requireLevel(tx, space.spaceId, KB_LEVELS.manager);
    // Раздел другой базы или неизвестный: неверный ввод; тот же отказ даёт ключ hdk_import_runs_f2.
    if (data.sectionId && !(await sectionsTx(tx, space.spaceId)).some((section) => section.sectionId === data.sectionId)) throw new HdkError('invalid_input');
    const result = await tx.execute<{ run_id: string }>(sql`
      insert into hdk_import_runs (space_id, section_id, source, locale, filename, upload, urls)
      values (${space.spaceId}::uuid, ${data.sectionId ?? null}::uuid, ${data.source}, ${data.locale}, ${payload?.filename ?? null},
        ${payload ? Buffer.from(payload.bytes) : null}::bytea, ${urls ? JSON.stringify(urls) : null}::jsonb)
      returning run_id
    `);
    const runId = result.rows[0]!.run_id;
    await writeAudit(tx, { action: 'kb.import_requested', objectType: 'kb_import', objectId: runId, diff: { source: data.source, spaceCode: data.spaceCode, locale: data.locale, ...(data.sectionId ? { sectionId: data.sectionId } : {}) } });
    return runId;
  });
}

async function claimImport(ctx: StaffContext, runId: string, leaseId: string): Promise<RunWork | null> {
  return withActor(ctx.actor, async (tx) => {
    const { rows: [run] } = await tx.execute<RunWork>(sql`
      update hdk_import_runs set status = 'running', lease_id = ${leaseId}::uuid, lease_until = now() + interval '3 minutes'
      where run_id = ${runId}::uuid and (status in ('queued', 'failed', 'partial') or (status = 'running' and lease_until <= now()))
      returning source, space_id, section_id, locale, filename, upload, urls
    `);
    if (!run) {
      const result = await tx.execute(sql`select 1 from hdk_import_runs where run_id = ${runId}::uuid`);
      if (!result.rows.length) throw new HdkError('not_found');
      return null;
    }
    await writeAudit(tx, { action: 'kb.import_started', objectType: 'kb_import', objectId: runId });
    return run;
  });
}

async function writeItem(tx: Tx, runId: string, material: Material, status: ItemStatus, articleId?: string) {
  const warnings = [...material.warnings].slice(0, 100).map((warning) => stripInvisible(warning).slice(0, 300));
  const result = await tx.execute(sql`
    insert into hdk_import_items (run_id, source_ref, title, status, warnings, article_id, old_path)
    values (${runId}::uuid, ${material.key}, ${material.title ?? ''}, ${status}, ${JSON.stringify(warnings)}::jsonb,
      ${articleId ?? null}::uuid, ${articleId ? (material.oldPath ?? null) : null})
    on conflict (run_id, source_ref) do update
    set title = excluded.title, status = excluded.status, warnings = excluded.warnings, article_id = excluded.article_id, old_path = excluded.old_path
    where hdk_import_items.status <> 'created' returning 1
  `);
  if (result.rows.length) await writeAudit(tx, {
    action: 'kb.import_item_processed', objectType: 'kb_import_item', objectId: articleId ?? runId,
    diff: { runId, status, warningCount: warnings.length },
  });
}

const fail = (key: string, warning: string): Material => ({ key, status: 'failed', warnings: new Set([warning]) });
const skip = (key: string, warning: string): Material => ({ key, status: 'skipped', warnings: new Set([warning]) });
const siteDecoder = new TextDecoder('utf-8', { fatal: true });

async function sourceMaterials(run: RunWork, domains: string[], done: ReadonlySet<string>, signal: AbortSignal) {
  if (run.source !== 'site') {
    try {
      const parsed = await parseTransferInput({ filename: run.filename!, bytes: run.upload!, locale: run.locale });
      return parsed.length ? parsed.map((article) => ({ key: article.sourceKey, article, warnings: new Set(article.warnings) })) : [skip(run.filename!, 'nothing_imported')];
    } catch (error) {
      return [skip(run.filename!, importFailureCode(error))];
    }
  }
  const materials: Material[] = [];
  for (const key of run.urls ?? []) {
    if (done.has(key)) continue;
    try {
      const url = importSiteUrl(key);
      const page = await fetchImportResource(url, domains, { maxBytes: IMPORT_PAGE_LIMIT, mimeTypes: ['text/html', 'application/xhtml+xml'], signal });
      const article = parseTransferHtml(siteDecoder.decode(page.bytes), key);
      const oldPath = oldImportPath(url);
      materials.push({ key, article, baseUrl: page.url, ...(oldPath ? { oldPath } : {}), warnings: new Set([...article.warnings, ...(oldPath ? [] : ['redirect_path_unavailable'])]) });
    } catch {
      materials.push(fail(key, 'source_unavailable'));
    }
  }
  return materials;
}

async function stageImage(ctx: StaffContext, lease: ImportLease, asset: TransferImageAsset, mime: FileMime, sha256: string) {
  const { spaceId, runId, leaseId } = lease;
  const fingerprint = `${sha256}:${mime}`;
  const result = await withActor(ctx.actor, async (tx) => {
    await requireLevel(tx, spaceId, KB_LEVELS.manager);
    const { rows: [lock] } = await tx.execute<{ media_id: string | null; stored: boolean }>(sql`
      select media_refs->(${fingerprint}::text)->>'id' as media_id,
        coalesce((media_refs->(${fingerprint}::text)->>'stored')::boolean, false) as stored
      from hdk_import_runs
      where run_id = ${runId}::uuid and lease_id = ${leaseId}::uuid and lease_until > now() for update
    `);
    if (!lock) throw new HdkError('conflict');
    const previous = lock.media_id ? await mediaByIdTx(tx, lock.media_id) : null;
    // Обход может отвергнуть пустой карантин после сбоя записи. Реальный результат проверки файла сохраняем.
    if (previous && (previous.scanStatus !== 'rejected' || lock.stored)) {
      return { id: previous.mediaId, pending: previous.scanStatus === 'pending', stored: lock.stored };
    }
    const info = { mime, size: asset.bytes.byteLength, sha256 };
    const duplicate = await duplicateMediaTx(tx, info);
    if (duplicate) return { id: duplicate, pending: false, stored: true };
    const id = await createMediaTx(tx, spaceId, { ...info, fileName: stripInvisible(asset.filename).replace(/[\\/]/g, '_').slice(0, 255) || 'image' });
    await tx.execute(sql`
      update hdk_import_runs set media_refs = media_refs || jsonb_build_object(${fingerprint}::text, jsonb_build_object('id', ${id}::text, 'stored', false))
      where run_id = ${runId}::uuid
    `);
    await writeAudit(tx, { action: 'kb.media_imported', objectType: 'kb_media', objectId: id });
    return { id, pending: true, stored: false };
  });
  if (result.pending) {
    const storage = getStorage();
    const key = mediaQuarantineKey(result.id);
    if (!(await storage.head(key)) && !(await storage.head(mediaStorageKey(result.id)))) {
      await storage.put(key, asset.bytes, mime);
    }
    if (!result.stored) {
      const stored = await withActor(ctx.actor, (tx) => tx.execute(sql`
        update hdk_import_runs set media_refs = jsonb_set(media_refs, array[${fingerprint}::text, 'stored'], 'true'::jsonb)
        where run_id = ${runId}::uuid and lease_id = ${leaseId}::uuid and lease_until > now()
          and media_refs->(${fingerprint}::text)->>'id' = ${result.id} returning 1
      `));
      if (!stored.rows.length) throw new HdkError('conflict');
    }
    await enqueueRequired('kb.scan', { fileId: result.id });
  }
  return result.id;
}

async function prepareMaterials(ctx: StaffContext, lease: ImportLease, materials: Material[], domains: string[], done: ReadonlySet<string>, signal: AbortSignal) {
  const seen = new Set(done);
  const mediaIds = new Map<string, string>();
  const prepared: Material[] = [];
  for (const material of materials) {
    if (seen.has(material.key)) continue;
    seen.add(material.key);
    const article = material.article;
    if (material.key.length > SOURCE_REF_LIMIT || !material.key || material.key.includes('\u0000')) {
      prepared.push(fail(`invalid-${createHash('sha256').update(material.key).digest('hex')}`, 'file_invalid'));
      continue;
    }
    prepared.push(material);
    if (!article) continue;
    material.title = stripInvisible(article.title).trim().slice(0, TITLE_MAX);
    const measures = docMeasures(article.document);
    if (measures.textBytes > DOC_TEXT_MAX_BYTES || measures.images > DOC_IMAGES_MAX || !material.title || !article.document.blocks.length) {
      material.status = 'skipped';
      material.warnings.add('document_limit_or_empty');
      continue;
    }
    material.media = new Map();
    for (const [key, image] of Object.entries(article.images).slice(0, DOC_IMAGES_MAX)) {
      let asset: TransferImageAsset;
      let mime: FileMime;
      try {
        signal.throwIfAborted();
        if ('src' in image) {
          if (!material.baseUrl) throw new Error('image_missing');
          const url = importSiteUrl(image.src, material.baseUrl.href);
          const remote = await fetchImportResource(url, domains, { maxBytes: MEDIA_MAX_BYTES, mimeTypes: FILE_MIMES, signal });
          asset = { bytes: remote.bytes, mediaType: remote.mime, filename: remote.url.pathname.split('/').pop() || 'image' };
        } else asset = image;
        mime = z.enum(FILE_MIMES).parse(asset.mediaType);
        if (!asset.bytes.byteLength || asset.bytes.byteLength > MEDIA_MAX_BYTES) throw new Error('image_invalid');
      } catch {
        const name = 'src' in image ? image.src.split(/[?#]/, 1)[0]?.slice(0, 180) : image.filename;
        material.warnings.add(name ? `image_unavailable:${name}` : 'image_unavailable');
        continue;
      }
      const sha256 = createHash('sha256').update(asset.bytes).digest('hex');
      const fingerprint = `${sha256}:${mime}`;
      try {
        let id = mediaIds.get(fingerprint);
        if (!id) {
          id = await stageImage(ctx, lease, asset, mime, sha256);
          mediaIds.set(fingerprint, id);
        }
        material.media.set(key, id);
      } catch (error) {
        // Аренда потеряна (conflict) или права управляющего сняты (forbidden): остальные картинки не грузятся.
        if (error instanceof HdkError && error.code === 'conflict') throw new ImportLeaseLost();
        if (error instanceof HdkError && error.code === 'forbidden') throw error;
        material.status = 'failed';
        material.warnings.add(`image_import_failed:${asset.filename}`);
        break;
      }
    }
  }
  return prepared;
}

async function applyMaterials(tx: Tx, ctx: StaffContext, run: RunWork, runId: string, materials: Material[], domains: string[], existing: Map<string, number>) {
  const space = await spaceByIdTx(tx, run.space_id);
  if (!space) throw new HdkError('not_found');
  await requireLevel(tx, space.spaceId, KB_LEVELS.manager);
  const drafts: { material: Material; articleId: string; versionId: string }[] = [];
  // Сначала выделяем номера всех новых статей. Затем восстанавливаем ссылки в обе стороны в той же транзакции.
  const deferredLinks = new Map<string, number>();
  for (const material of materials) {
    if (material.status) {
      await writeItem(tx, runId, material, material.status);
      continue;
    }
    const article = material.article!;
    const doc = importedDocument({
      document: article.document, sourceKey: material.key, baseUrl: material.baseUrl, media: material.media!, targets: deferredLinks, domains,
      // Импорт создаёт инструкцию: шаги из первого нумерованного списка (приёмка KA, решение владельца в 0260).
      steps: true,
    });
    if (!doc?.blocks.length) {
      material.warnings.add('document_limit_or_empty');
      await writeItem(tx, runId, material, 'skipped');
      continue;
    }
    let draft: Awaited<ReturnType<typeof createDraftTx>>;
    try {
      draft = await tx.transaction((point) => createDraftTx(point, {
        locale: run.locale,
        title: material.title!,
        audience: space.maxAudience === 'internal' ? 'internal' : 'clients',
        spaceId: space.spaceId,
        sectionId: run.section_id,
        doc,
        moduleId: null,
        ownerId: ctx.actor.userId,
        type: 'instruction',
      }));
    } catch (error) {
      // Черновик не прошёл ограничение или ключ базы (23..., 22...): строка failed. Иное (права, сбой связи) прерывает
      // прогон, а не выдаёт себя за draft_failed (план HDK2, К18).
      const code = pgCodeOf(error);
      if (!code || !/^2[23]/.test(code)) throw error;
      material.warnings.add('draft_failed');
      await writeItem(tx, runId, material, 'failed');
      continue;
    }
    existing.set(material.key, draft.number);
    if (material.baseUrl) existing.set(material.baseUrl.href, draft.number);
    drafts.push({ material, ...draft });
  }
  for (const { material, articleId, versionId } of drafts) {
    const doc = importedDocument({
      document: material.article!.document,
      sourceKey: material.key,
      baseUrl: material.baseUrl,
      media: material.media!,
      targets: existing,
      domains,
      warnings: material.warnings,
      // Та же сборка, что при создании черновика: иначе пересборка со ссылками вернула бы список вместо шагов.
      steps: true,
    });
    if (doc && (await invisibleArticleLinksTx(tx, doc)).length === 0) {
      await tx.execute(sql`update hdk_article_versions set doc = ${JSON.stringify(doc)}::jsonb where version_id = ${versionId}::uuid`);
    } else material.warnings.add('link_unresolved');
    await writeItem(tx, runId, material, 'created', articleId);
  }
}

async function completeImport(ctx: StaffContext, runId: string, leaseId: string, startedAt: number, apply: (tx: Tx) => Promise<void>) {
  await withActor(ctx.actor, async (tx) => {
    const lock = await tx.execute(sql`select 1 from hdk_import_runs where run_id = ${runId}::uuid and lease_id = ${leaseId}::uuid and lease_until > now() for update`);
    if (!lock.rows.length) throw new ImportLeaseLost();
    await apply(tx);
    const { rows: [itemCounts] } = await tx.execute<Counts>(sql`
      select count(*) filter (where status = 'created')::int as created,
        count(*) filter (where status = 'skipped')::int as skipped,
        count(*) filter (where status = 'failed')::int as failed
      from hdk_import_items where run_id = ${runId}::uuid
    `);
    const counts = itemCounts!;
    const status = counts.failed ? (counts.created || counts.skipped ? 'partial' : 'failed') : 'completed';
    await tx.execute(sql`
      update hdk_import_runs set status = ${status}, counts = ${JSON.stringify(counts)}::jsonb, lease_id = null, lease_until = null,
        upload = case when ${status} = 'completed' then null else upload end,
        media_refs = case when ${status} = 'completed' then '{}'::jsonb else media_refs end
      where run_id = ${runId}::uuid
    `);
    await writeAudit(tx, { action: 'kb.import_finished', objectType: 'kb_import', objectId: runId, diff: { status, counts, durationMs: Date.now() - startedAt } });
  });
}

export async function processKbImport(ctx: StaffContext, id: unknown): Promise<void> {
  checkStaff(ctx);
  const runId = parseId(id);
  const leaseId = randomUUID();
  const run = await claimImport(ctx, runId, leaseId);
  if (!run) return;
  const startedAt = Date.now();
  try {
    const report = await getKbImport(ctx, runId);
    const existing = new Map(report.items.filter((item) => item.article_number).map((item) => [item.source_ref, Number(item.article_number)]));
    // Статья могла переехать в закрытое для текущего управляющего пространство. Источник уже обработан.
    const done = new Set(report.items.filter((item) => item.status !== 'failed').map((item) => item.source_ref));
    const domains = await readAllowedDomains();
    const signal = AbortSignal.timeout(90_000);
    const materials = await sourceMaterials(run, domains, done, signal);
    const prepared = await prepareMaterials(ctx, { runId, leaseId, spaceId: run.space_id }, materials, domains, done, signal);
    await completeImport(ctx, runId, leaseId, startedAt, (tx) => applyMaterials(tx, ctx, run, runId, prepared, domains, existing));
  } catch (error) {
    if (error instanceof ImportLeaseLost) {
      logEvent('warn', 'kb.import_lease_lost', { runId });
      return;
    }
    logEvent('warn', 'kb.import_interrupted', { runId, code: errorCodeOf(error) });
    await withActor(ctx.actor, async (tx) => {
      const result = await tx.execute(sql`
        update hdk_import_runs set status = case when (counts->>'created')::int > 0 then 'partial' else 'failed' end, lease_id = null, lease_until = null
        where run_id = ${runId}::uuid and lease_id = ${leaseId}::uuid returning 1
      `);
      if (result.rows.length) await writeAudit(tx, { action: 'kb.import_interrupted', objectType: 'kb_import', objectId: runId });
    });
    throw error;
  }
}
