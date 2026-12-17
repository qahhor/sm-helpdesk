import { expect, test } from 'vitest';
import { type Actor, withActor } from '@/db/with-actor';
import { bindSignatureTx } from '@/modules/hdk/core/signatures';
import { replyToTicket } from '@/modules/hdt/api';
import { clientCtx, staffWithRole } from '../helpers/auth';
import { asActor, pools } from '../helpers/db';
import { seedTwoOrgs } from './fixture';
import { withPublicAudience } from './seed-everything';

// Права сотрудников по ролям (ТЗ 5.2, 5.3, 10.3; план M3, задача 4): строки "нет" обеспечивает база.

const run = (actor: Actor, sql: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(sql, params)).then((r) => r.rowCount);
const runSql = run;
const rows = (actor: Actor, sql: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(sql, params)).then((r) => r.rows);
const waitingSince = (ticketId: string) =>
  pools.root.query(`select client_waiting_since from hdt_tickets where ticket_id = $1`, [ticketId]).then((r) => r.rows[0].client_waiting_since as Date | null);

test('product читает обращения, сообщения и заметки, но не меняет ничего (row-level security)', async () => {
  const f = await seedTwoOrgs();
  const product = (await staffWithRole('product')).actor;
  const t = f.tickets.aOrg;
  expect((await rows(product, 'select 1 from hdt_tickets')).length).toBe(5);
  expect((await rows(product, 'select 1 from hdt_ticket_messages where ticket_id = $1 and is_internal', [t.ticketId])).length).toBe(1);
  // Ни одной записи: ни обращения, ни сообщения, ни события, ни подписки, ни вложения.
  expect(await run(product, `update hdt_tickets set priority = 'p1' where ticket_id = $1`, [t.ticketId])).toBe(0);
  for (const sql of [
    `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $3, 'staff', 'x', true)`,
    `insert into hdt_ticket_events (org_id, ticket_id, kind, actor_type, actor_id, is_internal) values ($1, $2, 'priority', 'staff', $3, true)`,
    `insert into hdt_ticket_watchers (org_id, ticket_id, user_id, source) values ($1, $2, $3, 'manual')`,
  ])
    await expect(run(product, sql, [f.orgA.orgId, t.ticketId, product.type === 'staff' ? product.userId : '']), sql).rejects.toThrow(/row-level security/);
  // Первая линия те же записи делает.
  expect(await run(f.l1.actor, `update hdt_tickets set priority = 'p1' where ticket_id = $1`, [t.ticketId])).toBe(1);
  expect(
    await run(f.l1.actor, `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $3, 'staff', 'x', true)`, [
      f.orgA.orgId,
      t.ticketId,
      f.l1.userId,
    ]),
  ).toBe(1);
});

test('сотрудник не меняет организацию, автора, номер, канал и оценку обращения (42501)', async () => {
  const f = await seedTwoOrgs();
  const set = (change: string) => run(f.l1.actor, `update hdt_tickets set ${change} where ticket_id = $1`, [f.tickets.aOrg.ticketId]);
  for (const change of [
    `org_id = '${f.orgB.orgId}'`,
    `author_id = '${f.bUser.userId}'`,
    `number = 999999`,
    `created_on = now() - interval '1 year'`,
    `source = 'email'`,
    `csat_score = 5`,
    `csat_comment = 'за клиента'`,
    `last_client_message_on = now()`,
    `client_waiting_since = now() - interval '1 day'`,
  ])
    await expect(set(change), change).rejects.toThrow(/нельзя/);
  // Рабочие колонки сотрудник меняет; "клиент ждёт с" может только снять (ответил клиенту).
  expect(await set(`status = 'in_progress', priority = 'p2', assignee_id = '${f.l1.userId}', queue = 'l2'`)).toBe(1);
  expect(await set(`client_waiting_since = null`)).toBe(1);
});

