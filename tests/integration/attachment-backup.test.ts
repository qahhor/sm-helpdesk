import { expect, test } from 'vitest';
import { MemoryStorage } from '@/modules/hdc/storage/memory';
import { capture, digest, readPoint, reconcileDatabase, restore, revoke, type Archive, type Item } from '../../scripts/ops/attachment-history';
import { runCli } from '@/cli/commands';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';
import { addIdea } from './isolation/ideas-fixture';

async function inventory() {
  const lines: string[] = [];
  const status = await runCli(['ops:attachment-inventory'], {
    env: {}, out: line => { lines.push(line); }, err: () => {}, readSecret: async () => '',
  });
  expect(status).toBe(0);
  expect(lines).toHaveLength(1);
  return JSON.parse(lines[0]!) as { at: string; lsn: string; entries: Item[] };
}

test('RDY1. Системная опись видит обе организации, исключает незавершённые загрузки и не содержит имён', async () => {
  await seedTwoOrgs();
  await pools.root.query(`update hdt_attachments set storage_key = case when scan_status = 'clean'
    then 'files/' || org_id || '/' || attachment_id else 'quarantine/' || attachment_id end`);
  await pools.root.query(`insert into hdt_attachments(org_id, uploader_id, storage_key, file_name, mime, size, scan_status)
    select org_id, uploader_id, 'quarantine/' || uuidv7(), 'unlinked.png', mime, size, 'clean'
      from hdt_attachments limit 1`);
  const result = await inventory();
  expect(result.lsn).toMatch(/^[0-9A-F]+\/[0-9A-F]+$/);
  expect(result.at).toMatch(/Z$/);
  expect(new Set(result.entries.map(row => row.scope))).toHaveLength(2);
  expect(result.entries).toHaveLength(3);
  for (const item of result.entries) expect(item.key).toBe(`files/${item.scope}/${item.id}`);
  expect(JSON.stringify(result)).not.toMatch(/screenshot|quarantine|uploader|email|unlinked/i);

  const original = new MemoryStorage();
  const saved = new Map<string, Buffer>();
  let fail = true;
  const archive: Archive = {
    async read(name) { return saved.get(name) ?? null; },
    async create(name, value) {
      if (name.startsWith('points/') && fail) throw new Error('Связь прервана до записи журнала');
      if (saved.has(name)) return false;
      saved.set(name, value);
      return true;
    },
  };
  const codec = async (bytes: Buffer) => bytes;
  const source = async (key: string) => Buffer.from(await new Response((await original.stream(key)).body).arrayBuffer());
  for (const item of result.entries) original.seed(item.key, Buffer.alloc(item.size, 1));
  const one = result.entries.find(row => result.entries.filter(x => x.scope === row.scope).length === 2)!;
  const other = result.entries.find(row => row.scope !== one.scope)!;
  const same = result.entries.find(row => row.scope === one.scope && row.id !== one.id)!;
  await expect(capture(archive, source, codec, result, null)).rejects.toThrow('прервана');
  expect([...saved.keys()].filter(key => !key.startsWith('intents/'))).toHaveLength(3);
  fail = false;
  const first = await capture(archive, source, codec, result, null);
  expect([...saved.keys()].filter(key => !key.startsWith('intents/'))).toHaveLength(4);
  expect(await capture(archive, source, codec, result, null)).toEqual(first);
  original.seed(one.key, Buffer.alloc(one.size, 2));
  const second = await capture(archive, source, codec, await inventory(), first);
  expect([...saved.keys()].filter(key => !key.startsWith('intents/'))).toHaveLength(6);
  const old = await readPoint(archive, first);
  const fresh = await readPoint(archive, second);
  const lookup = (point: typeof old, file: Item) => point.entries.find(row => row.key === file.key)!.version;
  expect(lookup(old, one)).not.toBe(lookup(fresh, one));
  await pools.root.query("update hdt_attachments set scan_status='expired' where attachment_id=$1", [same.id]);
  const third = await capture(archive, source, codec, await inventory(), second);
  const latest = await readPoint(archive, third);
  expect(latest.removed.map(row => row.key)).toEqual([same.key]);
  original.objects.clear();
  // После потери бакета и метаданных восстановление использует только архив и отдельный допуск.
  const now = Date.now();
  const recover = async (point: typeof old, file: Item) => {
    const output = new Map<string, Buffer>();
    await restore(archive, codec, {
      point: point === old ? first : point === fresh ? second : third, tip: third,
      database: { at: point.at, lsn: point.lsn, inventory: point.inventory },
      scope: one.scope, versions: [lookup(point, file)], reviewedAt: new Date(now).toISOString(),
    }, now, async (entry, data) => { output.set(entry.key, data); });
    expect([...output.keys()]).toEqual([one.key]);
    return digest(output.get(one.key)!);
  };
  expect(await recover(old, one)).toBe(digest(Buffer.alloc(one.size, 1)));
  expect(await recover(latest, one)).toBe(digest(Buffer.alloc(one.size, 2)));
  await expect(recover(old, other)).rejects.toThrow('прав');
  await expect(recover(old, same)).rejects.toThrow('отозван');
  await revoke(archive, one, new Date(now).toISOString());
  await expect(recover(old, one)).rejects.toThrow('отозван');
});

