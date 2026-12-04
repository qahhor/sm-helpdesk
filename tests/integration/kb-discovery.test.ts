import { beforeEach, expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { publicDiscoveryPages, publicSectionLocations } from '@/modules/hdk/api/public';
import { releaseLocationsTx } from '@/modules/hdk/core/discovery';
import { pools } from './helpers/db';
import { article, type ReaderStaff, readerStaff, section, SYSTEM } from './helpers/kb-reader';

// Веха K8 (K-I10, решение 0256): карты сайта, llms.txt и hreflang называют только открытые страницы. Раздел, в
// котором есть лишь статьи для клиентов, наружу не попадает. Релиз не для всех не попадает даже у актора, который
// видит все релизы: выборка фильтрует аудиторию сама, а не полагается на права актора.

let staff: ReaderStaff;
beforeEach(async () => {
  staff = await readerStaff();
});

async function release(version: string, audience: 'public' | 'clients' | 'internal', title: string) {
  const { rows } = await pools.root.query<{ release_id: string }>(
    `insert into hdk_releases (version, released_at, audience, status) values ($1, current_date, $2, 'published') returning release_id`,
    [version, audience],
  );
  await pools.root.query(`insert into hdk_release_translations (release_id, locale, title, intro) values ($1, 'ru', $2, '')`, [rows[0]!.release_id, title]);
}

test('раздел только со статьями для клиентов не попадает в карту сайта, раздел с открытой статьёй попадает (K-I10)', async () => {
  const open = await section(staff, 'help', { ru: 'Открытый раздел' });
  const closed = await section(staff, 'help', { ru: 'Раздел для клиентов' });
  await article(staff, { title: 'Открытая инструкция', sectionId: open.sectionId });
  await article(staff, { title: 'Инструкция для клиентов', sectionId: closed.sectionId, audience: 'clients' });
  const sections = await publicSectionLocations();
  expect(sections.map((page) => page.key)).toContain(`section-${open.number}`);
  expect(sections.map((page) => page.key)).not.toContain(`section-${closed.number}`);
  const all = JSON.stringify(await publicDiscoveryPages());
  expect(all).not.toContain('Раздел для клиентов');
  expect(all).not.toContain('Инструкция для клиентов');
});

test('релиз для клиентов и служебный не попадают в выборку открытых адресов даже у системы (решение 0256)', async () => {
  await release('9.1.0', 'public', 'Открытый релиз');
  await release('9.2.0', 'clients', 'Релиз для клиентов');
  await release('9.3.0', 'internal', 'Служебный релиз');
  const pages = await withActor(SYSTEM, (tx) => releaseLocationsTx(tx));
  expect(pages.map((page) => page.title)).toEqual(['Открытый релиз']);
  expect(await withActor(SYSTEM, (tx) => releaseLocationsTx(tx, '9.2.0'))).toEqual([]);
});
