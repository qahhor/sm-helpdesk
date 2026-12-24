import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, test, vi } from 'vitest';
import { paletteResponse } from '@/app/api/agent/palette/http';
import { env } from '@/env';
import { paletteKinds, type PaletteGroup, type PaletteKind } from '@/lib/palette';
import { compileSearch, SOUND_RANK } from '@/lib/search';
import { searchFeatures } from '@/lib/search-features';
import { foldText } from '@/lib/search-fold';
import type { StaffContext } from '@/modules/hdu/api';
import { directoryOrgIds, directoryPersonIds } from '@/modules/hdu/core/directory-search';
import { SearchLabels } from '@/ui/components/SearchField';
import { Select } from '@/ui/components/select';
import { quickSearch } from '../../messages/ru.json';

const calls = vi.hoisted(() => {
  const rows = [{
    title: 'Поиск', name: 'Поиск', internalTitle: 'Поиск', number: 7, space: { names: { ru: 'Раздел' } },
    orgName: 'Поиск', orgId: 'org', userId: 'user', devTaskId: 'task', externalId: 'DEV-7',
    startedOn: new Date('2026-01-01T12:00:00Z'), contactId: 'contact',
  }];
  const list = () => vi.fn(async () => ({ items: rows, rows, next: '1' }));
  return {
    tickets: list(), organizations: list(), people: list(), articles: list(), ideas: list(),
    problems: list(), tasks: list(), contacts: vi.fn(async () => ({ contacts: rows, orgs: rows })),
    index: vi.fn<(actor: unknown, purpose: string, specs: { queryBy: string[] }[]) => Promise<{ kind: string }>>()
      .mockResolvedValue({ kind: 'fallback' }),
    limit: vi.fn(async () => ({ allowed: true })),
  };
});

vi.mock('@/env', () => ({ env: { HUB_URL: 'https://hub.test', BETTER_AUTH_SECRET: 'test', SEARCH_EXTENDED_INDEX: 'on' } }));
vi.mock('@/modules/hdc/api', () => ({
  consumeRateLimit: calls.limit, rateKey: () => 'test', isSameOriginJson: () => true,
  readLimited: (req: Request) => req.text(), searchAs: calls.index, SEARCH_TIMEOUT_MS: { directory: 100 },
  foldText: (q: string) => foldText(q), FOLD_WEIGHT: 0.7,
}));
vi.mock('@/modules/hdu/api', () => ({ HUMAN_STAFF_ROLES: ['agent_l1'] }));
vi.mock('@/modules/hdu/api/palette', async () => ({
  ...await import('@/modules/hdu/core/directory-search'),
  paletteOrganizations: calls.organizations, palettePeople: calls.people,
}));
vi.mock('@/modules/hdt/api', () => ({ listQueue: calls.tickets }));
vi.mock('@/modules/hdt/api/contacts', () => ({ contactBoard: calls.contacts }));
vi.mock('@/modules/hdk/api/kb-list', () => ({ listKbArticlesPage: calls.articles }));
vi.mock('@/modules/hdi/api/staff', () => ({ staffIdeaList: calls.ideas }));
vi.mock('@/modules/hdp/api', () => ({ parseProblemRef: () => null, problemRef: () => 'KP-7' }));
vi.mock('@/modules/hdp/api/problems', () => ({ listProblemsPage: calls.problems }));
vi.mock('@/modules/hdw/api/dev-tasks', () => ({ listDevTasks: calls.tasks }));

const defaults = { ...searchFeatures };
afterEach(() => {
  Object.assign(searchFeatures, defaults);
  vi.clearAllMocks();
});

const ctx: StaffContext = {
  actor: { type: 'staff', staffRole: 'agent_l1', userId: 'staff' }, freshAuthAt: null, isLead: false,
  user: { id: 'staff', name: 'Оператор', email: '' },
};
const send = (kind?: PaletteKind, after?: string) => paletteResponse(ctx, new Request('https://hub.test/api/agent/palette', {
  method: 'POST', body: JSON.stringify({ locale: 'ru', q: 'Поиск', page: kind ? { kind, after } : undefined }),
}));
async function groups(kind?: PaletteKind, after?: string): Promise<PaletteGroup[]> {
  const response = await send(kind, after);
  expect(response.status).toBe(200);
  return (await response.json()).groups;
}

