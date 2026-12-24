import { randomBytes, randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { dbRows, dbTransaction } from './db';
import { dropKbSections, indexed, kbArticle, type KbArticle, kbSection, type KbSection, step } from './kb-reader';
import { HUB } from './widget';

type Query = { text: string; locale: 'ru'; expectHits: boolean };

// Два отдельных слова для полнотекстового поиска. Без цифр, чтобы маска пропусков сохранила строку.
const word = () => Array.from(randomBytes(12), n => String.fromCharCode(97 + n % 26)).join('');

const claims = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as { sub: string; org: string };

export async function withSolutions(tokens: string[], run: (articles: KbArticle[], queries: [Query, Query]) => Promise<void>,
  options: { internalMatch?: boolean } = {}) {
  const hit = word() + ' ' + word();
  const miss = word() + ' ' + word();
  const section = await kbSection('clients', { ru: 'Подсказки ' + word() });
  const articles: KbArticle[] = [];
  const hidden: KbArticle[] = [];
  const sections: KbSection[] = [section];
  try {
    // Сначала меньший номер с совпадением только в тексте. Заголовок должен обойти его в выдаче.
    const common = { section, space: 'clients', summary: hit, blocks: [step('Проверьте код ' + hit)] };
    articles.push(await kbArticle({ ...common, title: 'Проверка кода при закрытии смены' }));
    articles.unshift(await kbArticle({ ...common, title: hit }));
    if (options.internalMatch) {
      // В проверке изоляции оставляем для внутренней статьи свободное третье место.
      const internal = await kbSection('internal', { ru: 'Служебный раздел ' + word() });
      sections.push(internal);
      hidden.push(await kbArticle({ ...common, section: internal, space: 'internal', title: hit }));
    }
    for (const article of [...articles, ...hidden]) await indexed(article);
    await run(articles, [{ text: hit, locale: 'ru', expectHits: true }, { text: miss, locale: 'ru', expectHits: false }]);
  } finally {
    // Симметрично подготовке в kb-reader. Счётчики лимитов и аудит не сбрасываются.
    const ids = [...articles, ...hidden].map(article => article.articleId);
    await dbTransaction(async query => {
      await query('set local session_replication_role = replica');
      await query('delete from hdk_suggest_misses where query_text = any($1::text[])', [[hit, miss]]);
      await query("delete from hdk_deflection_events where zone = 'widget' and user_id = any($1::uuid[]) and shown_article_ids && $2::uuid[]",
        [tokens.map(token => claims(token).sub), ids]);
      await query("delete from hdk_search_documents where kind = 'article' and ref_id = any($1::uuid[])", [ids]);
      await query('delete from hdk_published where article_id = any($1::uuid[])', [ids]);
      await query('delete from hdk_article_translations where article_id = any($1::uuid[])', [ids]);
      await query('delete from hdk_article_versions where article_id = any($1::uuid[])', [ids]);
      await query('delete from hdk_articles where article_id = any($1::uuid[])', [ids]);
    });
    await dropKbSections(sections);
  }
}

export async function checkSuggestions(token: string, query: Query, expected: KbArticle[], sessionId = randomUUID()) {
  const response = await fetch(HUB + '/api/suggest', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { authorization: 'Bearer ' + token, origin: HUB, 'content-type': 'application/json' },
    body: JSON.stringify({ text: query.text, locale: query.locale, sessionId }),
  });
  expect(response.status).toBe(200);
  expect(response.headers.has('server-timing')).toBe(false);
  const { items, limited, knownProblem } = await response.json();
  expect(knownProblem).toBeNull();
  expect(limited).toBe(false);
  expect(items.map((item: { number: number }) => item.number)).toEqual(expected.map(article => article.number));
  // UUID не передаются клиенту. Свежая сессия формы фиксирует ровно один показ, в порядке выдачи.
  const events = await dbRows("select shown_article_ids from hdk_deflection_events where session_id = $1 and zone = 'widget'", [sessionId]);
  expect(events).toEqual(expected.length ? [{ shown_article_ids: expected.map(article => article.articleId) }] : []);
}

// У каждой ступени порядок начинается заново. Токены идут по организациям, генератор обходит их по одному участнику.
export function shownControl(tokens: string[], articles: KbArticle[], organizations: number) {
  const actors = tokens.map(claims);
  const perOrg = actors.length / organizations;
  const expected: number[] = actors.map((_, i) => i === 0 ? 1 : 0); // Первый контрольный запрос до нагрузки.
  return async (count: number, queries: Query[]) => {
    for (let i = 0; i < count; i++) {
      if (!queries[i % queries.length]!.expectHits) continue;
      const index = (i % organizations) * perOrg + Math.floor(i / organizations) % perOrg;
      expected[index]++;
    }
    const rows = await dbRows<{ org_id: string; user_id: string; hits: number; ordered: boolean }>(
      `select org_id, user_id, count(*)::int as hits, bool_and(shown_article_ids = $2::uuid[]) as ordered
         from hdk_deflection_events
        where zone = 'widget' and (user_id = any($1::uuid[]) or shown_article_ids && $2::uuid[])
        group by org_id, user_id`,
      [actors.map(a => a.sub), articles.map(a => a.articleId)]);
    const actual = new Map(rows.map(row => [row.org_id + '/' + row.user_id, row.hits]));
    expect(rows.every(row => row.ordered)).toBe(true);
    expect(rows.length).toBe(expected.filter(Boolean).length);
    expect(actors.map(a => actual.get(a.org + '/' + a.sub) ?? 0)).toEqual(expected);
  };
}

export async function suggestionUsage(tokens: string[]) {
  const actors = tokens.map(claims);
  // Тот же ключ, что в hdc/util.rateKey. Читаем действующее окно отдельно перед каждой ступенью.
  const rows = await dbRows<{ kind: 'user' | 'org'; id: string; hits: number }>(
    `with actors as (
       select 'user' as kind, unnest($1::text[]) as id union select 'org', unnest($2::text[])
     )
     select a.kind, a.id, coalesce(r.hits, 0) as hits from actors a
       left join hdc_rate_limits r on r.expires_on > now()
        and r.code = 'kb-suggest:' || a.kind || ':' || left(encode(sha256(convert_to(lower(a.id), 'UTF8')), 'hex'), 32)`,
    [actors.map(actor => actor.sub), actors.map(actor => actor.org)],
  );
  const usage = (kind: string) => Object.fromEntries(rows.filter(row => row.kind === kind).map(row => [row.id, row.hits]));
  return { usedByUser: usage('user'), usedByOrg: usage('org') };
}