test('RDY1. Общая опись проверяет идеи, новые и прежние ключи KB и исключает карантин', async () => {
  const f = await seedTwoOrgs();
  const idea = await addIdea(f.orgA.orgId, f.aUser, 'pending_review');
  await pools.root.query(`update hdt_attachments set storage_key = 'files/' || org_id || '/' || attachment_id where scan_status = 'clean'`);
  await pools.root.query(`insert into hdi_attachments
    (attachment_id, org_id, idea_id, uploader_id, storage_key, file_name, mime, size, scan_status)
    select id, $1::uuid, case when n<>2 then $2::uuid end, $3, 'files/ideas/' || $1::uuid || '/' || id,
      'idea.png', 'image/png', 4, case when n=3 then 'pending' else 'clean' end
    from (select n, uuidv7() id from generate_series(1,3) n) x`, [f.orgA.orgId, idea.ideaId, f.aUser.userId]);
  const article = await pools.root.query(`insert into hdk_articles (audience, original_locale) values ('clients','ru') returning article_id,space_id`);
  const { article_id: articleId, space_id: space } = article.rows[0];
  await pools.root.query(`insert into hdk_media (media_id, space_id, storage_key, file_name, mime, size, scan_status)
    select id, $1, case n when 1 then 'files/kb/media/' when 2 then 'files/kb/' || $2::uuid || '/' else 'quarantine/kb/' end || id,
      'media.png', 'image/png', 4, case when n=3 then 'infected' else 'clean' end
    from (select n, uuidv7() id from generate_series(1,3) n) x`, [space, articleId]);
  const batch = await inventory();
  const ideas = batch.entries.filter(e => e.kind === 'idea');
  const media = batch.entries.filter(e => e.kind === 'kb');
  expect(ideas.map(e => e.scope)).toEqual([f.orgA.orgId]);
  expect(media.map(e => e.scope)).toEqual([space, space]);
  expect(media.some(e => e.key.startsWith('files/kb/' + articleId + '/'))).toBe(true);
  expect(media.some(e => e.key.startsWith('files/kb/media/'))).toBe(true);
  expect(batch.entries.some(e => e.key.includes('quarantine'))).toBe(false);
  const saved = new Map<string, Buffer>();
  const archive: Archive = {
    async read(key) { return saved.get(key) ?? null; },
    async create(key, value) {
      if (saved.has(key)) return false;
      saved.set(key, value);
      return true;
    },
  };
  const ref = await capture(archive, async key => Buffer.alloc(batch.entries.find(e => e.key === key)!.size), async data => data, batch, null);
  expect((await reconcileDatabase(archive, ref, await inventory())).at).toBe(batch.at);
  await pools.root.query("update hdk_media set scan_status='infected' where media_id=$1", [media[0]!.id]);
  await expect(reconcileDatabase(archive, ref, await inventory())).rejects.toThrow('состав');
});
