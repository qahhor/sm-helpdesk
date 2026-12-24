import { afterAll, expect, test } from 'vitest';
import { paletteSources } from '@/app/api/agent/palette/sources';
import { paletteOrganizations } from '@/modules/hdu/api/palette';
import { staffCtx } from '../integration/helpers/auth';
import { pools } from '../integration/helpers/db';
import { seedTwoOrgs } from '../integration/isolation/fixture';
import { checkOrganizationIds, timedPalette, usesProvider } from './srch1-metrics';
import { indexProfile, logProfile, profileCalls, repeats, resetProfile, startProfile, withIndex } from './srch1-profile';

// Время серверных функций без браузера. Первая готовая группа не означает отрисовку на экране.
const samples = ['Магазин 511', 'vfufpby', 'Магазни', 'Rupert'];
afterAll(resetProfile);

test('SRCH1, 1000 организаций, точное имя, раскладка, опечатка и фонетическая коллизия', async () => {
  await startProfile('подбор');
  const fixture = await seedTwoOrgs();
  const staff = staffCtx(fixture.l1);
  await pools.root.query(`insert into hdu_organizations (server_id,external_company_id,name)
    select $1,'srch-'||i,case when i<=250 then 'Robert ' else 'Магазин ' end ||i
    from generate_series(1,1000) i`, [fixture.server.serverId]);
  await pools.root.query('analyze hdu_organizations');
  const distribution = (await pools.root.query(`select count(*)::int as total,
    count(*) filter (where name like 'Robert %')::int as collisions
    from hdu_organizations where external_company_id like 'srch-%'`)).rows[0];
  logProfile(distribution);
  expect(distribution).toEqual({ total: 1000, collisions: 250 });
  const failures: string[] = [];
  for (const indexed of withIndex ? [false, true] : [false]) {
    const live = indexed ? await indexProfile() : null;
    const provider = indexed ? 'Typesense' : 'PostgreSQL';
    const checkPick = checkOrganizationIds();
    const checkPalette = checkOrganizationIds();
    for (let repeat = 1; repeat <= repeats; repeat++) {
      live?.startRepeat();
      const get = (i: number) => samples[i % samples.length]!;
      const allowed: Set<string>[] = [];
      const pick = async (i: number) => {
        const page = await paletteOrganizations(staff, { q: get(i) });
        if (get(i) === samples[0] && page.rows[0]?.companyId !== 'srch-511') throw new Error('Неверная первая организация');
        checkPick(get(i), page.rows.map(row => row.orgId));
        return page;
      };
      const palette = async (i: number) => {
        const groups = await timedPalette(() => paletteSources(staff, { q: get(i), locale: 'ru' }));
        const group = groups.find(g => g.kind === 'organizations');
        if (group?.unavailable) return groups;
        const ids = allowed[i % samples.length]!;
        if (!group || group.items.length !== Math.min(5, ids.size) || group.items.some(item => !ids.has(item.href)) ||
            (get(i) === samples[0] && group.items[0]!.href !== ids.values().next().value)) {
          throw new Error('Выдача организаций не соответствует контрольному подбору');
        }
        checkPalette(get(i), group.items.map(item => item.href));
        return groups;
      };
      // На первом прогреве фиксируем два порядка. Палитра повторно ранжирует и оставляет пять карточек.
      for (let i = 0; i < samples.length; i++) {
        const { rows } = await pick(i);
        expect(rows.length).toBeGreaterThan(0);
        allowed.push(new Set(rows.map(row => '/agent/organizations/' + row.orgId)));
        expect((await palette(i)).find(g => g.kind === 'organizations')?.unavailable).not.toBe(true);
      }
      const picks = await profileCalls(pick);
      const groups = await profileCalls(palette);
      logProfile({ provider, repeat, name: 'подбор', limit: 250, ...picks });
      logProfile({ provider, repeat, name: 'палитра', firstLimit: 400, ...groups });
      const bad = [picks.single, picks.parallel, groups.single, groups.parallel]
        .some(s => s.errors || s.unavailable || s.empty || s.limited || s.poolTimeouts || !s.queries || !usesProvider(s, indexed));
      if (bad || picks.single.p95 > 250 || (groups.single.first?.p95 ?? Infinity) > 400) failures.push(`${provider} #${repeat}`);
    }
  }
  expect(failures).toEqual([]);
}, 180_000 * repeats);