test('client_waiting_since ставит база: при создании и сообщении клиента; заметка и смена статуса не трогают', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aOrg;
  // Обращения набора созданы суперпользователем: отметка ставится при вставке любым актором.
  const created = await waitingSince(t.ticketId);
  expect(created).not.toBeNull();
  await pools.root.query(`update hdt_tickets set client_waiting_since = null where ticket_id = $1`, [t.ticketId]);
  await replyToTicket(await clientCtx(f.aUser), { number: t.number, body: 'Ещё подробности', attachmentIds: [] });
  const afterReply = await waitingSince(t.ticketId);
  expect(afterReply).not.toBeNull();
  // Второе сообщение клиента без ответа не сдвигает отметку: ждёт он с первого.
  await replyToTicket(await clientCtx(f.aUser), { number: t.number, body: 'И ещё', attachmentIds: [] });
  expect((await waitingSince(t.ticketId))?.toISOString()).toBe(afterReply?.toISOString());
  // Заметка и смена статуса сотрудником отметку не трогают.
  await run(f.l1.actor, `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $3, 'staff', 'заметка', true)`, [
    f.orgA.orgId,
    t.ticketId,
    f.l1.userId,
  ]);
  await run(f.l1.actor, `update hdt_tickets set status = 'in_progress' where ticket_id = $1`, [t.ticketId]);
  expect((await waitingSince(t.ticketId))?.toISOString()).toBe(afterReply?.toISOString());
  // Клиент сам отметку не ставит и не снимает.
  await expect(run(f.aUser.actor, `update hdt_tickets set client_waiting_since = null where ticket_id = $1`, [t.ticketId])).rejects.toThrow(/нельзя/);
});

test('клиент не видит событий приоритета, исполнителя, линии, типа, модуля и отложения: база не даёт записать их видимыми', async () => {
  const f = await seedTwoOrgs();
  const t = f.tickets.aOrg;
  for (const kind of ['priority', 'assignee', 'queue', 'due', 'type', 'module', 'snooze'])
    await expect(
      run(f.l1.actor, `insert into hdt_ticket_events (org_id, ticket_id, kind, actor_type, actor_id, is_internal) values ($1, $2, $3, 'staff', $4, false)`, [
        f.orgA.orgId,
        t.ticketId,
        kind,
        f.l1.userId,
      ]),
      kind,
    ).rejects.toThrow(/hdt_ticket_events_c3|check constraint/);
  // Внутренними они пишутся, клиент их не видит; статус клиенту виден.
  for (const [kind, internal] of [
    ['priority', true],
    ['status', false],
  ] as const)
    await run(f.l1.actor, `insert into hdt_ticket_events (org_id, ticket_id, kind, actor_type, actor_id, is_internal) values ($1, $2, $3, 'staff', $4, $5)`, [
      f.orgA.orgId,
      t.ticketId,
      kind,
      f.l1.userId,
      internal,
    ]);
  const seen = (await rows(f.aUser.actor, `select kind from hdt_ticket_events where ticket_id = $1 order by kind`, [t.ticketId])).map((r) => r.kind);
  expect(seen).toEqual(['created', 'status']);
});