test.each(paletteKinds)('отключение и возврат %s сохраняют семь соседних источников', async kind => {
  const all = await groups();
  expect(all).toHaveLength(8);
  for (const group of all) expect(group.items).toHaveLength(1);
  vi.clearAllMocks();
  searchFeatures.disabledGroups = [kind];
  expect(await groups()).toEqual(all.filter(group => group.kind !== kind));
  expect(await groups(kind)).toEqual([]);
  for (const key of paletteKinds) expect(calls[key]).toHaveBeenCalledTimes(key === kind ? 0 : 1);
  searchFeatures.disabledGroups = [];
  expect(await groups()).toEqual(all);
  expect(calls[kind]).toHaveBeenCalledOnce();
});

test('после отключения группы или всей палитры старое продолжение не запускает чтение', async () => {
  const after = (await groups('people'))[0]?.next;
  expect(after).toBeTruthy();
  vi.clearAllMocks();
  searchFeatures.disabledGroups = ['people'];
  expect(await groups('people', after)).toEqual([]);
  searchFeatures.disabledGroups = [];
  searchFeatures.palette = false;
  expect((await send('people', after)).status).toBe(403);
  expect((await send()).status).toBe(403);
  expect(calls.limit).toHaveBeenCalledOnce();
  for (const kind of paletteKinds) expect(calls[kind]).not.toHaveBeenCalled();
  searchFeatures.palette = true;
  expect(await groups('people', after)).toMatchObject([{ kind: 'people' }]);
  expect(calls.people).toHaveBeenCalledOnce();
});

test('раскладка и Soundex выключаются независимо с сохранением опечаток и точных номеров', () => {
  for (const keyboard of [true, false, true]) {
    for (const soundex of [true, false, true]) {
      Object.assign(searchFeatures, { keyboard, soundex });
      expect(compileSearch('rfccf')('касса')).toBe(keyboard ? 4 : null);
      expect(compileSearch('Robert', 'name')('Rupert')).toBe(soundex ? SOUND_RANK : null);
      expect(compileSearch('Robert')('Rupert')).toBeNull();
      expect(compileSearch('касас')('касса')).toBe(5);
      expect(compileSearch('12345', 'name')('12354')).toBeNull();
      expect(compileSearch('12345', 'name')('12345')).toBe(0);
    }
  }
});

test('справочники исключают поле кодов при возврате индекса или отключении Soundex', async () => {
  for (const read of [directoryOrgIds, directoryPersonIds]) {
    for (const extended of ['on', 'off', 'on']) {
      Object.assign(env, { SEARCH_EXTENDED_INDEX: extended });
      for (const soundex of [true, false, true]) {
        searchFeatures.soundex = soundex;
        calls.index.mockClear();
        expect(await read(ctx.actor, 'Касса')).toBeNull();
        expect(calls.index).toHaveBeenCalledOnce();
        const fields = calls.index.mock.lastCall![2].map(spec => spec.queryBy[0]);
        expect(fields).toEqual(extended === 'on' && soundex ? ['name', 'name_fold', 'name_codes'] : ['name', 'name_fold']);
      }
    }
  }
});

test('возврат нативного списка сохраняет выбранный модуль', () => {
  const options = Array.from({ length: 9 }, (_, i) => createElement('option', { key: i, value: i }, String(i)));
  for (const pickers of [true, false, true]) {
    searchFeatures.pickers = pickers;
    const html = renderToStaticMarkup(createElement(SearchLabels.Provider, { value: quickSearch },
      createElement(Select, { name: 'moduleId', defaultValue: '7' }, options)));
    expect(html.includes('aria-haspopup="dialog"')).toBe(pickers);
    expect(html).toContain('name="moduleId"');
    expect(html).toMatch(/<option[^>]*selected=""[^>]*>7<\/option>/);
  }
});
