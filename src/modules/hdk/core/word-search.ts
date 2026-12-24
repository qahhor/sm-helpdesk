import 'server-only';
import { sql } from 'drizzle-orm';
import { withActor } from '@/db/with-actor';
import type { Locale } from '@/i18n/locales';
import { filterValues, FOLD_WEIGHT, foldText, localizedFields, mergeRanked, SEARCH_TIMEOUT_MS, searchAs, STOPWORD_SETS, type SearchActor } from '@/modules/hdc/api';
import { SEARCH_LIST_LIMIT, UNLISTED_TYPES } from '../pref';

// Модуль hdk, слой core: слова подсказки решений, поиска по справке и похожих идей из Typesense (план W6, задачи 6 и
// 7, решение 6; веха K4, задача 2, решение 4). Прямой запрос по полям языков со стеммингом и свёрнутый по полям *_fold
// одним многократным поиском, слияние RRF. Результат: документы <объект, язык, часть> по месту и признак "все слова".
// Смысловой список и итоговый ранг остаются в SQL (hybridSearchTx, ranking.ts), строки читаются под RLS актора.
// null: Typesense выключен или не ответил.
//
// Документ статьи это её часть: выдача группируется по статье и языку, в список идёт лучшая часть. Сотруднику в ключ
// вкладываются пространства знаний с уровнем не ниже 1: документов чужого пространства он не получает ещё до чтения
// строк под RLS ("На что смотреть при проверке", п. 1 плана K4).

export type WordHit = { refId: string; locale: Locale; allWords: boolean; part: number };

/** Пустой список пространств: условие, которому не отвечает ни один документ. */
const NO_SPACE = '00000000-0000-0000-0000-000000000000';

/** Слов в запросе: так же, как FR-SOL-09 считает описание проблемы. */
const wordsOf = (text: string) => text.match(/[\p{L}\p{N}]{2,}/gu)?.length ?? 0;

/** Идентификатор документа: <объект>_<язык> либо <статья>_<язык>_<часть> (api/search-docs.ts, solutionDocId). */
function parseDocId(id: string, locales: readonly Locale[]): { refId: string; locale: Locale; part: number } | null {
  const [refId, locale, part, ...rest] = id.split('_');
  if (!refId || !locale || rest.length > 0 || !locales.includes(locale as Locale)) return null;
  if (part !== undefined && !/^[1-9]\d{0,5}$/.test(part)) return null;
  return { refId, locale: locale as Locale, part: part === undefined ? 0 : Number(part) };
}

/** Пространства знаний, где уровень сотрудника не ниже 1: то же, что читает политика hdk_search_documents_staff_select. */
async function staffSpaces(actor: SearchActor): Promise<string[]> {
  const rows = await withActor(actor, (tx) => tx.execute<{ ids: string[] | null }>(sql`select (select app.kb_spaces(1))::uuid[]::text[] as ids`));
  return rows.rows[0]?.ids ?? [];
}

/**
 * kind: solutions (подсказка, связанные решения, первая линия), kb (поиск по справке: единственный вид, доступный
 * посетителю) и ideas. listedOnly: без видов статей, которых нет в выдаче (UNLISTED_TYPES).
 */
export async function typesenseWords(
  actor: SearchActor,
  kind: 'solutions' | 'ideas' | 'kb',
  text: string,
  locales: readonly Locale[],
  opts: { listedOnly?: boolean; preview?: boolean; spaces?: { only?: readonly string[]; except?: readonly string[] } } = {},
): Promise<WordHit[] | null> {
  const folded = foldText(text);
  const articles = kind !== 'ideas';
  // Пространства отдельной справки или общей без отдельных (решение 0347): фильтр в самом Typesense, иначе первые
  // SEARCH_LIST_LIMIT статей берутся по всей базе и чужие вытесняют свои (план HDK2, Б17).
  const only = articles && opts.spaces?.only ? ` && space_id:=${filterValues(opts.spaces.only.length > 0 ? opts.spaces.only : [NO_SPACE])}` : '';
  const except = articles && opts.spaces?.except && opts.spaces.except.length > 0 ? ` && space_id:!=${filterValues(opts.spaces.except)}` : '';
  const filterBy = `locale:=${filterValues(locales)}${articles && opts.listedOnly ? ` && article_type:!=${filterValues(UNLISTED_TYPES)}` : ''}${only}${except}`;
  const common = {
    collection: articles ? ('solutions' as const) : ('ideas' as const),
    filterBy,
    perPage: SEARCH_LIST_LIMIT,
    prefix: true,
    splitJoinTokens: 'fallback' as const,
    stopwords: STOPWORD_SETS,
    ...(articles ? { groupBy: 'article_id,locale' } : {}),
  };
  const searches = [
    { spec: { ...common, q: text, queryBy: [...localizedFields('title'), ...localizedFields('body')], queryByWeights: [3, 3, 3, 1, 1, 1] }, weight: 1 },
    ...(folded ? [{ spec: { ...common, q: folded, queryBy: ['title_fold', 'body_fold'], queryByWeights: [3, 1] }, weight: FOLD_WEIGHT }] : []),
  ];
  const spaceIds = articles && actor.type === 'staff' ? await staffSpaces(actor) : undefined;
  const res = await searchAs(actor, kind, searches.map((s) => s.spec), {
    timeoutMs: SEARCH_TIMEOUT_MS[kind === 'solutions' ? 'suggest' : kind],
    preview: opts.preview === true,
    ...(spaceIds ? { spaceIds } : {}),
  });
  if (res.kind === 'fallback') return null;
  const words = wordsOf(text);
  // Прямой и свёрнутый списки могут назвать разные части одной статьи: очки складываются по статье и языку, частью
  // остаётся та, что встретилась раньше (сначала прямой список). "Все слова" считается по этой части.
  const keyOf = (id: string) => {
    const parsed = parseDocId(id, locales);
    return parsed ? `${parsed.refId}_${parsed.locale}` : id;
  };
  const chosen = new Map<string, { refId: string; locale: Locale; part: number; allWords: boolean }>();
  for (const result of res.results)
    for (const hit of result.hits) {
      const parsed = parseDocId(hit.id, locales);
      if (!parsed) continue;
      const key = `${parsed.refId}_${parsed.locale}`;
      const every = !hit.layout && words >= 2 && hit.tokensMatched >= words;
      const prev = chosen.get(key);
      if (!prev) chosen.set(key, { ...parsed, allWords: every });
      else if (every && !prev.allWords) chosen.set(key, { ...parsed, allWords: true });
    }
  return mergeRanked(res.results.map((r, i) => ({ hits: r.hits, weight: searches[i]!.weight, key: keyOf })), SEARCH_LIST_LIMIT).flatMap((key) => {
    const hit = chosen.get(key);
    return hit ? [hit] : [];
  });
}