test('повтор отправки (план W9, задача 1b): только admin, только failed без приёма сервисом -> queued с нулём попыток, другие колонки не меняются', async () => {
  const f = await seedTwoOrgs();
  const payload = JSON.stringify({ template: 'ticket_reply', number: 1, title: 'x', url: '/tickets' });
  const put = async (status: string, sentOn: boolean) =>
    (
      await pools.root.query(
        `insert into hdn_outbox (ticket_id, channel, recipient_kind, recipient_user_id, template, payload, status, attempts, last_error, sent_on, external_id)
         values ($1, 'email', 'user', $2, 'ticket_reply', $3, $4, 6, 'код 503', case when $5 then now() end, case when $5 then gen_random_uuid()::text end) returning outbox_id`,
        [f.tickets.aOrg.ticketId, f.aUser.userId, payload, status, sentOn],
      )
    ).rows[0].outbox_id as string;
  const state = (id: string) => pools.root.query(`select status, attempts, template, recipient, payload, last_error from hdn_outbox where outbox_id = $1`, [id]).then((r) => r.rows[0]);
  const failed = await put('failed', false);
  const before = await state(failed);
  const requeue = `update hdn_outbox set status = 'queued', attempts = 0, next_attempt_on = now() where outbox_id = $1`;
  const admin = f.adminStaff.actor;

  // Не admin: ни один сотрудник, клиент и AI-сотрудник строку не видят для изменения.
  for (const role of ['agent_l1', 'agent_l2', 'care', 'product'] as const) expect(await run((await staffWithRole(role)).actor, requeue, [failed]), role).toBe(0);
  expect(await run(f.l1.actor, requeue, [failed])).toBe(0);
  expect(await run(f.aUser.actor, requeue, [failed])).toBe(0);
  expect(await state(failed)).toEqual(before);

  // admin: другой статус или попытки не ноль не проходят проверку политики.
  for (const change of [`status = 'sent', attempts = 0`, `status = 'delivered', attempts = 0`, `status = 'skipped', attempts = 0`, `status = 'queued', attempts = 3`, `status = 'failed', attempts = 0`])
    await expect(run(admin, `update hdn_outbox set ${change} where outbox_id = $1`, [failed]), change).rejects.toThrow(/row-level security/);
  // admin: другие колонки не меняются даже вместе с разрешённым переходом.
  for (const change of [
    `template = 'ticket_created'`,
    `payload = '{"template":"ticket_reply","body":"подмена"}'`,
    `recipient = 'attacker@evil.example'`,
    `recipient_user_id = '${f.bUser.userId}'`,
    `ticket_id = '${f.tickets.bOrg.ticketId}'`,
    `channel = 'telegram'`,
    `locale = 'en'`,
    `external_id = 'x'`,
    `last_error = null`,
    `sent_on = now()`,
    `created_on = now() - interval '1 day'`,
  ])
    await expect(run(admin, `update hdn_outbox set status = 'queued', attempts = 0, ${change} where outbox_id = $1`, [failed]), change).rejects.toThrow(/при повторе отправки меняются только/);
  expect(await state(failed)).toEqual(before);

  // admin: строка не в failed или уже принятая сервисом (отказ, жалоба) не меняется.
  for (const [status, sentOn] of [['queued', false], ['sent', true], ['delivered', true], ['skipped', false], ['failed', true]] as const) {
    const id = await put(status, sentOn);
    expect(await run(admin, requeue, [id]), `${status} ${sentOn}`).toBe(0);
  }

  // admin: время попытки не дальше минуты от текущего момента (миграция 0139, решение 0186).
  for (const when of [`now() + interval '2 minutes'`, `'2100-01-01'`])
    await expect(run(admin, `update hdn_outbox set status = 'queued', attempts = 0, next_attempt_on = ${when} where outbox_id = $1`, [failed]), when).rejects.toThrow(/время попытки/);
  // admin: письмо старше 7 суток и строка Telegram, вместо которой уже ушло запасное письмо, не повторяются.
  const old = await put('failed', false);
  const client = await pools.root.connect();
  try {
    // Время создания ставит триггер отметок: правка мимо триггеров.
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(`update hdn_outbox set created_on = now() - interval '8 days' where outbox_id = $1`, [old]);
    await client.query('commit');
  } finally {
    client.release();
  }
  await expect(run(admin, requeue, [old])).rejects.toThrow(/старше 7 суток/);
  const telegram = await put('failed', false);
  await pools.root.query(`update hdn_outbox set channel = 'telegram' where outbox_id = $1`, [telegram]);
  const fallback = await put('sent', true);
  await pools.root.query(`update hdn_outbox set fallback_for = $1 where outbox_id = $2`, [telegram, fallback]);
  await expect(run(admin, requeue, [telegram])).rejects.toThrow(/запасное письмо/);
  expect(await state(failed)).toEqual(before);

  // Разрешённый переход.
  expect(await run(admin, requeue, [failed])).toBe(1);
  expect(await state(failed)).toMatchObject({ status: 'queued', attempts: 0, template: 'ticket_reply', last_error: 'код 503' });
  // Уже в очереди: второй раз admin строку не меняет; система по-прежнему ведёт отправку.
  expect(await run(admin, requeue, [failed])).toBe(0);
  expect(await run({ type: 'system', job: 'outbox.dispatch' }, `update hdn_outbox set status = 'sent', attempts = 1, sent_on = now(), last_error = null where outbox_id = $1`, [failed])).toBe(1);
});

