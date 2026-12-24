import { sql } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { searchText } from '@/db/search';
import { withActor } from '@/db/with-actor';
import { getEnv } from '@/env';
import { nameCodes } from '@/lib/search';
import { searchFeatures } from '@/lib/search-features';
import { foldText } from '@/lib/search-fold';
import { setSearchForTests, setSearchKeysForTests } from '@/modules/hdc/testing';
import { scopeFor } from '@/modules/hdc/search/scoped-key';
import { directoryOrgIds, directoryPersonIds } from '@/modules/hdu/core/directory-search';
import { findUserIdsTx } from '@/modules/hdu/core/staff-lookup';
import { negatives, people, version, words } from '../fixtures/srch1-uz';
import { pools } from './helpers/db';
import { liveSearch, typesenseSkip, type LiveSearch } from './helpers/search';

type Directory = readonly { id: string; label: string }[];

async function seedDirectory(rows: Directory = people) {
  const users = await pools.root.query<{ id: string; name: string }>(
    `insert into auth."user" (name, email, "emailVerified")
     select label, uuidv7()::text || '@users.invalid', false from unnest($1::text[]) as src(label)
     returning id, name`, [rows.map(row => row.label)],
  );
  const actor = { type: 'staff', staffRole: 'agent_l1', userId: users.rows[0]!.id } as const;
  await pools.root.query("insert into hdu_staff (user_id, role) values ($1, 'agent_l1')", [actor.userId]);
  const ids = new Map(users.rows.map(user => [user.id, rows.find(row => row.label === user.name)!.id]));
  const fixtureIds = (hits: string[]) => hits.map(id => ids.get(id) ?? 'outside-fixture');
  return { actor, fixtureIds, users: users.rows };
}

async function measure(provider: 'SQL' | 'Typesense' | 'Typesense+SQL', find: (q: string) => Promise<string[]>) {
  const { keyboard, soundex } = searchFeatures;
  try {
    for (const stage of ['base', 'layout', 'full'] as const) {
      searchFeatures.keyboard = stage !== 'base';
      searchFeatures.soundex = stage === 'full';
      const tag = [version, provider, stage].join(' ');
      let collisions = 0;
      for (const { id, label } of people) {
        const hits = await find(label);
        expect.soft(hits[0], tag + ' ' + id).toBe(id);
        if (id === 'C01' || id === 'C02') {
          if (hits.slice(0, 5).includes(id === 'C01' ? 'C02' : 'C01')) collisions++;
        }
      }
      console.info(tag, 'созвучные кандидаты', collisions, '/ 2');
      if (searchFeatures.soundex) expect.soft(collisions, tag).toBe(2);

      for (const group of ['legacy', 'reform', 'keys'] as const) {
        const missed: string[] = [];
        for (const row of words) {
          const hits = await find(row[group]);
          if (group === 'keys' && searchFeatures.keyboard && row.keys.startsWith('-')) {
            expect.soft(hits, tag + ' ' + row.id).toEqual([row.id]);
          }
          const rank = hits.indexOf(row.id);
          if (rank < 0 || rank >= 5) missed.push(row.id + ':' + (rank + 1) + '/' + hits.length);
        }
        const found = words.length - missed.length;
        console.info(tag, group, found, '/ 10', missed.join(' '));
        if (group !== 'keys' || searchFeatures.keyboard) {
          expect.soft(found, tag + ' ' + group).toBeGreaterThanOrEqual(9);
        }
      }
      let falseHits = 0;
      for (const q of negatives) if ((await find(q)).length) falseHits++;
      console.info(tag, 'ложные', falseHits, '/ 10');
      expect.soft(falseHits, tag).toBeLessThanOrEqual(1);

      // Отдельно от десяток. Наличие G02 не должно скрыть G01 в итоговом подборе.
      const gap = (await find('ўчииш')).slice(0, 5);
      console.info(tag, 'G01', gap.includes('G01'), 'G02', gap.includes('G02'));
      if (provider !== 'Typesense') expect.soft(gap, tag).toContain('G01');
    }
  } finally {
    Object.assign(searchFeatures, { keyboard, soundex });
  }
}

