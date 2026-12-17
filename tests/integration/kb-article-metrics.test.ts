import { expect, test } from 'vitest';
import { articleMetrics, runMetricsDaily } from '@/modules/hdk/api/article-metrics';
import { rootWithoutTriggers } from './helpers/agent';
import { staffCtx } from './helpers/auth';
import { captureQueries } from './helpers/bulk';
import { pools } from './helpers/db';
import { member } from './helpers/kb-flow';
import { seedEverything } from './isolation/seed-everything';

// Показатели статьи за период (веха K8, часть 2а, поток А, задача 4; ТЗ KB-53; план K8-2, решения 5-7): просмотры,
// оценки, показы и "помогло" в подсказке, обращения после чтения, использование AI (первая линия и ответы справки).
// Период 7, 30, 90 дней по таблицам событий; "всё время" берёт прежние счётчики статьи там, где они есть. Видит
// сотрудник с уровнем 2 в пространстве статьи.

async function setup() {
  const f = await seedEverything();
  for (const table of ['hdk_article_views', 'hdk_deflection_events', 'hdk_feedback', 'hdk_answers', 'hdk_article_metrics_daily']) await pools.root.query(`delete from ${table}`);
  await pools.root.query(`delete from hda_runs where decision is not null`);
  const a = (await pools.root.query(`select article_id, number from hdk_articles where audience = 'clients' limit 1`)).rows[0];
  const id = a.article_id as string;
  const version = (await pools.root.query(`select version_id from hdk_article_versions where article_id = $1 limit 1`, [id])).rows[0].version_id as string;
  await pools.root.query(`update hdk_articles set shown_count = 40, helped_count = 12, not_helped_count = 3 where article_id = $1`, [id]);
  const ago = (days: number) => `now() - make_interval(days => ${days})`;
  await pools.root.query(
    `insert into hdk_article_views (article_id, locale, zone, day, count) values
       ($1, 'ru', 'cabinet', current_date, 3), ($1, 'uz', 'public', current_date - 10, 2), ($1, 'ru', 'agent', current_date - 100, 5)`,
    [id],
  );
  const session = (n: number) => `019ac000-0000-7000-8000-0000000b000${n}`;
  // Дата события в прошлом: штамп строки выключен (триггер ставит created_on = now()).
  const deflection = (n: number, days: number, outcome: string, opened: string[], helped: string | null) =>
    rootWithoutTriggers(
      `insert into hdk_deflection_events (org_id, user_id, session_id, query_hash, shown_article_ids, opened_article_ids, outcome, helped_article_id, created_on)
       values ($1, $2, $3, repeat('a', 64), $4, $5, $6, $7, ${ago(days)})`,
      [f.orgA.orgId, f.aUser.userId, session(n), [id], opened, outcome, helped],
    );
  await deflection(1, 1, 'helped', [id], id);
  await deflection(2, 20, 'ticket_created', [id], null);
  await deflection(3, 60, 'ticket_created', [], null);
  // "Помогло" потом сменилось на "не помогло": статья больше не считается.
  await deflection(4, 2, 'not_helped', [id], id);
  const feedback = (helpful: boolean, days: number, user: string | null) =>
    rootWithoutTriggers(
      `insert into hdk_feedback (article_id, version_id, article_number, locale, user_id, visitor_hash, helpful, reason, created_on) values ($1, $2, $3, 'ru', $4, $5, $6, $7, ${ago(days)})`,
      [id, version, a.number, user, user ? null : 'b'.repeat(64), helpful, helpful ? null : 'unclear'],
    );
  await feedback(true, 3, f.aUser.userId);
  await feedback(false, 40, null);
  const run = (days: number) =>
    rootWithoutTriggers(`insert into hda_runs (org_id, purpose, model, outcome, decision, solution_id, created_on) values ($1, 'first_line', 'stub-model', 'ok', 'answer', $2, ${ago(days)})`, [f.orgA.orgId, id]);
  await run(5);
  await run(50);
  await rootWithoutTriggers(
    `insert into hdk_answers (poll_token_hash, question_clean, locale, actor_kind, status, offered, lead_id, block_refs, article_ids, answered_on, created_on)
     values (repeat('a', 64), 'как закрыть смену', 'ru', 'public', 'answered', '[]'::jsonb, 'direct_answer', '[{}]'::jsonb, $1, now(), ${ago(4)})`,
    [[id]],
  );
  return { f, id };
}