test('признак и итог черновика проблемы (план W9, задача 3; миграция 0138): сотрудник их не задаёт при вставке и не правит, итог ставится только выходом из черновика', async () => {
  const f = await seedTwoOrgs();
  const care = (await staffWithRole('care')).actor;
  const insert = (actor: Actor, columns: string, values: string) =>
    asActor(pools.app, actor, (c) => c.query(`insert into hdp_problems (internal_title, status${columns}) values ('Проблема'${values}) returning problem_id`)).then((r) => r.rows[0].problem_id as string);
  // Вставка: сотрудник не ставит признак черновика AI-сотрудника и итог черновика.
  await expect(insert(care, ', is_agent_draft', `, 'investigating', true`)).rejects.toThrow(/признак черновика/);
  await expect(insert(care, ', draft_outcome', `, 'investigating', 'accepted'`)).rejects.toThrow(/итог черновика/);
  const active = await insert(care, '', `, 'investigating'`);
  // Правка: признак не меняется, итог у проблемы не из черновика не ставится.
  const set = (actor: Actor, id: string, change: string) => run(actor, `update hdp_problems set ${change} where problem_id = $1`, [id]);
  await expect(set(care, active, 'is_agent_draft = true')).rejects.toThrow(/признак черновика/);
  await expect(set(care, active, `draft_outcome = 'accepted'`)).rejects.toThrow(/итог черновика/);
  await expect(set(f.adminStaff.actor, active, `status = 'closed', draft_outcome = 'rejected'`)).rejects.toThrow(/итог черновика/);

  // Черновик AI-сотрудника: принятие ставит accepted, после него итог не меняется и не снимается.
  const draft = (await pools.root.query(`insert into hdp_problems (internal_title, status, is_agent_draft) values ('Черновик', 'draft', true) returning problem_id`)).rows[0].problem_id as string;
  await expect(set(care, draft, `status = 'investigating', draft_outcome = 'rejected'`)).rejects.toThrow(/итог черновика/);
  await expect(set(care, draft, 'is_agent_draft = false')).rejects.toThrow(/признак черновика/);
  expect(await set(care, draft, `status = 'investigating', draft_outcome = 'accepted'`)).toBe(1);
  for (const change of [`draft_outcome = null`, `draft_outcome = 'rejected', status = 'closed'`]) await expect(set(care, draft, change), change).rejects.toThrow(/итог черновика/);
  // Обычная работа с принятой проблемой проходит.
  expect(await set(care, draft, `status = 'fixing'`)).toBe(1);
  expect((await pools.root.query(`select is_agent_draft, draft_outcome from hdp_problems where problem_id = $1`, [draft])).rows[0]).toEqual({ is_agent_draft: true, draft_outcome: 'accepted' });
});

// --- Пространства знаний (веха K0, задачи 2 и 3; ТЗ 18.5, K-I3..K-I6; решения 0188 и 0191) ---

const knowledgeSpace = (code: string) => pools.root.query(`select space_id from hdk_spaces where code = $1`, [code]).then((r) => r.rows[0].space_id as string);

/** Опубликованное решение со всеми дочерними строками суперпользователем. */
async function publishedSolution(audience: 'clients' | 'internal', orgId: string, ticketId: string) {
  const doc = '{"version":1,"blocks":[]}';
  const a = (await pools.root.query(`insert into hdk_articles (audience, original_locale) values ($1, 'ru') returning article_id, number`, [audience])).rows[0];
  const v = (await pools.root.query(`insert into hdk_article_versions (article_id, locale, number, title, doc, state) values ($1, 'ru', 1, 'Решение', $2, 'published') returning version_id`, [a.article_id, doc])).rows[0];
  await pools.root.query(`insert into hdk_article_translations (article_id, locale, published_version_id, slug) values ($1, 'ru', $2, 'reshenie')`, [a.article_id, v.version_id]);
  const p = (
    await pools.root.query(
      `insert into hdk_published (article_id, article_number, locale, version_id, audience, title, doc, body_text, slug, original_locale)
       values ($1, $2, 'ru', $3, $4, 'Решение', $5, 'Текст', 'reshenie', 'ru') returning published_id`,
      [a.article_id, a.number, v.version_id, audience, doc],
    )
  ).rows[0];
  await pools.root.query(
    `insert into hdk_search_documents (published_id, ref_id, kind, article_type, locale, title, body_text, audience) values ($1, $2, 'article', 'solution', 'ru', 'Решение', 'Текст', $3)`,
    [p.published_id, a.article_id, audience],
  );
  await pools.root.query(`insert into hdk_article_sources (org_id, article_id, ticket_id) values ($1, $2, $3)`, [orgId, a.article_id, ticketId]);
  await pools.root.query(`insert into hdk_article_files (article_id, storage_key, file_name, mime, size) values ($1, 'kb/2', 'b.png', 'image/png', 10)`, [a.article_id]);
  // Заметка для сотрудников (веха K1, задача 7): видна только по уровню в пространстве статьи.
  await pools.root.query(`insert into hdk_staff_notes (article_id, body) values ($1, 'Заметка для сотрудников')`, [a.article_id]);
  return { articleId: a.article_id as string, versionId: v.version_id as string, publishedId: p.published_id as string };
}

const KNOWLEDGE_ROWS = [
  'select 1 from hdk_articles where article_id = $1',
  'select 1 from hdk_article_versions where article_id = $1',
  'select 1 from hdk_article_translations where article_id = $1',
  'select 1 from hdk_article_sources where article_id = $1',
  'select 1 from hdk_article_files where article_id = $1',
  'select 1 from hdk_published where article_id = $1',
  'select 1 from hdk_search_documents where ref_id = $1',
  // Сигнатура ошибки решения и исходы подсказки, где решение показано (находка B11 проверки K0, решение 0199):
  // сотрудник без доступа к пространству их не видит. Организации сигнатуры проверяет сам тест.
  'select 1 from hdk_error_signatures where article_id = $1',
  'select 1 from hdk_deflection_events where $1 = any (shown_article_ids)',
  // Заметки для сотрудников (веха K1, задача 7, решение 0207).
  'select 1 from hdk_staff_notes where article_id = $1',
];