test(version + ' / SQL', async () => {
  const { actor } = await seedDirectory();
  await withActor(actor, async tx => {
    await measure('SQL', async q => {
      const result = await tx.execute<{ id: string }>(sql`
        select id from unnest(${sql.param(people.map(r => r.id))}::text[], ${sql.param(people.map(r => r.label))}::text[])
        as src(id, label) where ${searchText(sql`src.label`, q, 'name')}
        order by (src.label = ${q}) desc, id`);
      return result.rows.map(row => row.id);
    });
  });
}, 60_000);

async function withDirectory(rows: Directory, check: (data: Awaited<ReturnType<typeof seedDirectory>>, live: LiveSearch) => Promise<void>) {
  const live = await liveSearch();
  const config = getEnv();
  const old = config.SEARCH_EXTENDED_INDEX;
  try {
    config.SEARCH_EXTENDED_INDEX = 'on';
    setSearchForTests({ ...live.reader, async searchIds(key, specs) {
      const result = await live.reader.searchIds(key, specs, { timeoutMs: 5000 });
      if (result.kind === 'fallback') throw new Error('Сбой Typesense ' + result.reason);
      return result;
    } }, live.writer);
    setSearchKeysForTests({ client: live.keys.clientSearch, staff: live.keys.staffSearch });
    const directory = await seedDirectory(rows);
    await live.writer.upsert('people', directory.users.map(({ id, name }) => ({
      id, version: 1, name, name_fold: foldText(name), name_codes: nameCodes(name).join(' '),
    })));
    await check(directory, live);
  } finally {
    setSearchForTests(null);
    setSearchKeysForTests(null);
    config.SEARCH_EXTENDED_INDEX = old;
  }
}

test.skipIf(typesenseSkip !== null)(version + ' / индекс и итоговый подбор', async () => {
  await withDirectory(people, async ({ actor, fixtureIds }) => {
    await measure('Typesense', async q => {
      const result = await directoryPersonIds(actor, q);
      expect(result).not.toBeNull();
      return fixtureIds(result!.ids);
    });
    await measure('Typesense+SQL', async q => fixtureIds(await findUserIdsTx(actor, q)));
  });
}, 60_000);

test.skipIf(typesenseSkip !== null)('смешанное ФИО с клавишей ғ и конкурирующей записью', async () => {
  await withDirectory([
    { id: 'target', label: 'Камол ғани' },
    { id: 'other', label: 'rfvjk ғани' },
  ], async ({ actor, fixtureIds, users }, live) => {
    await live.writer.upsert('orgs', users.map(({ id, name }) => ({
      id, version: 1, name, name_fold: foldText(name), state: 'active', kind: 'client',
    })));
    const key = scopeFor(actor, 'directory', { staff: live.keys.staffSearch, client: live.keys.clientSearch });
    for (const collection of ['people', 'orgs'] as const) {
      const result = await live.reader.searchIds(key, [
        { q: 'Камол ғани', queryBy: ['name'] },
        { q: 'камол ғани', queryBy: ['name'] },
        { q: 'kamol gani', queryBy: ['name_fold'] },
      ].map(spec => ({ ...spec, collection, numTypos: 0, dropTokensThreshold: 0, prefix: true, perPage: 10 })), { timeoutMs: 5000 });
      if (result.kind === 'fallback') throw new Error(result.reason);
      const found = result.results.map(row => fixtureIds(row.hits.map(hit => hit.id)).includes('target'));
      console.info(collection, 'исходный, строчные, свёртка', found);
      expect(found[0]).toBe(true);
      expect(found[2]).toBe(true);
    }
    for (const [i, query] of ['Камол -fyb', '-fyb Камол', 'rfvjk ғани'].entries()) {
      const tag = 'ФИО ' + (i + 1);
      const indexed = await directoryPersonIds(actor, query);
      expect(indexed, tag + ' Typesense').not.toBeNull();
      const final = await findUserIdsTx(actor, query);
      const orgs = await directoryOrgIds(actor, query);
      expect(orgs, tag + ' orgs').not.toBeNull();
      for (const [path, hits] of [['Typesense', indexed!.ids], ['Typesense+SQL', final], ['orgs', orgs!.ids]] as const) {
        const ids = fixtureIds(hits);
        expect.soft([...ids].sort(), tag + ' ' + path).toEqual(['other', 'target']);
        if (i === 2) expect.soft(ids[0], tag + ' ' + path + ' точный').toBe('other');
      }
    }
  });
});
