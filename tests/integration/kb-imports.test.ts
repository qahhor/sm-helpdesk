import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { setLogSinkForTests } from '@/lib/log';
import { createStubScanner } from '@/modules/hdc/antivirus/stub';
import { MemoryJobQueue, MemoryStorage, setJobQueueForTests, setScannerForTests, setStorageForTests } from '@/modules/hdc/testing';
import { saveSolutionDraft } from '@/modules/hdk/api/editor';
import { getKbImport, processKbImport, startKbImport } from '@/modules/hdk/api/imports';
import { scanMedia } from '@/modules/hdk/api/media';
import { publicRedirect } from '@/modules/hdk/api/public';
import { writeTransferZip } from '@/modules/hdk/transfer/zip';
import { setOutboundFetchForTests } from '@/security/outbound';
import { staffCtx } from './helpers/auth';
import { asActor, pools, system } from './helpers/db';
import { approve, member, publish, READY, revisionOf } from './helpers/kb-flow';

afterEach(() => {
  setOutboundFetchForTests(null);
  setJobQueueForTests(null);
  setScannerForTests(null);
  setStorageForTests(null);
});

test('only the space manager can import, with one draft and an audited outcome under concurrent retries', async () => {
  const manager = staffCtx(await member('agent_l2', 5, ['help']));
  const author = staffCtx(await member('agent_l1', 2, ['help']));
  const outsider = staffCtx(await member('agent_l2', 5, ['internal']));
  const input = { source: 'markdown', spaceCode: 'help', locale: 'ru', filename: 'lesson.md', bytes: Buffer.from('# Lesson\n\nRead this.\n') };
  await expect(startKbImport(author, input)).rejects.toMatchObject({ code: 'forbidden' });
  const runId = await startKbImport(manager, input);
  await expect(getKbImport(outsider, runId)).rejects.toMatchObject({ code: 'not_found' });
  for (const actor of [author.actor, outsider.actor]) {
    expect((await asActor(pools.app, actor, (db) => db.query('select 1 from hdk_import_runs where run_id = $1', [runId]))).rows).toEqual([]);
    expect((await asActor(pools.app, actor, (db) => db.query("update hdk_import_runs set status = 'failed' where run_id = $1", [runId]))).rowCount).toBe(0);
  }
  await Promise.all([processKbImport(manager, runId), processKbImport(manager, runId)]);
  await processKbImport(manager, runId);
  const run = await getKbImport(manager, runId);
  expect(run).toMatchObject({ status: 'completed', counts: { created: 1, skipped: 0, failed: 0 }, items: [{ status: 'created' }] });
  expect((await pools.root.query(`select a.original_locale, v.state, v.title from hdk_import_items i
    join hdk_articles a using (article_id) join hdk_article_versions v using (article_id) where i.run_id = $1`, [runId])).rows)
    .toEqual([{ original_locale: 'ru', state: 'draft', title: 'Lesson' }]);
  expect((await pools.root.query(`select action from hdc_audit_log where object_id = $1 order by action`, [runId])).rows)
    .toEqual([{ action: 'kb.import_finished' }, { action: 'kb.import_requested' }, { action: 'kb.import_started' }]);
});