// Веха K2, задача 3 (ТЗ 18.5; решение владельца 0220, п. 2, вариант Б; решение 0211): в K0 уровни повторяли права этапа 1
// во всех пространствах; с K2 agent_l2 в Справке рецензент, product рецензент в Справке и "Для клиентов".
test('уровни ролей в пространствах по умолчанию по ТЗ 18.5, вариант Б', async () => {
  for (const [role, help, clients, internal] of [
    ['agent_l1', 2, 2, 2],
    ['agent_l2', 3, 4, 4],
    ['care', 4, 4, 4],
    ['product', 3, 3, 1],
    ['admin', 5, 5, 5],
  ] as const) {
    const actor = (await staffWithRole(role)).actor;
    for (const [code, expected] of [['help', help], ['clients', clients], ['internal', internal]] as const)
      expect((await rows(actor, `select app.kb_level($1::uuid) as level`, [await knowledgeSpace(code)]))[0].level, `${role} ${code}`).toBe(expected);
  }
});

test('staff without access to a space reads zero articles, versions, translations, sources, files, published and search rows of it (K-I4)', async () => {
  const f = await seedTwoOrgs();
  const solution = await publishedSolution('internal', f.orgA.orgId, f.tickets.aOrg.ticketId);
  const sig = (await pools.root.query(`insert into hdk_error_signatures (article_id, signature) values ($1, repeat('c', 32)) returning signature_id`, [solution.articleId])).rows[0].signature_id;
  await pools.root.query(`insert into hdk_signature_orgs (org_id, signature_id) values ($1, $2)`, [f.orgA.orgId, sig]);
  await pools.root.query(`insert into hdk_deflection_events (org_id, user_id, session_id, query_hash, shown_article_ids) values ($1, $2, uuidv7(), repeat('f', 64), array[$3::uuid])`, [
    f.orgA.orgId,
    f.aUser.userId,
    solution.articleId,
  ]);
  const blind = await staffWithRole('care');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 0)`, [await knowledgeSpace('internal'), blind.userId]);
  // Сигнатура без решения и исход без показанных решений видны по-прежнему.
  await pools.root.query(`insert into hdk_error_signatures (signature) values (repeat('d', 32))`);
  expect((await rows(blind.actor, `select signature from hdk_error_signatures`)).map((r) => r.signature)).toEqual(['d'.repeat(32)]);
  for (const sql of KNOWLEDGE_ROWS) {
    expect((await rows(f.l1.actor, sql, [solution.articleId])).length, `${sql} первой линией`).toBe(1);
    expect(await rows(blind.actor, sql, [solution.articleId]), `${sql} без доступа`).toEqual([]);
    // И ничего не меняет: строк для изменения политика не отдаёт.
  }
  expect(await run(blind.actor, `update hdk_articles set module_id = null where article_id = $1`, [solution.articleId])).toBe(0);
  expect(await run(blind.actor, `delete from hdk_published where article_id = $1`, [solution.articleId])).toBe(0);
  expect(await run(blind.actor, `update hdk_error_signatures set sample_code = 'x' where article_id = $1`, [solution.articleId])).toBe(0);
  expect(await rows(f.l1.actor, `select 1 from hdk_signature_orgs where signature_id = $1`, [sig])).toHaveLength(1);
  expect(await rows(blind.actor, `select 1 from hdk_signature_orgs where signature_id = $1`, [sig])).toEqual([]);
  // Привязать к своему решению сигнатуру, которая скрыта у решения закрытого пространства, нельзя: "занята", номер не
  // раскрывается, повтор привязки не зацикливается.
  const own = (await pools.root.query(`insert into hdk_articles (audience, original_locale) values ('clients', 'ru') returning article_id`)).rows[0].article_id as string;
  const bound = await withActor(blind.actor, (tx) => bindSignatureTx(tx, own, { signature: 'c'.repeat(32), code: '', sample: '' }));
  expect(bound).toEqual({ status: 'taken', number: 0 });
  expect((await pools.root.query(`select article_id from hdk_error_signatures where signature = repeat('c', 32)`)).rows).toEqual([{ article_id: solution.articleId }]);
});

// Волна W15, строка A1.1 (решение владельца 0221; решение 0224): сигнатуры ошибок и очередь кандидатов идут от уровня в
// пространстве, а не от роли этапа 1. Расширение: рецензент (3) без роли черновика пишет сигнатуры своего пространства.
// Всё остальное строже прежнего: роль без уровня автора в пространстве не даёт ничего.
test('error signatures and solution candidates follow the space level, not the stage 1 role (0221)', async () => {
  const f = await seedTwoOrgs();
  const clients = (await pools.root.query(`insert into hdk_articles (audience, original_locale) values ('clients', 'ru') returning article_id`)).rows[0].article_id as string;
  const internal = (await pools.root.query(`insert into hdk_articles (audience, original_locale) values ('internal', 'ru') returning article_id`)).rows[0].article_id as string;
  const candidate = (await pools.root.query(`insert into hda_solution_candidates (locale, title) values ('ru', 'Кандидат') returning candidate_id`)).rows[0].candidate_id as string;
  await pools.root.query(`insert into hda_candidate_sources (org_id, candidate_id, ticket_id) values ($1, $2, $3)`, [f.orgA.orgId, candidate, f.tickets.aOrg.ticketId]);
  const insert = `insert into hdk_error_signatures (article_id, signature) values ($1, repeat($2, 32))`;
  const QUEUE = ['select 1 from hda_solution_candidates', 'select 1 from hda_candidate_sources'];

  // product: рецензент (3) в "Для клиентов", читатель (1) во "Внутреннем".
  const product = (await staffWithRole('product')).actor;
  expect(await run(product, insert, [clients, '1'])).toBe(1);
  await expect(run(product, insert, [internal, '2'])).rejects.toThrow(/row-level security/);
  expect(await run(product, `update hdk_error_signatures set article_id = null where signature = repeat('1', 32)`)).toBe(1);
  await expect(run(product, `update hdk_error_signatures set article_id = $1 where signature = repeat('1', 32)`, [internal])).rejects.toThrow(/row-level security/);
  for (const sql of QUEUE) expect(await rows(product, sql), `${sql} product`).toEqual([]);
  expect(await run(product, `update hda_solution_candidates set title = 'x'`)).toBe(0);

  // Первая линия: автор (2) с ролью этапа 1, права прежние.
  expect(await run(f.l1.actor, insert, [internal, '3'])).toBe(1);
  for (const sql of QUEUE) expect(await rows(f.l1.actor, sql), `${sql} первая линия`).toHaveLength(1);

  // Автор без роли этапа 1 (product с личным уровнем 2 во всех пространствах): ни сигнатур, ни очереди.
  const author = await staffWithRole('product');
  for (const code of ['help', 'clients', 'internal']) await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 2)`, [await knowledgeSpace(code), author.userId]);
  await expect(run(author.actor, insert, [clients, '4'])).rejects.toThrow(/row-level security/);
  await expect(run(author.actor, `insert into hdk_error_signatures (signature) values (repeat('5', 32))`)).rejects.toThrow(/row-level security/);
  expect(await run(author.actor, `update hdk_error_signatures set sample_code = 'x' where signature = repeat('1', 32)`)).toBe(0);
  for (const sql of QUEUE) expect(await rows(author.actor, sql), `${sql} автор без роли`).toEqual([]);

  // Роль этапа 1 с личным уровнем читателя (1): до миграции писала по роли, теперь нет.
  const reader = await staffWithRole('care');
  for (const code of ['clients', 'internal']) await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 1)`, [await knowledgeSpace(code), reader.userId]);
  await expect(run(reader.actor, insert, [clients, '6'])).rejects.toThrow(/row-level security/);
  for (const sql of QUEUE) expect(await rows(reader.actor, sql), `${sql} читатель с ролью`).toEqual([]);
  expect(await run(reader.actor, `update hda_solution_candidates set title = 'x'`)).toBe(0);

  // Клиент и посетитель не видят и не пишут ничего, как раньше.
  for (const sql of [...QUEUE, 'select 1 from hdk_error_signatures']) expect(await rows(f.aUser.actor, sql), `${sql} клиент`).toEqual([]);
  await expect(run(f.aUser.actor, insert, [clients, '7'])).rejects.toThrow(/row-level security/);
  expect((await pools.root.query(`select title from hda_solution_candidates`)).rows).toEqual([{ title: 'Кандидат' }]);
});

test('author level cannot publish (K-I5)', async () => {
  const f = await seedTwoOrgs();
  const clients = await knowledgeSpace('clients');
  // care с личным уровнем автора в "Для клиентов": черновик пишет, опубликовать не может, хотя роль публикующая.
  const care = await staffWithRole('care');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 2)`, [clients, care.userId]);
  const a = (await rows(care.actor, `insert into hdk_articles (audience, original_locale) values ('clients', 'ru') returning article_id, number`))[0];
  const v = (await rows(care.actor, `insert into hdk_article_versions (article_id, locale, number, title, doc) values ($1, 'ru', 1, 'Черновик', '{"version":1,"blocks":[]}') returning version_id`, [a.article_id]))[0];
  await expect(run(care.actor, `update hdk_article_versions set state = 'published' where version_id = $1`, [v.version_id])).rejects.toThrow(/row-level security/);
  await expect(
    run(
      care.actor,
      `insert into hdk_published (article_id, article_number, locale, version_id, audience, title, doc, body_text, slug, original_locale) values ($1, $2, 'ru', $3, 'clients', 'Т', '{"version":1,"blocks":[]}', 'т', 't', 'ru')`,
      [a.article_id, a.number, v.version_id],
    ),
  ).rejects.toThrow(/row-level security/);
  // Во "Внутреннем" у care по-прежнему уровень публикующего.
  const solution = await publishedSolution('internal', f.orgA.orgId, f.tickets.aOrg.ticketId);
  expect(await run(care.actor, `delete from hdk_published where article_id = $1`, [solution.articleId])).toBe(1);
});

