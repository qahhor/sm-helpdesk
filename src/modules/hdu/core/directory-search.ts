import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';
import { env } from '@/env';
import { nameCodes } from '@/lib/search';
import { searchFeatures } from '@/lib/search-features';
import type { StaffActor } from '@/db/with-actor';
import { FOLD_WEIGHT, foldText, mergeRanked, SEARCH_TIMEOUT_MS, searchAs, type SearchSpec } from '@/modules/hdc/api';

// Модуль hdu, слой core: поиск организаций и людей сотрудника через Typesense (план W6, задача 5). Коллекции hub_orgs и
// hub_people видит только ключ сотрудника. Название и имя с опечаткой и в другой письменности, ИНН и код организации
// частью (infix). Адрес почты здесь не ищется: он есть только в таблицах идентичности, поиск по нему в PostgreSQL.
// null: Typesense выключен или не ответил, вызывающий ищет прежним containsText.

const LIMIT = 250;
// За массовым совпадением организации сразу идём в SQL. Иначе восемь страниц
// индекса занимают весь бюджет справочника до применения фильтров и сортировки.
const ORG_LIMIT = 100;

/** Если исчерпан лимит страниц, вызывающий дополняет запрос через SQL. */
export type DirectoryIds = { ids: string[]; truncated: boolean };

type OrgLookup = { actor: StaffActor; text: string; pending?: Promise<DirectoryIds | null> };
const orgLookup = new AsyncLocalStorage<OrgLookup>();

/** Одна палитра, один актор, один запрос. Общим бывает только незавершённое чтение ID индекса. */
export function paletteOrgScope(actor: StaffActor, text: string) {
  const scope: OrgLookup = { actor, text };
  return <T>(load: () => Promise<T>) => orgLookup.run(scope, load);
}

async function run(actor: StaffActor, searches: { spec: SearchSpec; weight: number }[]): Promise<DirectoryIds | null> {
  const first = searches[0]!.spec;
  if (searchFeatures.soundex && env.SEARCH_EXTENDED_INDEX === 'on') {
    const terms = first.q.trim().split(/\s+/u);
    // Не отбрасывать части ФИО при фонетическом подборе.
    const codes = terms.map((word) => nameCodes(word)[0]);
    if (codes.every(Boolean)) searches.push({
      spec: { collection: first.collection, q: codes.join(' '), queryBy: ['name_codes'], numTypos: 0, prefix: false, splitJoinTokens: 'off', dropTokensThreshold: 0, perPage: first.perPage },
      weight: 0.25,
    });
  }
  const res = await searchAs(actor, 'directory', searches.map((s) => s.spec), { timeoutMs: SEARCH_TIMEOUT_MS.directory });
  if (res.kind === 'fallback') return null;
  const all = mergeRanked(res.results.map((r, i) => ({ hits: r.hits, weight: searches[i]!.weight })));
  return { ids: all, truncated: res.results.some((r) => r.found > r.hits.length) };
}

export function directoryOrgIds(actor: StaffActor, text: string): Promise<DirectoryIds | null> {
  const scope = orgLookup.getStore();
  if (scope?.actor !== actor || scope.text !== text) return readOrgIds(actor, text);
  return scope.pending ??= readOrgIds(actor, text).finally(() => { delete scope.pending; });
}

function readOrgIds(actor: StaffActor, text: string) {
  const folded = foldText(text);
  return run(actor, [
    { spec: { collection: 'orgs', q: text, queryBy: ['name', 'inn', 'external_company_id'], infix: ['off', 'fallback', 'fallback'], prefix: true, perPage: ORG_LIMIT }, weight: 1 },
    ...(folded ? [{ spec: { collection: 'orgs', q: folded, queryBy: ['name_fold'], prefix: true, perPage: ORG_LIMIT } satisfies SearchSpec, weight: FOLD_WEIGHT }] : []),
  ]);
}

export function directoryPersonIds(actor: StaffActor, text: string): Promise<DirectoryIds | null> {
  const folded = foldText(text);
  return run(actor, [
    { spec: { collection: 'people', q: text, queryBy: ['name'], prefix: true, perPage: LIMIT }, weight: 1 },
    ...(folded ? [{ spec: { collection: 'people', q: folded, queryBy: ['name_fold'], prefix: true, perPage: LIMIT } satisfies SearchSpec, weight: FOLD_WEIGHT }] : []),
  ]);
}
