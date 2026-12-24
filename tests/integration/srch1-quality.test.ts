import { sql } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { searchText } from '@/db/search';
import { containsText } from '@/db/contains';
import { withActor } from '@/db/with-actor';
import { getEnv } from '@/env';
import { nameCodes } from '@/lib/search';
import { searchFeatures } from '@/lib/search-features';
import { foldText } from '@/lib/search-fold';
import { setSearchForTests, setSearchKeysForTests } from '@/modules/hdc/testing';
import { directoryPersonIds } from '@/modules/hdu/core/directory-search';
import { findUserIdsTx } from '@/modules/hdu/core/staff-lookup';
import { kinds, selectionSet } from '../fixtures/srch1';
import { pools } from './helpers/db';
import { liveSearch, typesenseSkip } from './helpers/search';
import { seedTwoOrgs } from './isolation/fixture';

const languages = ['ru', 'uz', 'en'] as const;

// Искусственный справочник подбора. Весь набор имён и названий ищется в одном и том же профиле.
async function measure(provider: string, find: (query: string) => Promise<string[]>) {
  const stages = [
    { name: 'base', keyboard: false, soundex: false },
    { name: 'layout', keyboard: true, soundex: false },
    { name: 'full', keyboard: true, soundex: true },
  ];
  const { keyboard, soundex } = searchFeatures;
  try {
    for (const stage of stages) {
      searchFeatures.keyboard = stage.keyboard;
      searchFeatures.soundex = stage.soundex;
      for (const lang of languages) {
        const { cases } = selectionSet(lang);
        for (const kind of kinds) {
          let missed = 0;
          for (const { q, id } of cases.filter(entry => entry.kind === kind)) {
            const hits = await find(q);
            if (kind === 'words') expect(hits[0], q).toBe(id);
            if (id ? !hits.slice(0, 5).includes(id) : hits.length > 0) missed++;
          }
          console.info(provider, stage.name, lang, kind, 10 - missed, '/ 10');
          // При отключённом канале его примеры нужны для сравнения. Остальные пороги сохраняются.
          if ((kind === 'layout' && !stage.keyboard) || (kind === 'sound' && !stage.soundex)) continue;
          expect.soft(missed, [provider, stage.name, lang, kind].join(' ')).toBeLessThanOrEqual(1);
        }
      }
    }
  } finally {
    searchFeatures.keyboard = keyboard;
    searchFeatures.soundex = soundex;
  }
}

const rows = languages.flatMap(lang => selectionSet(lang).rows);

test('180 запросов подбора, SQL', async () => {
  const {l1} = await seedTwoOrgs();
  await withActor(l1.actor, async tx => {
    await measure('SQL', async q => {
      const result = await tx.execute<{ id:string }>(sql`
        select id from unnest(${sql.param(rows.map(r => r.id))}::text[], ${sql.param(rows.map(r => r.label))}::text[])
        as src(id, label) where ${searchText(sql`src.label`, q, 'name')}
        order by (src.label = ${q}) desc, id`);
      return result.rows.map(r => r.id);
    });
  });
}, 60_000);

test('SQL не отбрасывает соседние перестановки с минимумом общих триграмм', async () => {
  const { l1 } = await seedTwoOrgs();
  const pairs = [['план', 'палн'], ['bonus', 'bnous'], ['мижоз', 'мжиоз'],
    ['магазины', 'мгаазниы'], ['abcdefgh', 'acbdegfh'], ['abcdefghi', 'acbdegfhi']] as const;
  for (const [label, query] of pairs) {
    const result = await withActor(l1.actor, tx => tx.execute<{ distance_ok: boolean; found: boolean }>(sql`
      select app.srch_typo(label, ${query}) as distance_ok, ${searchText(sql`label`,query)} as found
        from (values (${label}::text)) as source(label)`));
    expect.soft(result.rows[0], query).toEqual({ distance_ok: true, found: true });
  }
});

test('быстрый отбор сохраняет ID при свёртке, опечатках и перестановках на границе фрагментов', async () => {
  const {l1} = await seedTwoOrgs();
  const words = ['выгрузка', 'вырузка', 'вгызурка', 'vygruzka', 'выгрузак', 'Gʻalaba', 'ğalaba', 'ҒАЛАБА',
    'Китоб', 'қитоб', 'QITOB', 'o‘chirish', 'ўчириш', 'карта', 'крата', 'инвойс', 'миллион', 'Кузнецов'];
  for (const query of ['выгрузка', 'ğalaba', 'китоб', 'ўчириш', 'карта', 'инвойс', 'милион', 'kuznetsov']) {
    const result = await withActor(l1.actor, tx => tx.execute<{ id: number }>(sql`
      select id from unnest(${sql.param(words)}::text[]) with ordinality as s(label,id)
      where (
        ${containsText(sql`app.srch_fold(label)`, foldText(query))}
        or (word_similarity(${query},label) >= 0.24 and app.srch_typo(label, ${query}))
      ) and not (${searchText(sql`label`,query)})`));
    expect(result.rows, query).toEqual([]);
  }
});

test.skipIf(typesenseSkip !== null)('180 запросов подбора, Typesense 30.2 с расширенным индексом', async () => {
  const live = await liveSearch();
  const config = getEnv();
  const old = config.SEARCH_EXTENDED_INDEX;
  try {
    config.SEARCH_EXTENDED_INDEX = 'on';
    setSearchForTests({ ...live.reader, async searchIds(key, specs) {
      const result = await live.reader.searchIds(key, specs, { timeoutMs: 5000 });
      if (result.kind === 'fallback') throw new Error('Не выполнен замер Typesense: ' + result.reason);
      return result;
    } }, live.writer);
    setSearchKeysForTests({client:live.keys.clientSearch, staff:live.keys.staffSearch});
    const users = await pools.root.query<{ id: string; name: string }>(
      `insert into auth."user" (name, email, "emailVerified")
       select label, uuidv7()::text || '@users.invalid', false from unnest($1::text[]) as src(label)
       returning id, name`, [rows.map(r => r.label)],
    );
    const ids = new Map(users.rows.map(user => [user.id, rows.find(r => r.label === user.name)!.id]));
    // Обе ветки ищут в одних и тех же 60 строках. Сотрудник тоже из этого набора.
    const actor = { type: 'staff', staffRole: 'agent_l1', userId: users.rows[0]!.id } as const;
    await pools.root.query("insert into hdu_staff (user_id, role) values ($1, 'agent_l1')", [actor.userId]);
    const fixtureIds = (hits: string[]) => hits.map(id => ids.get(id) ?? 'other');
    await live.writer.upsert('people', users.rows.map(({id,name:label}) => ({
      id, version:1, name:label, name_fold:foldText(label), name_codes:nameCodes(label).join(' '),
    })));
    await measure('Typesense', async q => {
      const result = await directoryPersonIds(actor, q);
      expect(result, q).not.toBeNull();
      return fixtureIds(result!.ids);
    });
    await measure('Typesense+SQL', async q => {
      const hits = fixtureIds(await findUserIdsTx(actor, q));
      if (q === 'ўчииш') expect(hits.slice(0, 5)).toContain('uz2');
      return hits;
    });
  } finally {
    setSearchForTests(null);
    setSearchKeysForTests(null);
    config.SEARCH_EXTENDED_INDEX = old;
  }
}, 60_000);