test('public article in the internal space is refused by the database (K-I6)', async () => {
  const internal = await knowledgeSpace('internal');
  await expect(pools.root.query(`insert into hdk_articles (audience, original_locale, space_id) values ('clients', 'ru', $1)`, [internal])).rejects.toThrow(/hdk_articles_c11/);
  // Аудитория public шире любого пространства, кроме Справки: отказ базы (с K2 запрет 0199 заменён инвариантом
  // публичной копии, решение 0212; отказ остаётся, теперь по ограничению).
  await expect(pools.root.query(`insert into hdk_articles (audience, original_locale, space_id) values ('public', 'ru', $1)`, [internal])).rejects.toThrow(/hdk_articles_c11/);
  await expect(withPublicAudience(`insert into hdk_articles (audience, original_locale, space_id) values ('public', 'ru', $1)`, [internal])).rejects.toThrow(/hdk_articles_c/);
  // Публичная статья по умолчанию в Справке; перенести её во "Внутреннее", не сузив аудиторию, нельзя.
  const a = (await withPublicAudience(`insert into hdk_articles (audience, original_locale) values ('public', 'ru') returning article_id, space_id`))[0];
  expect(a.space_id).toBe(await knowledgeSpace('help'));
  await expect(pools.root.query(`update hdk_articles set space_id = $2 where article_id = $1`, [a.article_id, internal])).rejects.toThrow(/hdk_articles_c11/);
});