test('a mixed website batch retries only failed pages and adds the old path at publication', async () => {
  const manager = await member('agent_l2', 5, ['help']);
  const reviewer = await member('agent_l2', 3, ['help']);
  const publisher = await member('care');
  const ctx = staffCtx(manager);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["docs.example"]')
    on conflict (code) do update set value = excluded.value`);
  const first = 'https://docs.example/ru/kb/old-first';
  const second = 'https://docs.example/ru/kb/old-second';
  const calls: string[] = [];
  let retry = false;
  setOutboundFetchForTests(async (input) => {
    const href = String(input);
    calls.push(href);
    if (href === first) return new Response('<main><h1>Imported page</h1><p>Procedure</p><img src="https://blocked.example/snap.png"></main>', { headers: { 'content-type': 'text/html' } });
    if (href === second && retry) return new Response('<main><h1>Follow-up</h1><p>Read <a href="old-first">the first page</a>.</p></main>', { headers: { 'content-type': 'text/html' } });
    return new Response(null, { status: 302, headers: { location: 'https://blocked.example/denied' } });
  });
  const runId = await startKbImport(ctx, { source: 'site', spaceCode: 'help', locale: 'ru', urls: [first, second, first] });
  await processKbImport(ctx, runId);
  const firstReport = await getKbImport(ctx, runId);
  expect(firstReport).toMatchObject({
    status: 'partial', counts: { created: 1, skipped: 0, failed: 1 },
    items: [{ status: 'created', warnings: ['image_unavailable:https://blocked.example/snap.png'] }, { status: 'failed', warnings: ['source_unavailable'] }],
  });
  expect(calls).toEqual([first, second]);
  retry = true;
  await processKbImport(ctx, runId);
  expect(calls).toEqual([first, second, second]);
  const retryReport = await getKbImport(ctx, runId);
  expect(retryReport).toMatchObject({ status: 'completed', counts: { created: 2, skipped: 0, failed: 0 } });
  const { rows: [a, b] } = await pools.root.query(`select a.article_id as "articleId", a.number::int, v.version_id as "versionId", v.doc
    from hdk_import_items i join hdk_articles a using (article_id) join hdk_article_versions v using (article_id)
    where i.run_id = $1 order by i.source_ref`, [runId]);
  expect(b.doc.blocks).toContainEqual(expect.objectContaining({ type: 'articleLink', attrs: expect.objectContaining({ articleNumber: a.number }) }));
  expect(await publicRedirect({ path: '/ru/kb/old-first' })).toBeNull();
  await saveSolutionDraft(ctx, { number: a.number, locale: 'ru', versionId: a.versionId, revision: await revisionOf(a.versionId),
    title: 'Imported page edited', doc: READY, summary: 'Как провести заказ.' });
  await approve(manager, a, a.versionId, { first: reviewer, final: publisher });
  expect(await publish(publisher, a, a.versionId, { makePublic: true })).toMatchObject({ status: 'published' });
  expect((await pools.root.query('select from_path from hdk_redirects where to_article_id = $1', [a.articleId])).rows)
    .toEqual([{ from_path: '/kb/old-first' }]);
  expect(await publicRedirect({ path: '/ru/kb/old-first' })).toBe(`/ru/kb/a/${a.number}-imported-page-edited`);
  const evidenceDir = process.env.K7_IMPORT_EVIDENCE_DIR;
  if (evidenceDir) {
    const project = ({ source, locale, status, counts, items }: Awaited<ReturnType<typeof getKbImport>>) => ({
      source, locale, status, counts, items: items.map(({ source_ref, title, status, warnings }) => ({ sourceRef: source_ref, title, status, warnings })),
    });
    await writeFile(join(evidenceDir, 'import-report.json'), JSON.stringify({ initial: project(firstReport), retry: project(retryReport) }, null, 2) + '\n');
  }
});

test('a Notion package sends imported media through quarantine and records rejected files', async () => {
  const storage = new MemoryStorage();
  setStorageForTests(storage);
  setScannerForTests(createStubScanner());
  setJobQueueForTests(new MemoryJobQueue());
  const ctx = staffCtx(await member('agent_l2', 5, ['help']));
  const archive = writeTransferZip(new Map([
    ['Lessons/Page.md', Buffer.from('# Lesson\n\n![Diagram](diagram.png)\n\n![Missing](missing.png)\n')],
    ['Lessons/diagram.png', Buffer.from('Not an image')],
  ]));
  const runId = await startKbImport(ctx, { source: 'notion', spaceCode: 'help', locale: 'ru', filename: 'notion.zip', bytes: archive });
  await processKbImport(ctx, runId);
  expect((await getKbImport(ctx, runId)).items[0]?.warnings).toEqual(expect.arrayContaining(['image_unavailable:missing.png', 'image_pending:diagram.png']));
  const { rows: [media] } = await pools.root.query(`select m.media_id, m.storage_key, m.scan_status from hdk_media m
    join hdk_media_usages u using (media_id) join hdk_import_items i using (article_id) where i.run_id = $1`, [runId]);
  expect(media).toMatchObject({ scan_status: 'pending' });
  expect(await storage.head(media.storage_key)).toEqual({ size: 12 });
  expect(await scanMedia(system, media.media_id)).toBe('rejected');
  expect((await getKbImport(ctx, runId)).items[0]?.warnings).toContain('image_rejected:diagram.png');
});

test('a temporary scanner queue failure retains the source and reuses the quarantined upload on retry', async () => {
  const storage = new MemoryStorage();
  const queue = new MemoryJobQueue();
  const send = queue.send.bind(queue);
  let unavailable = true;
  queue.send = async (...args) => {
    if (unavailable) throw new Error('queue temporarily unavailable');
    return send(...args);
  };
  setStorageForTests(storage);
  setJobQueueForTests(queue);
  const ctx = staffCtx(await member('agent_l2', 5, ['help']));
  const archive = writeTransferZip(new Map([
    ['Page.md', Buffer.from('# Lesson\n\nUseful paragraph.\n\n![Diagram](diagram.png)')],
    ['diagram.png', Buffer.from('Test image')],
  ]));
  const runId = await startKbImport(ctx, { source: 'notion', spaceCode: 'help', locale: 'ru', filename: 'notion.zip', bytes: archive });
  await processKbImport(ctx, runId);
  expect(await getKbImport(ctx, runId)).toMatchObject({ status: 'failed', counts: { created: 0, failed: 1 }, items: [{ warnings: ['image_import_failed:diagram.png'] }] });
  const { rows: [before] } = await pools.root.query("select media_id from hdk_media where file_name = 'diagram.png'");
  unavailable = false;
  await processKbImport(ctx, runId);
  expect(await getKbImport(ctx, runId)).toMatchObject({ status: 'completed', counts: { created: 1, failed: 0 } });
  expect((await pools.root.query("select media_id from hdk_media where file_name = 'diagram.png'")).rows).toEqual([before]);
  expect(queue.sent).toMatchObject([{ name: 'kb.scan', data: { fileId: before.media_id } }]);
});

test('retry replaces an empty rejected reservation and preserves the verdict for stored invalid content', async () => {
  const storage = new MemoryStorage();
  const put = storage.put.bind(storage);
  let unavailable = true;
  const putFailureContent = Buffer.from('Temporary storage failure');
  storage.put = async (key, bytes, mime) => {
    if (unavailable && Buffer.from(bytes).equals(putFailureContent)) throw new Error('storage temporarily unavailable');
    await put(key, bytes, mime);
  };
  const queue = new MemoryJobQueue();
  setStorageForTests(storage);
  setScannerForTests(createStubScanner());
  setJobQueueForTests(queue);
  const ctx = staffCtx(await member('agent_l2', 5, ['help']));
  const archive = writeTransferZip(new Map([
    ['Page.md', Buffer.from('# Lesson\n\nUseful paragraph.\n\n![Invalid](invalid.png)\n\n![Unavailable](empty.png)')],
    ['invalid.png', Buffer.from('Actually invalid PNG')],
    ['empty.png', putFailureContent],
  ]));
  const runId = await startKbImport(ctx, { source: 'notion', spaceCode: 'help', locale: 'ru', filename: 'notion.zip', bytes: archive });
  await processKbImport(ctx, runId);
  expect(await getKbImport(ctx, runId)).toMatchObject({ status: 'failed', items: [{ warnings: ['image_import_failed:empty.png'] }] });
  const listedMedia = () => pools.root.query("select media_id, file_name, scan_status from hdk_media where file_name in ('empty.png', 'invalid.png') order by media_id");
  const { rows: before } = await listedMedia();
  expect(before).toHaveLength(2);
  for (const row of before) expect(await scanMedia(system, row.media_id)).toBe('rejected');

  unavailable = false;
  await processKbImport(ctx, runId);
  const result = await getKbImport(ctx, runId);
  expect(result).toMatchObject({ status: 'completed', counts: { created: 1, failed: 0 } });
  expect(result.items[0]?.warnings).toEqual(expect.arrayContaining(['image_rejected:invalid.png', 'image_pending:empty.png']));
  const { rows: after } = await listedMedia();
  expect(after.filter((media) => media.file_name === 'invalid.png')).toHaveLength(1);
  expect(after.filter((media) => media.file_name === 'empty.png').map((media) => media.scan_status)).toEqual(['rejected', 'pending']);
});

test('a numbered list of an imported Markdown becomes steps of the instruction draft (decision 0260)', async () => {
  const manager = staffCtx(await member('agent_l2', 5, ['help']));
  const markdown = ['# Памятка', '', 'Пересорт исправляется документом.', '', '1. Откройте раздел Склад.', '2. Создайте документ пересорта.', ''].join('\n');
  const runId = await startKbImport(manager, { source: 'markdown', spaceCode: 'help', locale: 'ru', filename: 'pamyatka.md', bytes: Buffer.from(markdown) });
  await processKbImport(manager, runId);
  const [row] = (await pools.root.query(`select a.type, v.doc from hdk_import_items i join hdk_articles a using (article_id) join hdk_article_versions v using (article_id) where i.run_id = $1`, [runId])).rows;
  expect(row.type).toBe('instruction');
  const types = (row.doc.blocks as { type: string }[]).map((block) => block.type);
  expect(types.filter((type) => type === 'step')).toHaveLength(2);
  expect(types).not.toContain('orderedList');
});

test('HDK2 К18: потеря аренды останавливает прогон, следующая картинка не грузится, причина в журнале', async () => {
  const manager = await member('agent_l2', 5, ['help']);
  const ctx = staffCtx(manager);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["docs.example"]')
    on conflict (code) do update set value = excluded.value`);
  const pages = ['https://docs.example/ru/kb/lease-one', 'https://docs.example/ru/kb/lease-two'];
  const images = ['https://docs.example/img/one.png', 'https://docs.example/img/two.png'];
  const calls: string[] = [];
  setOutboundFetchForTests(async (input) => {
    const href = String(input);
    calls.push(href);
    const page = pages.indexOf(href);
    if (page >= 0) return new Response(`<main><h1>Page ${page}</h1><p>Text</p><img src="${images[page]}"></main>`, { headers: { 'content-type': 'text/html' } });
    return new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), { headers: { 'content-type': 'image/png' } });
  });
  setJobQueueForTests(new MemoryJobQueue());
  const runId = await startKbImport(ctx, { source: 'site', spaceCode: 'help', locale: 'ru', urls: pages });
  // Пока первая картинка пишется в хранилище, прогон забрал другой процесс: аренда сменилась.
  const storage = new MemoryStorage();
  const put = storage.put.bind(storage);
  storage.put = async (...args) => {
    await pools.root.query(`update hdk_import_runs set lease_id = gen_random_uuid(), lease_until = now() + interval '3 minutes' where run_id = $1`, [runId]);
    return put(...args);
  };
  setStorageForTests(storage);
  const events: string[] = [];
  setLogSinkForTests((_level, event) => events.push(event));
  try {
    await processKbImport(ctx, runId);
  } finally {
    setLogSinkForTests(null);
  }
  expect(calls).toEqual([...pages, images[0]]);
  expect(events).toContain('kb.import_lease_lost');
  expect((await pools.root.query('select count(*)::int as n from hdk_import_items where run_id = $1', [runId])).rows[0].n).toBe(0);
});