const DAILY = { type: 'system', job: 'kb.metrics_daily' } as const;

test('each metric over 7, 30 and 90 days and all time', async () => {
  const { f, id } = await setup();
  // События старше двух суток показ берёт из ночного свода (план HDK2, М20).
  await runMetricsDaily(DAILY);
  const ctx = staffCtx(f.adminStaff);
  const of = async (periodDays: 7 | 30 | 90 | null) => (await articleMetrics(ctx, { articleIds: [id], periodDays })).get(id);
  expect(await of(7)).toEqual({ views: 3, ratingsUp: 1, ratingsDown: 0, shown: 2, helpedInSuggest: 1, ticketsAfterReading: 0, aiFirstLine: 1, aiAnswers: 1 });
  expect(await of(30)).toEqual({ views: 5, ratingsUp: 1, ratingsDown: 0, shown: 3, helpedInSuggest: 1, ticketsAfterReading: 1, aiFirstLine: 1, aiAnswers: 1 });
  expect(await of(90)).toEqual({ views: 5, ratingsUp: 1, ratingsDown: 1, shown: 4, helpedInSuggest: 1, ticketsAfterReading: 1, aiFirstLine: 2, aiAnswers: 1 });
  // Всё время: показы и оценки из прежних счётчиков статьи, остальное по всем хранимым событиям.
  expect(await of(null)).toEqual({ views: 10, ratingsUp: 12, ratingsDown: 3, shown: 40, helpedInSuggest: 1, ticketsAfterReading: 1, aiFirstLine: 2, aiAnswers: 1 });
});

test('a staff member without level 2 in the article space gets nothing; bad input is rejected', async () => {
  const { id } = await setup();
  const reader = await member('product', 1);
  expect((await articleMetrics(staffCtx(reader), { articleIds: [id], periodDays: 30 })).size).toBe(0);
  const author = await member('product', 2, ['clients']);
  expect((await articleMetrics(staffCtx(author), { articleIds: [id], periodDays: 30 })).get(id)?.views).toBe(5);
  await expect(articleMetrics(staffCtx(author), { articleIds: [id], periodDays: 14 })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(articleMetrics({ actor: { type: 'client' } } as never, { articleIds: [id], periodDays: 30 })).rejects.toMatchObject({ code: 'forbidden' });
});

test('HDK2 М20: старые события идут из ночного свода, показ раскрывает только события последних суток', async () => {
  const { f, id } = await setup();
  const ctx = staffCtx(f.adminStaff);
  const of = async () => (await articleMetrics(ctx, { articleIds: [id], periodDays: 90 })).get(id);
  // До свода: только живые события (1 и 2 дня назад); события 20 и 60 дней назад и ответ 4 дня назад показ не раскрывает.
  expect(await of()).toMatchObject({ shown: 2, helpedInSuggest: 1, ticketsAfterReading: 0, aiAnswers: 0 });
  expect((await runMetricsDaily(DAILY)).days).toBeGreaterThanOrEqual(3);
  const { result, queries } = await captureQueries(() => articleMetrics(ctx, { articleIds: [id], periodDays: 90 }));
  expect(result.get(id)).toMatchObject({ shown: 4, helpedInSuggest: 1, ticketsAfterReading: 1, aiAnswers: 1 });
  const raw = queries.filter((q) => /hdk_deflection_events|hdk_answers/.test(q.text));
  expect(raw.length).toBeGreaterThan(0);
  for (const q of raw) expect(q.text, q.text).toMatch(/created_on"? >= /);
  // Повторный свод не удваивает числа.
  await runMetricsDaily(DAILY);
  expect(await of()).toMatchObject({ shown: 4, helpedInSuggest: 1, ticketsAfterReading: 1, aiAnswers: 1 });
});