test('client and public read zero rows of hdk_articles, hdk_article_versions and hdk_staff_notes (K-I3)', async () => {
  const f = await seedTwoOrgs();
  await publishedSolution('clients', f.orgA.orgId, f.tickets.aOrg.ticketId);
  // Заметки для сотрудников (веха K1, задача 7): ТЗ K-I3 называет kb_staff_notes.
  for (const table of ['hdk_articles', 'hdk_article_versions', 'hdk_staff_notes']) {
    expect(await rows(f.aUser.actor, `select 1 from ${table}`), `${table} клиентом`).toEqual([]);
    // Актор public (веха K0, поток A) задаётся здесь значением базы: в K0 его строит только hdk/api/public.ts.
    const client = await pools.app.connect();
    try {
      await client.query('begin');
      await client.query(`select set_config('app.actor_type', 'public', true)`);
      expect((await client.query(`select 1 from ${table}`)).rows, `${table} посетителем`).toEqual([]);
    } finally {
      await client.query('rollback');
      client.release();
    }
  }
});

// --- Рецензии и замечания (веха K2, задача 2; ТЗ 18.8 строки 4376-4377: "Только С"; K-I3, K-I4) ---

/** Строка рецензии и замечание с ответом к версии решения, суперпользователем. */
async function reviewRows(solution: { articleId: string; versionId: string }, reviewerId: string): Promise<void> {
  await pools.root.query(`insert into hdk_reviews (article_id, version_id, locale, reviewer_id, round, step) values ($1, $2, 'ru', $3, 1, 1)`, [solution.articleId, solution.versionId, reviewerId]);
  const c = (
    await pools.root.query(`insert into hdk_review_comments (article_id, version_id, locale, block_id, body, author_id) values ($1, $2, 'ru', 'pblock0001', 'Замечание', $3) returning comment_id`, [
      solution.articleId,
      solution.versionId,
      reviewerId,
    ])
  ).rows[0].comment_id;
  await pools.root.query(`insert into hdk_review_comments (article_id, version_id, locale, parent_id, body) values ($1, $2, 'ru', $3, 'Ответ')`, [solution.articleId, solution.versionId, c]);
}

test('client and public read zero rows of hdk_reviews and hdk_review_comments (K-I3)', async () => {
  const f = await seedTwoOrgs();
  const solution = await publishedSolution('clients', f.orgA.orgId, f.tickets.aOrg.ticketId);
  await reviewRows(solution, f.l1.userId);
  for (const table of ['hdk_reviews', 'hdk_review_comments']) {
    expect((await rows(f.l1.actor, `select 1 from ${table}`)).length, `${table} сотрудником`).toBeGreaterThan(0);
    expect(await rows(f.aUser.actor, `select 1 from ${table}`), `${table} клиентом`).toEqual([]);
    expect(await rows(f.aAdmin.actor, `select 1 from ${table}`), `${table} администратором клиента`).toEqual([]);
    const client = await pools.app.connect();
    try {
      await client.query('begin');
      await client.query(`select set_config('app.actor_type', 'public', true)`);
      expect((await client.query(`select 1 from ${table}`)).rows, `${table} посетителем`).toEqual([]);
    } finally {
      await client.query('rollback');
      client.release();
    }
  }
  // И ничего не пишут: у клиента нет политик на эти таблицы.
  await expect(
    run(f.aUser.actor, `insert into hdk_reviews (article_id, version_id, locale, reviewer_id, round, step) values ($1, $2, 'ru', $3, 2, 1)`, [solution.articleId, solution.versionId, f.l1.userId]),
  ).rejects.toThrow(/row-level security/);
  await expect(
    run(f.aUser.actor, `insert into hdk_review_comments (article_id, version_id, locale, block_id, body) values ($1, $2, 'ru', 'pblock0002', 'Клиент')`, [solution.articleId, solution.versionId]),
  ).rejects.toThrow(/row-level security/);
});

test('staff without access to a space reads zero reviews and comments of it (K-I4)', async () => {
  const f = await seedTwoOrgs();
  const solution = await publishedSolution('internal', f.orgA.orgId, f.tickets.aOrg.ticketId);
  await reviewRows(solution, f.l1.userId);
  const blind = await staffWithRole('care');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 0)`, [await knowledgeSpace('internal'), blind.userId]);
  for (const sql of ['select 1 from hdk_reviews where article_id = $1', 'select 1 from hdk_review_comments where article_id = $1']) {
    expect((await rows(f.l1.actor, sql, [solution.articleId])).length, `${sql} первой линией`).toBeGreaterThan(0);
    expect(await rows(blind.actor, sql, [solution.articleId]), `${sql} без доступа`).toEqual([]);
  }
  expect(await run(blind.actor, `update hdk_reviews set state = 'cancelled' where article_id = $1`, [solution.articleId])).toBe(0);
  expect(await run(blind.actor, `update hdk_review_comments set resolved_on = now() where article_id = $1`, [solution.articleId])).toBe(0);
});

// HDA2, часть Ж (ответ владельца на вопрос 9, решение 0568): предложения разбора закрывают сотрудники, которые ведут
// обращения, и sales; product только читает.
test('предложения разбора: sales и первая линия закрывают, product нет', async () => {
  const f = await seedTwoOrgs();
  const run = (await pools.root.query(`insert into hda_runs (org_id, purpose, model, outcome) values ($1, 'first_line', 'stub-model', 'ok') returning run_id`, [f.orgA.orgId])).rows[0].run_id;
  const add = async (field: string) =>
    (await pools.root.query(`insert into hda_triage_suggestions (org_id, ticket_id, run_id, field, value) values ($1, $2, $3, $4, 'текст') returning suggestion_id`, [f.orgA.orgId, f.tickets.aOrg.ticketId, run, field])).rows[0]
      .suggestion_id as string;
  const close = (actor: Actor, id: string) => runSql(actor, `update hda_triage_suggestions set status = 'rejected', decided_on = now() where suggestion_id = $1`, [id]);
  const product = (await staffWithRole('product')).actor;
  const sales = (await staffWithRole('sales')).actor;
  expect(await close(product, await add('summary'))).toBe(0);
  expect(await close(sales, await add('title'))).toBe(1);
  expect(await close(f.l1.actor, await add('type'))).toBe(1);
});
