import type { QueryResult } from 'pg';
import type { AgentActor } from '@/db/with-actor';
import { solutionSlug } from '@/modules/hdk/slug';
import { pools } from '../helpers/db';
import { SEALED, seedTwoOrgs } from './fixture';

// Строки во все таблицы, чтобы "пусто" означало "закрыто политикой", а не "в таблице ничего нет".
export async function seedEverything() {
  const f = await seedTwoOrgs();
  await pools.root.query("insert into hdt_channel_limits(user_id,source,capacity) values ($1,'portal',4)", [f.l1.userId]);
  await pools.root.query("insert into hdt_topics(owner_id,name,terms) values ($1,'Проверка','обмен')", [f.adminStaff.userId]);
  await pools.root.query("insert into hdt_team_items(ticket_id,kind,body) values ($1,'step','Проверка')", [f.tickets.aOrg.ticketId]);
  await pools.root.query(`insert into hdt_repeat_reviews(ticket_id, next_id, reviewer_id, verdict, basis, expires_on)
    values ($1,$2,$3,'different','author',now() + interval '90 days')`, [f.tickets.aOrg.ticketId, f.tickets.aPrivate.ticketId, f.adminStaff.userId]);
  for (const client of [f.aUser, f.bUser]) {
    await pools.root.query(`insert into hdk_exports (requested_by, actor_kind, org_id, target, target_number, locale, format)
      values ($1, 'client', $2, 'article', 1, 'ru', 'pdf')`, [client.userId, client.actor.orgId]);
  }
  await pools.root.query(`with run as (
    insert into hdk_import_runs (space_id, source, locale, started_by)
    select space_id, 'markdown', 'ru', $1 from hdk_spaces where code = 'help' returning run_id
  ) insert into hdk_import_items (run_id, source_ref, status) select run_id, 'lesson.md', 'skipped' from run`, [f.l1.userId]);
  await pools.root.query(`insert into hdr_product_modules (code, name) values ('orders', '{"ru": "Заказы"}')`);
  // Список подавления (план HDN1, часть Е, миграция 0522): адрес после постоянной недоставки.
  await pools.root.query(`insert into hdn_suppressions (address, reason) values ('gone@bounce.test', 'bounce')`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('ai.enabled', 'true')`);
  await pools.root.query(`insert into hdr_business_calendars (code, timezone, week_hours) values ('default', 'Asia/Tashkent', '{"0": null}')`);
  await pools.root.query(`insert into hdt_saved_filters (owner_id, name, query) values ($1, 'Мои', '{"queue": "mine"}')`, [f.l1.userId]);
  await pools.root.query(`insert into hdt_queue_views (owner_id, hidden_columns) values ($1, '{assignee}')`, [f.l1.userId]);
  await pools.root.query(`insert into hdt_ticket_reads (ticket_id, user_id, seen_on) values ($1, $2, now())`, [f.tickets.aOrg.ticketId, f.l1.userId]);
  await pools.root.query(
    `insert into hdt_ticket_line_transfers (ticket_id, from_line, to_line, reason_code, checked, needed, by_user, pickup_due_on)
     values ($1, 'l1', 'l2', 'other', 'Проверено', 'Нужно', $2, now())`,
    [f.tickets.aOrg.ticketId, f.l1.userId],
  );
  await pools.root.query(`insert into hdr_reply_templates (shortcut, title, body) values ('greet', 'Приветствие', '{"ru": "Здравствуйте"}')`);
  await pools.root.query(`insert into hdr_l1_playbooks (ticket_type, body, owner_id) values ('bug', '- Версия', $1)`, [f.care.userId]);
  await pools.root.query(`insert into hdt_reply_drafts (ticket_id, user_id, body) values ($1, $2, 'Черновик')`, [f.tickets.aOrg.ticketId, f.l1.userId]);
  await pools.root.query(`insert into hdt_ticket_presence (ticket_id, user_id, mode, expires_on) values ($1, $2, 'viewing', now() + interval '1 minute')`, [
    f.tickets.aOrg.ticketId,
    f.l1.userId,
  ]);
  // Доступность сотрудника для онлайн-чата (веха C3, миграция 0271): "Не на линии", чтобы не влиять на распределение.
  await pools.root.query(`insert into hdt_agent_availability (user_id, status) values ($1, 'offline')`, [f.care.userId]);
  await pools.root.query(
    `insert into hdt_mentions (message_id, user_id) select message_id, $2 from hdt_ticket_messages where ticket_id = $1 and is_internal limit 1`,
    [f.tickets.aOrg.ticketId, f.care.userId],
  );
  await pools.root.query(
    `insert into hdr_sla_policies (priority, first_response_minutes, resolution_minutes, calendar_id) select 'p1', 15, 180, calendar_id from hdr_business_calendars`,
  );
  await pools.root.query(
    `insert into hdr_sla_category_policies (category, priority, first_response_minutes, resolution_minutes) values ('A', 'p1', 10, 120), ('D', 'p1', 60, 600)`,
  );
  // Организация A категории A: клиент видит сроки своей категории и не видит сроки категории D (план HDR1, Б4).
  await pools.root.query(`update hdu_organizations set category = 'A' where org_id = $1`, [f.orgA.orgId]);
  await pools.root.query(
    `insert into hdc_audit_log (org_id, actor_type, action, object_type) values ($1, 'system', 'org.provisioned', 'organization')`,
    [f.orgA.orgId],
  );
  await pools.root.query(`insert into hdc_rate_limits (code, window_on, hits) values ('x:1', now(), 1)`);
  await pools.root.query(`insert into hdc_ops_alerts (code, last_sent_on) values ('outbox_failed', now())`);
  await pools.root.query(`insert into hdc_ops_backups (kind, size_bytes, finished_on) values ('dump', 1024, now())`);
  await pools.root.query(`insert into hdc_ops_heartbeats (process, beat_on) values ('worker', now()) on conflict do nothing`);
  await pools.root.query(`insert into hdc_ops_host_marks (host, disk_pct, mem_pct, cpu_pct, marked_on) values ('hub-test', 10, 20, 30, now()) on conflict do nothing`);
  await pools.root.query(
    `insert into hdu_email_tokens (user_id, email, token_hash, expires_on)
     values ($1, 'a@acme.test', encode(sha256('t'::bytea), 'hex'), now() + interval '1 hour')`,
    [f.aUser.userId],
  );
  await pools.root.query(
    `insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on)
     values ($1, 'telegram', '777001', '@a', 'linked', now()), ($2, 'telegram', '777002', '@b', 'linked', now())`,
    [f.aUser.userId, f.bUser.userId],
  );
  await pools.root.query(
    `insert into hdu_link_codes (user_id, kind, code_hash, expires_on) values ($1, 'telegram', encode(sha256('l'::bytea), 'hex'), now() + interval '10 minutes')`,
    [f.aUser.userId],
  );
  await pools.root.query(
    `insert into hdu_login_codes (user_id, channel, code_hash, expires_on) values ($1, 'telegram', encode(sha256('g'::bytea), 'hex'), now() + interval '10 minutes')`,
    [f.aUser.userId],
  );
  // Каналы связи (веха C0): аккаунт заглушки, личный диалог клиента A, связь с обращением, ссылка и сырое событие.
  await pools.root.query(
    `with account as (
       insert into hdh_accounts (kind, name, webhook_key_hash) values ('test', 'Заглушка', encode(sha256('k'::bytea), 'hex')) returning account_id
     ), thread as (
       insert into hdh_threads (account_id, kind, external_id, user_id) select account_id, 'private', 'chat-a', $1 from account returning thread_id, account_id
     ), link as (
       insert into hdh_ticket_links (ticket_id, thread_id) select $2, thread_id from thread returning thread_id
     ), ref as (
       insert into hdh_message_refs (thread_id, ticket_id, external_message_id, direction) select thread_id, $2, 'm-1', 'in' from thread returning thread_id
     )
     insert into hdh_inbound (account_id, external_event_id, raw, thread_id, ticket_id) select account_id, 'e-1', '{"id": "e-1"}', thread_id, $2 from thread`,
    [f.aUser.userId, f.tickets.aOrg.ticketId],
  );
  // Шаблон WhatsApp (веха C5) у аккаунта заглушки.
  await pools.root.query(`insert into hdh_wa_templates (account_id, name, locale, category, status) select account_id, 'smartup_ticket_answer', 'ru', 'UTILITY', 'APPROVED' from hdh_accounts limit 1`);
  await pools.root.query(`insert into hdh_channel_usage (account_id, month, category, count, est_cost) select account_id, date_trunc('month', now())::date, 'service', 1, 0.004 from hdh_accounts limit 1`);
  // Звонок АТС (веха C6) по обращению клиента A с подсказкой по номеру и внутренний номер сотрудника.
  await pools.root.query(
    `with account as (
       insert into hdh_accounts (kind, name, webhook_key_hash) values ('pbx', 'АТС', encode(sha256('pbx'::bytea), 'hex')) returning account_id
     )
     insert into hdh_calls (account_id, external_call_id, direction, client_number, user_id, org_id, ticket_id, status, started_on) select account_id, 'call-1', 'in', '+998901110099', $1, $2, $3, 'missed', now() from account`,
    [f.aUser.userId, f.orgA.orgId, f.tickets.aOrg.ticketId],
  );
  await pools.root.query(`insert into hdh_staff_extensions (user_id, extension, account_id) select $1, '101', account_id from hdh_accounts where kind = 'pbx'`, [f.care.userId]);
  // Секрет аккаунта (миграция 0320, план EXT1-2): ключ API АТС только зашифрованным.
  await pools.root.query(`insert into hdh_account_secrets (account_id, name, sealed) select account_id, 'api_key', 'v1.aaaa.bbbb.cccc' from hdh_accounts where kind = 'pbx'`);
  // Профиль АТС и чат сайта с адресом сайта (миграция 0321, план EXT1-3).
  await pools.root.query(`insert into hdh_account_profiles (account_id, purpose, queue, ai_enabled) select account_id, 'sales', 'care', false from hdh_accounts where kind = 'pbx'`);
  await pools.root.query(
    `with site as (
       insert into hdh_accounts (kind, name, webhook_key_hash, embed_key) values ('webchat_site', 'Сайт', encode(sha256('site'::bytea), 'hex'), repeat('c', 32)) returning account_id
     )
     insert into hdh_account_origins (account_id, origin) select account_id, 'https://seed.smartup.example' from site`,
  );
  // Ссылка на запись и машинная расшифровка этого звонка (веха C7): ссылка только зашифрованной.
  await pools.root.query(
    `insert into hdh_call_recordings (call_id, sealed_url, delete_after) select call_id, 'v1.aaaa.bbbb.cccc', now() + interval '365 days' from hdh_calls where external_call_id = 'call-1'`,
  );
  await pools.root.query(
    `insert into hdh_call_transcripts (call_id, provider, state, body, summary, delete_after) select call_id, 'memory', 'done', 'Машинная расшифровка', 'Итог', now() + interval '365 days' from hdh_calls where external_call_id = 'call-1'`,
  );
  // Сессия посетителя сайта (веха C4): строка без гостя и обращения.
  await pools.root.query(
    `insert into hdh_visitor_sessions (token_hash, name, phone, locale, expires_on) values (encode(sha256('v'::bytea), 'hex'), 'Посетитель', '+998901234567', 'ru', now() + interval '1 day')`,
  );
  await pools.root.query(`insert into hdc_domain_events (org_id, ticket_id, kind) values ($1, $2, 'ticket_created')`, [f.orgA.orgId, f.tickets.aOrg.ticketId]);
  await pools.root.query(
    `with tag as (insert into hdr_tags (name, color) values ('Срочно', 'red') returning tag_id)
     insert into hdt_ticket_tags (org_id, ticket_id, tag_id, added_by) select $1, $2, tag_id, $3 from tag`,
    [f.orgA.orgId, f.tickets.aOrg.ticketId, f.l1.userId],
  );
  await pools.root.query(
    `with rule as (insert into hdw_rules (name, event, actions, order_no) values ('Срочные', 'ticket_created', '[{"action": "set_queue", "queue": "care"}]', 1) returning rule_id)
     insert into hdw_rule_runs (org_id, rule_id, ticket_id, result) select $1, rule_id, $2, 'applied' from rule`,
    [f.orgA.orgId, f.tickets.aOrg.ticketId],
  );
  await pools.root.query(
    `with endpoint as (insert into hdw_webhook_endpoints (name, url, events) values ('Учёт', 'https://hooks.partner.example/in', '{ticket_created}') returning endpoint_id),
          secret as (insert into hdw_webhook_secrets (endpoint_id, sealed) select endpoint_id, $3 from endpoint)
     insert into hdw_webhook_deliveries (org_id, endpoint_id, ticket_id, kind, body) select $1, endpoint_id, $2, 'ticket_created', '{"event": "ticket_created"}' from endpoint`,
    [f.orgA.orgId, f.tickets.aOrg.ticketId, SEALED],
  );
  await pools.root.query(`insert into hdw_macros (name, actions, order_no) values ('Запросить версию', '[{"action": "set_status", "status": "waiting_customer"}]', 1)`);
  await pools.root.query(
    `with task as (insert into hdw_dev_tasks (tracker, external_id, url, title) values ('manual', 'DEV-501', 'https://tracker.smartup.example/tasks/DEV-501', 'Отчёт не грузится') returning dev_task_id)
     insert into hdw_dev_task_links (org_id, dev_task_id, ticket_id) select $1, dev_task_id, $2 from task`,
    [f.orgA.orgId, f.tickets.aOrg.ticketId],
  );
  await pools.root.query(`insert into hdu_server_checks (server_id, is_ok, issues) values ($1, false, '{timeout}')`, [f.server.serverId]);
  // Снимок установки из биллинга Smartup (план INT1, решение 0433): только сотрудникам, клиенту ни одной строки.
  await pools.root.query(
    `insert into hdu_org_billing (org_id, instance_id, linked_by, instance_name, state_name, licence_end_on, licences)
     values ($1, $3, $2, 'Установка А', 'Активный', '2027-03-31', '[{"name": "Базовый пользователь", "kind": "Лицензия", "quantity": 5, "state": "A"}]')`,
    [f.orgA.orgId, f.care.userId, 1_000_000 + Math.floor(Math.random() * 1e9)],
  );
  // Сотрудник в Verifix и его рабочий день (план INT1-6, решение 0436).
  await pools.root.query(`insert into hdu_staff_hrm (user_id, employee_id, linked_by) values ($1, $2, $3)`, [f.l1.userId, 1_000_000 + Math.floor(Math.random() * 1e9), f.adminStaff.userId]);
  await pools.root.query(`insert into hdu_staff_away (user_id, away_until) values ($1, current_date + 3) on conflict (user_id) do nothing`, [f.care.userId]);
  await pools.root.query(`insert into hdu_staff_workdays (user_id, day, at_work, planned_minutes) values ($1, '2026-12-14', true, 480)`, [f.l1.userId]);
  await pools.root.query(`insert into hdu_context_token_uses (server_id, jti, expires_on) values ($1, 'jti-1', now() + interval '5 minutes')`, [f.server.serverId]);
  // Знания: по решению для клиентов и "только через сотрудника", чтобы проверка аудитории что-то значила.
  for (const audience of ['clients', 'internal']) {
    const a = (await pools.root.query(`insert into hdk_articles (audience, original_locale) values ($1, 'ru') returning article_id, number`, [audience])).rows[0];
    await pools.root.query(`insert into hdk_context_links (article_id, module_code, position) values ($1, 'orders', 1)`, [a.article_id]);
    const doc = { version: 1, blocks: [] };
    const v = (
      await pools.root.query(`insert into hdk_article_versions (article_id, locale, number, title, doc, state) values ($1, 'ru', 1, 'Решение', $2, 'published') returning version_id`, [
        a.article_id,
        doc,
      ])
    ).rows[0].version_id;
    await pools.root.query(`insert into hdk_article_translations (article_id, locale, published_version_id, slug) values ($1, 'ru', $2, 'reshenie')`, [a.article_id, v]);
    const p = (
      await pools.root.query(
        `insert into hdk_published (article_id, article_number, locale, version_id, audience, title, doc, body_text, slug, original_locale)
         values ($1, $2, 'ru', $3, $4, 'Решение', $5, 'Текст', 'reshenie', 'ru') returning published_id`,
        [a.article_id, a.number, v, audience, doc],
      )
    ).rows[0].published_id;
    await pools.root.query(
      `insert into hdk_search_documents (published_id, ref_id, kind, article_type, locale, title, body_text, audience) values ($1, $2, 'article', 'solution', 'ru', 'Решение', 'Текст', $3)`,
      [p, a.article_id, audience],
    );
    // Тег у каждой статьи (веха K0, задача 4): клиент видит только тег статьи для клиентов, тег внутренней ему закрыт.
    await tagPublished(a.article_id, `Тег ${audience}`);
    // Заметка для сотрудников у каждой статьи (веха K1, задача 7): клиенту не видна ни у какой, и у статьи для клиентов.
    await pools.root.query(`insert into hdk_staff_notes (article_id, body) values ($1, $2)`, [a.article_id, `Заметка для сотрудников: ${audience}`]);
    // Повторно используемый блок у каждой статьи (веха K1, задача 6): блок, опубликованная версия и использование в
    // опубликованной версии статьи. Использование суперпользователь пишет напрямую: триггер версий статьи принимает
    // блоки только от сотрудника и системы.
    const block = (
      await pools.root.query(`insert into hdk_reusable_blocks (space_id, name, audience, original_locale) select space_id, $1, $2, 'ru' from hdk_spaces where code = $3 returning block_id`, [
        `Блок ${audience}`,
        audience,
        audience === 'clients' ? 'clients' : 'internal',
      ])
    ).rows[0].block_id;
    // Опубликованную версию триггер пускает от системы и публикующего: суперпользователь ставит актора system.
    await pools.root.query(
      `with actor as (select set_config('app.actor_type', 'system', true))
       insert into hdk_reusable_block_versions (block_id, locale, number, doc, state) select $1, 'ru', 1, '{"version":1,"blocks":[]}', 'published' from actor`,
      [block],
    );
    await pools.root.query(`insert into hdk_reusable_block_usages (block_id, version_id, article_id, locale) values ($1, $2, $3, 'ru')`, [block, v, a.article_id]);
    // Запрос на проверку версии блока (W15, строка A2.1): клиенту закрыт и у блока для клиентов.
    await pools.root.query(
      `insert into hdk_reusable_block_reviews (block_id, version_id, reviewer_id, round, step, doc_hash)
       select block_id, version_id, $2, 1, 1, repeat('0', 64) from hdk_reusable_block_versions where block_id = $1`,
      [block, f.l1.userId],
    );
    // Оценки (веха K3, задача В1): клиента и посетителя у каждой статьи; клиент не читает ни одной, и свою.
    await pools.root.query(`insert into hdk_feedback (article_id, version_id, article_number, locale, user_id, helpful) values ($1, $2, $3, 'ru', $4, true)`, [a.article_id, v, a.number, f.aUser.userId]);
    await pools.root.query(`insert into hdk_feedback (article_id, version_id, article_number, locale, visitor_hash, helpful, reason) values ($1, $2, $3, 'ru', repeat('a', 64), false, 'unclear')`, [a.article_id, v, a.number]);
    // Комментарии (веха K3, задача В2; K-I12) у каждой статьи: свой ждущий и чужой ждущий, чужой опубликованный и чужой
    // отклонённый. Клиент А видит из таблицы только свой, через представление только опубликованный у статьи для
    // клиентов; опубликованный комментарий внутренней статьи (суперпользователь вставил в обход политики) ему закрыт.
    for (const [org, user, status] of [
      [f.orgA.orgId, f.aUser.userId, 'pending'],
      [f.orgA.orgId, f.aAdmin.userId, 'pending'],
      [f.orgB.orgId, f.bUser.userId, 'pending'],
      [f.orgB.orgId, f.bUser.userId, 'published'],
      [f.orgB.orgId, f.bAdmin.userId, 'rejected'],
    ] as const)
      await pools.root.query(
        `insert into hdk_comments (org_id, article_id, author_id, article_number, locale, author_name, body, status, moderated_on)
         values ($1, $2, $3, $4, 'ru', 'Автор', $5, $6, case when $6 <> 'pending' then now() end)`,
        [org, a.article_id, user, a.number, `Комментарий ${status}: ${audience}`, status],
      );
    // Рецензия и замечание с ответом (веха K2, задача 2): клиенту закрыты и у статьи для клиентов.
    await pools.root.query(`insert into hdk_reviews (article_id, version_id, locale, reviewer_id, round, step) values ($1, $2, 'ru', $3, 1, 1)`, [a.article_id, v, f.l1.userId]);
    const comment = (
      await pools.root.query(`insert into hdk_review_comments (article_id, version_id, locale, block_id, body, author_id) values ($1, $2, 'ru', 'pblock0001', 'Замечание', $3) returning comment_id`, [
        a.article_id,
        v,
        f.l1.userId,
      ])
    ).rows[0].comment_id;
    await pools.root.query(`insert into hdk_review_comments (article_id, version_id, locale, parent_id, body) values ($1, $2, 'ru', $3, 'Ответ')`, [a.article_id, v, comment]);
    // Отчёт проверки качества с замечанием модели (веха K5, поток В): клиенту закрыты и у статьи для клиентов.
    const qualityReport = (
      await pools.root.query(
        `insert into hdk_quality_reports (article_id, version_id, locale, ai_run_id, model, doc_hash, shown, finished_on, state)
         values ($1, $2, 'ru', uuidv7(), 'stub-model', '0000000000000a', '[]'::jsonb, now(), 'ready') returning report_id`,
        [a.article_id, v],
      )
    ).rows[0].report_id;
    await pools.root.query(
      `insert into hdk_quality_findings (report_id, article_id, block_id, block_hash, source, kind, text, order_no) values ($1, $2, 'pblock0001', '0000000000000a', 'model', 'clarity', 'Замечание модели', 0)`,
      [qualityReport, a.article_id],
    );
    if (audience === 'clients') {
      await pools.root.query(`insert into hdk_article_sources (org_id, article_id, ticket_id) values ($1, $2, $3)`, [f.orgA.orgId, a.article_id, f.tickets.aOrg.ticketId]);
      await pools.root.query(`insert into hdk_article_files (article_id, storage_key, file_name, mime, size) values ($1, 'kb/1', 'a.png', 'image/png', 10)`, [a.article_id]);
      // Изображение медиатеки и его использование в опубликованной версии (веха K1, задача 4): только сотрудники и система.
      const media = (
        await pools.root.query(`insert into hdk_media (media_id, space_id, storage_key, file_name, mime, size, scan_status) select g.id, space_id, 'files/kb/media/' || g.id, 'a.png', 'image/png', 10, 'pending' from hdk_spaces, (select uuidv7() as id) g where code = 'clients' returning media_id`)
      ).rows[0].media_id;
      await pools.root.query(`insert into hdk_media_usages (media_id, version_id, article_id, locale) values ($1, $2, $3, 'ru')`, [media, v, a.article_id]);
      // Блокировка черновика (веха K1, задача 3): её видят только сотрудники и система.
      await pools.root.query(`insert into hdk_draft_locks (article_id, locale, user_id, expires_at) values ($1, 'ru', $2, now() + interval '2 minutes')`, [a.article_id, f.l1.userId]);
      // Соавтор черновика (EXT1-4c): строку видят только сотрудники.
      await pools.root.query(`insert into hdk_draft_editors (article_id, locale, user_id, expires_at) values ($1, 'ru', $2, now() + interval '2 minutes')`, [a.article_id, f.l1.userId]);
      const sig = (await pools.root.query(`insert into hdk_error_signatures (article_id, signature) values ($1, repeat('a', 32)) returning signature_id`, [a.article_id])).rows[0].signature_id;
      await pools.root.query(`insert into hdk_signature_orgs (org_id, signature_id) values ($1, $2)`, [f.orgA.orgId, sig]);
      // Итог проверки ссылки (веха K5, поток Г, задача 12, миграция 0234): только сотрудники и система.
      await pools.root.query(`insert into hdk_link_checks (article_id, locale, version_id, block_id, url, kind, state, http_status) values ($1, 'ru', $2, 'pblock0001', 'https://docs.smartup.uz/a', 'external', 'broken', 404)`, [a.article_id, v]);
      await pools.root.query(`insert into hdk_link_sweeps (version_id) values ($1)`, [v]);
    }
  }
  await pools.root.query(`insert into hdk_deflection_events (org_id, user_id, session_id, query_hash) values ($1, $2, uuidv7(), repeat('f', 64))`, [f.orgA.orgId, f.aUser.userId]);
  // Пространства знаний (веха K0, задача 2): пространства, их названия и уровни ролей пишет миграция 0144; здесь по
  // разделу с названием в каждом пространстве, чтобы проверка "клиент видит только открытые ему" что-то значила.
  await pools.root.query(
    `with s as (insert into hdk_sections (space_id) select space_id from hdk_spaces returning section_id)
     insert into hdk_section_translations (section_id, locale, name) select section_id, 'ru', 'Раздел' from s`,
  );
  // Запрос подсказки без результата (план W6, решение 17): без пользователя и организации.
  // Отметка распределения по разделам модулей (решение 0199): её видит только система.
  await pools.root.query(`insert into hdk_space_distributions (space_id) select space_id from hdk_spaces where code = 'clients'`);
  // Отдельные справки (EXT1-4d): у открытого, клиентского и внутреннего пространства, чтобы проверка видела все три.
  await pools.root.query(`insert into hdk_help_sites (space_id, code) select space_id, 'iso-' || code from hdk_spaces where code in ('help', 'clients', 'internal')`);
  await pools.root.query(`insert into hdk_suggest_misses (session_id, locale, query_text) values (uuidv7(), 'ru', 'отчёт не открывается')`);
  // Прежний адрес справки (веха K3, миграция 0182): строку видит только система.
  await pools.root.query(`insert into hdk_redirects (from_path, to_path) values ('/kb/old/page', '/kb')`);
  // Очередь сброса кеша (веха K3, задача Г1, миграция 0194): строку видит только система.
  await pools.root.query(`insert into hdk_cdn_purges (kind, locale, article_number, slug) values ('article', 'ru', 1, 'reshenie')`);
  // Журнал поиска по справке (веха K4, задача 4): строка клиента и строка посетителя.
  await pools.root.query(`insert into hdk_search_log (query_clean, locale, actor_kind, zone, results_count) values ('отчёт не открывается', 'ru', 'client', 'portal', 0), ('как закрыть смену', 'ru', 'public', 'site', 2)`);
  // Пробелы в знаниях (веха K4, задача 5): открытая тема поиска посетителя без результата, её видит и агент (K8).
  await pools.root.query(`insert into hdk_gaps (topic, topic_key, source, locale, count, last_seen_on, agent_visible) values ('отчёт не открывается', 'не открывается отчет', 'search', 'ru', 1, now(), true)`);
  // Просмотры статей (веха K8, KB-53): по строке на каждую статью набора, без пользователя и адреса.
  await pools.root.query(`insert into hdk_article_views (article_id, locale, zone, day, count) select article_id, 'ru', 'cabinet', current_date, 2 from hdk_articles`);
  await pools.root.query(`insert into hdk_article_metrics_daily (article_id, day, shown, helped) select article_id, current_date - 5, 3, 1 from hdk_articles`);
  // Ответы AI по справке (веха K4, поток В, миграции 0210 и 0211): ответ посетителю без выбора и сохранённый ответ.
  // Текста статей, пользователя и организации в строках нет.
  await pools.root.query(
    `insert into hdk_answers (poll_token_hash, question_clean, locale, actor_kind, status, offered, answered_on) values (repeat('a', 64), 'как закрыть смену', 'ru', 'public', 'no_answer', '[]'::jsonb, now())`,
  );
  await pools.root.query(
    `insert into hdk_answer_cache (question_hash, locale, lead_id, block_refs, article_ids, expires_on)
     select repeat('b', 64), 'ru', 'direct_answer', jsonb_build_array(jsonb_build_object('articleId', a, 'locale', 'ru', 'versionId', gen_random_uuid(), 'blockIds', jsonb_build_array('seedpublic1'))), array[a], now() + interval '7 days'
     from gen_random_uuid() a`,
  );
  // Регламент поддержки и его привязка к типу обращения (веха K4, поток Г, задача 11): клиенту ни одной строки.
  const regulation = (await pools.root.query(`insert into hdk_articles (audience, original_locale, type) values ('internal', 'ru', 'regulation') returning article_id`)).rows[0].article_id;
  await pools.root.query(`insert into hdk_regulation_bindings (article_id, ticket_type) values ($1, 'bug')`, [regulation]);
  // Глоссарий статей (веха K5, поток Б, миграция 0226): термин с вариантами; клиенту, посетителю и агенту ни одной строки.
  await pools.root.query(`insert into hdk_glossary_terms (terms, forbidden, note) values ('{"ru": "заказ", "uz": "buyurtma", "en": "order"}', '{"ru": ["заявка"]}', 'Термин бренда')`);
  await pools.root.query(`insert into hdk_inventory_reviews(macro_id,fingerprint,checks,verdict,reviewer_id)
    select macro_id,repeat('0',64),'["pending","pending","pending"]','pending',$1 from hdw_macros limit 1`,[f.adminStaff.userId]);
  // Журнал вызовов модели (веха M5, задача 5): вызов по обращению организации A, без текста.
  // Со стоимостью: триггер ведёт счётчик расхода месяца (план MR3, задача Д): строка итога и строка организации A.
  await pools.root.query(`insert into hda_runs (org_id, purpose, model, outcome, cost_usd) values ($1, 'solution_draft', 'stub-model', 'ok', 0.01)`, [f.orgA.orgId]);
  // Резерв оценки вызова организации A (план MR3, задача Д): клиент не видит, сотрудник тоже.
  await pools.root.query(`insert into hda_spend_reservations (month, scope, org_id, usd) values (date_trunc('month', now() at time zone 'Asia/Tashkent')::date, 'assistant', $1, 0.01)`, [f.orgA.orgId]);
  // Отключение помощника пределом расходов (веха M5b, задача 1).
  await pools.root.query(`insert into hda_org_cutoffs (org_id, month, reason) values ($1, date_trunc('month', now())::date, 'budget_share')`, [f.orgA.orgId]);
  // Отметка посетителей (миграция 0217): клиент её не видит.
  await pools.root.query(`insert into hda_public_cutoffs (month) values (date_trunc('month', now())::date)`);
  // Предложение разбора по обращению организации A и отключённое поле разбора (веха M5b, задача 7).
  const triageRun = (await pools.root.query(`insert into hda_runs (org_id, purpose, model, outcome, ticket_id) values ($1, 'first_line', 'stub-model', 'ok', $2) returning run_id`, [f.orgA.orgId, f.tickets.aOrg.ticketId])).rows[0].run_id;
  await pools.root.query(`insert into hda_triage_suggestions (org_id, ticket_id, run_id, field, value) values ($1, $2, $3, 'summary', 'Резюме для сотрудника')`, [f.orgA.orgId, f.tickets.aOrg.ticketId, triageRun]);
  const seedMessage = (await pools.root.query(`select message_id from hdt_ticket_messages where ticket_id = $1 order by created_on limit 1`, [f.tickets.aOrg.ticketId])).rows[0].message_id;
  // Машинный перевод сообщения клиента для сотрудника (веха M5b, задача 9).
  await pools.root.query(`insert into hda_message_translations (org_id, ticket_id, message_id, locale, status, text, requested_by) values ($1, $2, $3, 'ru', 'ready', 'Отчёт не открывается', $4)`, [f.orgA.orgId, f.tickets.aOrg.ticketId, seedMessage, f.l1.userId]);
  await pools.root.query(`insert into hda_ticket_summaries (org_id, ticket_id, message_count, locale, status, summary, requested_by) values ($1, $2, 6, 'ru', 'ready', '{"asks": "Отчёт", "done": "", "open": []}', $3)`, [f.orgA.orgId, f.tickets.aOrg.ticketId, f.l1.userId]);
  // Свободный ответ режима "тень" (решение 0450, HG1-3): только сотрудникам.
  const freeAnswerId = (await pools.root.query(`insert into hda_free_answers (org_id, ticket_id, run_id, mode, locale, status, answer_text, sources) values ($1, $2, $3, 'shadow', 'ru', 'passed', 'Откройте «Склад» [1].', '[{"ref": 1, "kind": "solution", "id": "00000000-0000-0000-0000-000000000000", "number": 1, "title": "Склад"}]') returning free_answer_id`, [f.orgA.orgId, f.tickets.aOrg.ticketId, triageRun])).rows[0].free_answer_id as string;
  // Действие чтения помощника (HG1-6): только сотрудникам.
  await pools.root.query(`insert into hda_ai_actions (org_id, ticket_id, free_answer_id, mode, name, params, outcome, item_count) values ($1, $2, $3, 'shadow', 'ticket_status', '{"ticketNumber": 1}', 'ok', 1)`, [f.orgA.orgId, f.tickets.aOrg.ticketId, freeAnswerId]);
  await pools.root.query(`insert into hda_reply_translations (org_id, ticket_id, requested_by, from_locale, to_locale, source_text, status, result_text) values ($1, $2, $3, 'ru', 'uz', 'Перезапустите кассу.', 'ready', 'Kassani qayta işga tuşiring.')`, [f.orgA.orgId, f.tickets.aOrg.ticketId, f.l1.userId]);
  await pools.root.query(
    `insert into hdt_message_originals (message_id, org_id, ticket_id, body, translated_to, reviewed_by) select message_id, org_id, ticket_id, 'Оригинал ответа', 'uz', $3 from hdt_ticket_messages where org_id = $1 and ticket_id = $2 limit 1`,
    [f.orgA.orgId, f.tickets.aOrg.ticketId, f.l1.userId],
  );
  await pools.root.query(`insert into hda_triage_field_offs (field, month, share, decisions) values ('module', date_trunc('month', now())::date, 0.5, 40)`);
  // Кандидат в решение и его источник (веха M5c, задача 9): только сотрудникам, клиенту ни одной строки.
  const candidate = (await pools.root.query(`insert into hda_solution_candidates (locale, title, problem, source_count, org_count) values ('ru', 'Кандидат: накладная', 'Текст', 1, 1) returning candidate_id`)).rows[0].candidate_id;
  await pools.root.query(`insert into hda_candidate_sources (org_id, candidate_id, ticket_id) values ($1, $2, $3)`, [f.orgA.orgId, candidate, f.tickets.aOrg.ticketId]);
  // Идеи (веха M7, задача 1): опубликованная идея организации Б, идея Б на модерации и своя идея А на модерации; голоса,
  // подписки, комментарии (опубликованный, чужой на проверке и свой на проверке), отборы (завершённый и открытый),
  // вложения (чистое и непроверенное у опубликованной идеи Б). Клиент А должен видеть опубликованное Б и своё.
  const idea = async (orgId: string, author: { userId: string; name: string }, status: string) =>
    (
      await pools.root.query(
        `insert into hdi_ideas (org_id, author_id, author_name, original_locale, status, published_on)
         values ($1, $2, $3, 'ru', $4, case when $4 = 'pending_review' then null else now() end) returning idea_id`,
        [orgId, author.userId, author.name, status],
      )
    ).rows[0].idea_id as string;
  const bOpen = await idea(f.orgB.orgId, f.bUser, 'open');
  const bPending = await idea(f.orgB.orgId, f.bUser, 'pending_review');
  const aPending = await idea(f.orgA.orgId, f.aUser, 'pending_review');
  for (const id of [bOpen, bPending, aPending])
    await pools.root.query(`insert into hdi_idea_translations (idea_id, locale, title, body, source_hash) values ($1, 'ru', 'Идея', 'Описание', repeat('a', 64))`, [id]);
  await pools.root.query(
    `insert into hdi_idea_translations (idea_id, locale, title, body, is_machine, status, source_hash) values ($1, 'en', 'Idea', 'Text', true, 'rejected', repeat('a', 64))`,
    [bOpen],
  );
  await pools.root.query(`insert into hdi_votes (org_id, idea_id, user_id) values ($1, $3, $2), ($4, $3, $5)`, [f.orgA.orgId, f.aUser.userId, bOpen, f.orgB.orgId, f.bUser.userId]);
  await pools.root.query(`insert into hdi_subscriptions (idea_id, user_id) values ($1, $2), ($1, $3)`, [bOpen, f.aUser.userId, f.bUser.userId]);
  await pools.root.query(
    `insert into hdi_comments (org_id, idea_id, author_id, author_name, body, status) values ($1, $2, $3, 'Тимур', 'Поддерживаю', 'published'),
       ($1, $2, $3, 'Тимур', 'Звоните +998 90 123 45 67', 'pending'), ($4, $2, $5, 'Алишер', 'Мой на проверке', 'pending')`,
    [f.orgB.orgId, bOpen, f.bUser.userId, f.orgA.orgId, f.aUser.userId],
  );
  await pools.root.query(
    `insert into hdi_cycles (cycle, vote_mode, status, shortlist, leader_idea_id, selected_idea_id, decided_on)
     values ('2026-10-01', 'per_user', 'decided', $2, $1, $1, now()), ('2026-11-01', 'per_user', 'open', '[]', null, null, null)`,
    [bOpen, JSON.stringify([{ ideaId: bOpen, number: 1, voteCount: 2, orgCount: 2, place: 1 }])],
  );
  for (const [status, key] of [
    ['clean', 'files/ideas/b/1'],
    ['pending', 'quarantine/ideas/b/2'],
  ])
    await pools.root.query(
      `insert into hdi_attachments (org_id, idea_id, uploader_id, storage_key, file_name, mime, size, scan_status) values ($1, $2, $3, $4, 'idea.png', 'image/png', 10, $5)`,
      [f.orgB.orgId, bOpen, f.bUser.userId, key, status],
    );
  await pools.root.query(`insert into hdi_attachments (org_id, uploader_id, storage_key, file_name, mime, size) values ($1, $2, 'quarantine/ideas/a/3', 'mine.png', 'image/png', 10)`, [
    f.orgA.orgId,
    f.aUser.userId,
  ]);
  // Известные проблемы (веха M5c, задача 1): показанная с текстом сотрудника, принятым и непринятым машинными
  // переводами; скрытая; закрытая. Клиент через представление должен видеть только показанную и только принятые тексты.
  const problem = async (title: string, shown: boolean) =>
    (await pools.root.query(`insert into hdp_problems (internal_title, show_to_clients) values ($1, $2) returning problem_id`, [title, shown])).rows[0].problem_id as string;
  const shownProblem = await problem('Накладные ACME не проводятся', true);
  const hiddenProblem = await problem('Скрытая проблема', false);
  const closedProblem = await problem('Закрытая проблема', true);
  await pools.root.query(`update hdp_problems set status = 'closed' where problem_id = $1`, [closedProblem]);
  await pools.root.query(
    `insert into hdp_problem_translations (problem_id, locale, public_title, public_body, is_machine, accepted_by, accepted_on)
     values ($1, 'ru', 'Не проводятся накладные', 'Исправляем', false, null, null),
            ($1, 'en', 'Invoices are not posted', 'Fixing', true, $4, now()),
            ($1, 'uz', 'Nakladnoylar o''tmayapti', 'Tuzatyapmiz', true, null, null),
            ($2, 'ru', 'Скрытая', 'Текст', false, null, null),
            ($3, 'ru', 'Закрытая', 'Текст', false, null, null)`,
    [shownProblem, hiddenProblem, closedProblem, f.adminStaff.userId],
  );
  await pools.root.query(`insert into hdp_problem_signatures (problem_id, signature) values ($1, repeat('b', 32)), ($2, repeat('c', 32))`, [shownProblem, hiddenProblem]);
  // Черновик проблемы с предложенным обращением (веха M8b, решение 20): клиент не видит ни черновика, ни предложений.
  const draftProblem = (await pools.root.query(`insert into hdp_problems (internal_title, status) values ('Черновик AI-сотрудника', 'draft') returning problem_id`)).rows[0].problem_id as string;
  await pools.root.query(`insert into hdp_problem_proposals (problem_id, ticket_id, org_id) values ($1, $2, $3)`, [draftProblem, f.tickets.aOrg.ticketId, f.orgA.orgId]);
  // Всплеск сигнатуры (веха M8b, задача 8): счётчик без организаций, клиент его не видит.
  const spike = (await pools.root.query(`insert into hda_signature_spikes (signature, org_count, ticket_count, window_minutes) values (repeat('b', 32), 3, 4, 60) returning spike_id`)).rows[0].spike_id as string;
  // Событие для AI-сотрудника (веха M8b, задача 9): только система.
  await pools.root.query(`insert into hda_agent_events (kind, spike_id, body) values ('signature_spike', $1, '{"kind": "signature_spike"}')`, [spike]);
  // Объявления (веха M5c, задача 6): действующее для всех (текст сотрудника и непринятый машинный перевод), для чужого
  // сервера и ещё не начавшееся; закрытие баннера клиентом А.
  const otherServer = (
    await pools.root.query(`insert into hdu_servers (name, base_url, issuer, oauth_client_id, oauth_client_secret, code) values ('Другой', 'https://other-seed.smartup.example', 'https://other-seed.smartup.example', 'hub', $1, 'other-seed') returning server_id`, [SEALED])
  ).rows[0].server_id;
  const announcement = async (audience: string, serverId: string | null, startsIn: string) =>
    (
      await pools.root.query(
        `insert into hdp_announcements (server_id, author_id, kind, audience, source_locale, starts_on, ends_on)
         values ($1, $2, 'maintenance', $3, 'ru', now() + $4::interval, now() + $4::interval + interval '2 days') returning announcement_id`,
        [serverId, f.care.userId, audience, startsIn],
      )
    ).rows[0].announcement_id as string;
  const forAll = await announcement('all', null, '-1 hour');
  const foreign = await announcement('server', otherServer, '-1 hour');
  const later = await announcement('all', null, '1 day');
  await pools.root.query(
    `insert into hdp_announcement_translations (announcement_id, locale, title, body, is_machine) values ($1, 'ru', 'Работы', 'Ночью', false), ($1, 'en', 'Works', 'At night', true), ($2, 'ru', 'Чужой сервер', 'Текст', false), ($3, 'ru', 'Позже', 'Текст', false)`,
    [forAll, foreign, later],
  );
  await pools.root.query(`insert into hdp_announcement_dismissals (user_id, announcement_id) values ($1, $2)`, [f.aUser.userId, forAll]);
  // Опрос NPS (план SQ1, решение 0421): ответ клиента А и отложенный опрос клиента Б.
  await pools.root.query(
    `insert into hdt_care_feeds(feed_kind,snapshot_on,revision,source,digest,records,approved_by)
     values ('usage','2026-11-30',1,'test',repeat('a',64),jsonb_build_array(jsonb_build_object('key',$1::text)),$2)`,
    [f.orgA.orgId, f.adminStaff.userId],
  );
  await pools.root.query(
    `insert into hdt_care_calendar(org_id,due_on,days_before,recipient_id) values ($1,'2026-12-07',7,$2)`,
    [f.orgA.orgId, f.care.userId],
  );
  // CC1. Для проверки прав нужны реальные строки в каждом разделе.
  await pools.root.query(
    `with sc as (
       insert into hdr_contact_scripts(goal,revision,status,steps) values ('help',1,'draft','[]')
     ), contact_job as (
       insert into hdt_contact_jobs(job_id,part,owner_id,kind,status,total,amount,digest,payload)
       values(uuidv7(),0,$3,'training','queued',1,1,'test','{"channel":"chat","language":"ru"}')
     ), refusal as (
       insert into hdt_contact_refusals(org_id,goal) values ($1,'help')
     ), campaign as (
       insert into hdt_campaigns(name,goal,status,version,due_on,rules)
       values ('Тест','help','draft',1,now(),'{}') returning campaign_id
     ), c as (
       insert into hdt_contacts(org_id,owner_id,channel,goal,status,version,script,answers,started_on,ticket_id)
       values ($1,$2,'phone','help','open',1,'{}','{}',now(),$4) returning contact_id
     ), t as (
       insert into hdt_contact_tasks(org_id,contact_id,owner_id,campaign_id,goal,note,status,version,initial_due_on,due_on,attempts)
       select $1,contact_id,$2,campaign_id,'help','Проверить','ready',1,now(),now(),0 from c,campaign
     ), e as (
       insert into hdt_contact_events(org_id,actor_id,command_id,object_id,event_kind,digest,version,details)
       select $1,$2,uuidv7(),contact_id,'start','test',1,'{}' from c
     ), review_draft as (
       insert into hdt_contact_review_drafts(org_id,contact_id,agent_id,reviewer_id,version,revision,fields)
       select $1,contact_id,$2,$3,0,1,'{}' from c
     ) insert into hdt_contact_reviews(org_id,contact_id,agent_id,reviewer_id,version,status,points,is_critical,evidence,advice)
       select $1,contact_id,$2,$3,1,'insufficient','[]',false,'','' from c`,
    [f.orgA.orgId, f.care.userId, f.adminStaff.userId, f.tickets.aOrg.ticketId],
  );
  // RET1. В деле есть основание, внутренняя запись и адресное напоминание.
  await pools.root.query(
    `with i as (
       insert into hdt_care_imports (period, revision, source, as_of, digest, controls, totals, approved_by)
       values ('2026-11-01',1,'test','2026-12-01',repeat('a',64),'{}','{}',$2) returning import_id
     ), lost as (
       insert into hdt_care_losses(import_id,payer_ref,payer_key,hub_scope,reason_code)
       select import_id, repeat('c',64), 'Lost', 'outside', 'unknown' from i
     ) insert into hdt_care_outcomes(org_id,import_id,payer_ref,paid_open,paid_close)
       select $1, import_id, repeat('b',64),'1','1' from i`, [f.orgA.orgId,f.adminStaff.userId],
  );
  await pools.root.query(
    `with c as (
       insert into hdt_care_cases (org_id, status, detected_on, contact_due_on, version)
       values ($1, 'new', now(), now() + interval '24 hours', 1) returning org_id, case_id
     ), s as (
       insert into hdt_care_signals (org_id, case_id, signal_kind, evidence_key, detected_on, stats)
       select org_id, case_id, 'problem', 'test', now(), '{}' from c
     ), e as (
       insert into hdt_care_events (org_id, case_id, event_kind, event_on, command_id, payload_hash, details)
       select org_id, case_id, 'open', now(), uuidv7(), 'test', '{}' from c
     ) insert into hdt_care_reminders (org_id, case_id, recipient_id, reminder_kind, due_on, sent_on)
       select org_id, case_id, $2, 'unassigned', now(), now() from c`,
    [f.orgA.orgId, f.adminStaff.userId],
  );
  await pools.root.query(`insert into hdt_nps_responses (org_id, user_id, state, score, channel, answered_on) values ($1, $2, 'answered', 9, 'portal', now())`, [f.orgA.orgId, f.aUser.userId]);
  await pools.root.query(`insert into hdt_nps_responses (org_id, user_id, state, postpone_count, postponed_until) values ($1, $2, 'postponed', 1, now() + interval '14 days')`, [f.orgB.orgId, f.bUser.userId]);
  // Проверка ответов по чек-листу (план SQ1, решение 0425): администратор проверил ответы первой линии.
  await pools.root.query(
    `insert into hdt_qa_reviews (ticket_id, agent_id, reviewer_id, understood, correct, clarity, tone, process, score, comment) values ($1, $2, $3, 2, 2, 1, 2, 1, 80, 'Хорошо')`,
    [f.tickets.aOrg.ticketId, f.l1.userId, f.adminStaff.userId],
  );
  // Рассылка по показанной проблеме (веха M5c, задача 5).
  await pools.root.query(`insert into hdp_broadcasts (problem_id, author_id, kind, source_locale, body) values ($1, $2, 'update', 'ru', '{"ru": "Исправляем"}')`, [shownProblem, f.adminStaff.userId]);
  // AI-сотрудник (веха M8b, задача 1): учётная запись agent_bot, основной токен, строка журнала вызовов и сводка.
  const bot = (await pools.root.query(`insert into auth."user" (name, email, "emailVerified") values ('AI-сотрудник: Hermes', $1, false) returning id`, [`agent-bot-seed-${Date.now()}-${Math.random()}@users.invalid`])).rows[0].id;
  await pools.root.query(`insert into hdu_staff (user_id, role) values ($1, 'agent_bot')`, [bot]);
  const agentToken = (
    await pools.root.query(
      `insert into hda_agent_tokens (name, staff_user_id, token_hash, token_last4, tools, allowed_ips, expires_at)
       values ('Hermes: поддержка', $1, encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 'abcd', '{search_tickets,create_report}', '{10.0.3.12/32}', now() + interval '30 days') returning token_id`,
      [bot],
    )
  ).rows[0].token_id;
  await pools.root.query(`insert into hda_agent_tool_calls (token_id, tool, args_digest, status, duration_ms) values ($1, 'search_tickets', repeat('a', 64), 'ok', 5)`, [agentToken]);
  await pools.root.query(`insert into hda_agent_reports (kind, title, body, token_id) values ('morning', 'Утренняя сводка', 'Текст', $1)`, [agentToken]);
  // Знания из кода (веха M8c, задача 1): сканирование, утверждённая запись с шаблоном, заметка о модуле, запрос анализа
  // по обращению организации A. Клиент не видит ни одной строки, первая линия только "что проверить".
  const codeSuffix = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  const codeScan = (
    await pools.root.query(`insert into hda_code_scans (token_id, scan_key, repository, commit_ref) values ($1, $2, 'smartup-core', 'abc1234') returning scan_id`, [agentToken, `seed-${codeSuffix}`])
  ).rows[0].scan_id as string;
  const codeEntry = (
    await pools.root.query(
      `insert into hda_code_error_entries (scan_id, approved_by, key, code, repository, conditions, user_cause, what_to_check, kind, confidence, status, scan_digest, approved_on)
       values ($1, $2, $3, 'ORA-20001', 'smartup-core', 'Условия', 'Причина', '["Остаток"]', 'user_error', 0.8, 'approved', repeat('a', 64), now()) returning entry_id`,
      [codeScan, f.adminStaff.userId, `seed.entry_${codeSuffix}`],
    )
  ).rows[0].entry_id as string;
  await pools.root.query(`insert into hda_code_error_templates (entry_id, locale, template) values ($1, 'ru', $2)`, [codeEntry, `Сид ${codeSuffix}: нет товара {product}`]);
  await pools.root.query(`insert into hda_code_module_notes (scan_id, module_code, repository, name, scan_digest) values ($1, $2, 'smartup-core', '{"ru": "Заказы"}', repeat('b', 64))`, [codeScan, `seed_${codeSuffix}`]);
  await pools.root.query(`insert into hda_code_analysis_requests (org_id, ticket_id, requested_by, source, due_on) values ($1, $2, $3, 'staff', now() + interval '10 minutes')`, [
    f.orgA.orgId,
    f.tickets.aOrg.ticketId,
    f.adminStaff.userId,
  ]);
  // Актор этого токена: представления агента (задача 2) отдают строки только ему.
  const agent: AgentActor = { type: 'agent', tokenId: agentToken, userId: bot, tools: ['search_tickets', 'create_report'], ticketId: null };
  await pools.root.query(`with r as (
    insert into hdk_releases(version, released_at, status, audience)
    values ('1.1', current_date,'published','public'),('1.2',current_date,'published','clients'),
           ('1.3',current_date,'published','internal'),('1.4',current_date,'draft','public') returning release_id, version
  ), t as (
    insert into hdk_release_translations select release_id,'ru',version,'' from r
  ), i as (
    insert into hdk_release_items(release_id,kind,position) select release_id,'new',0 from r returning item_id
  ) insert into hdk_release_item_translations select item_id,'ru','Обновление' from i`);
  await pools.root.query("insert into hdk_release_links (release_id,ticket_id) select release_id,$1 from hdk_releases where version='1.1'", [f.tickets.aOrg.ticketId]);
  await pools.root.query("insert into hdk_release_review_queue (release_id) select release_id from hdk_releases where version='1.1'");
  await pools.root.query(`with pub as (select * from hdk_published limit 1),
    scope as (insert into hdk_review_scopes(space_id,settings,reviewer_id) select space_id,'{}',$1 from pub),
    mat as (insert into hdk_material_reviews(article_id,version_id,fingerprint,checks,reference,verdict,reviewer_id)
      select article_id,version_id,'old','[]','1.0','pending',$1 from pub),
    api as (insert into hdk_api_catalogs(space_id,service,version,audience,fingerprint,operations,expected,complete,reviewer_id)
      select space_id,'example','1.0','clients','old','[]',1,false,$1 from pub returning catalog_id),
    profiles as (insert into hdk_api_profiles(catalog_id,profiles) select catalog_id,'{}' from api),
    target as (insert into hdk_api_catalogs(space_id,service,version,audience,fingerprint,operations,expected,complete,reviewer_id)
      select space_id,'example','2.0','clients','new','[]',1,false,$1 from pub returning catalog_id),
    pairs as (insert into hdk_release_api_pairs(release_id,revision,base_id,target_id,is_active,reviewer_id)
      select release_id,revision,api.catalog_id,target.catalog_id,true,$1 from api cross join target cross join hdk_releases where version='1.1'),
    links as (insert into hdk_api_links(catalog_id,operation,article_id,version_id,fingerprint,section,checks,verdict,reviewer_id)
      select catalog_id,'GET /',article_id,version_id,'old','home','[]','pending',$1 from api cross join pub),
    rel as (insert into hdk_release_scopes(release_id,revision,published,items,reviewer_id)
      select release_id,revision,true,'[]',$1 from hdk_releases where version='1.1' returning release_id,revision)
    insert into hdk_release_checks(release_id,revision,article_id,locale,due_on,verdict)
    select release_id,revision,article_id,locale,now(),'pending' from rel cross join pub`, [f.adminStaff.userId]);
  await pools.root.query(`with pub as (select space_id, article_id from hdk_published limit 1),
    spec as (insert into hdk_api_specs(space_id,locale,title,version,file_name,fingerprint,source,operation_count) select space_id,'ru','API','1.0','api.json','f','{}',1 from pub)
    insert into hdk_api_methods(space_id,article_id,operation_key,operation) select space_id,article_id,'GET /a','GET /a' from pub`);
  for (const user of [f.aUser, f.aAdmin, f.bUser]) {
    await pools.root.query("insert into hdk_release_reads (release_id,user_id) select release_id,$1 from hdk_releases where version='1.1'", [user.userId]);
    await pools.root.query('insert into hdk_release_subscriptions (user_id) values ($1)', [user.userId]);
  }
  await pools.root.query("insert into hdk_release_draft_jobs(requested_by,locale,idea_numbers,task_ids) values ($1,'ru',array[1],'{}')", [f.adminStaff.userId]);
  return { ...f, agent };
}

/**
 * Публичная статья (веха K0, задача 1): опубликованное решение с аудиторией public, его копия и строка индекса, с
 * уникальной фразой. Отдельно от seedEverything: общий набор остаётся прежним, и тесты этапа 1, которые считают
 * строки набора (hda-agent-views.test.ts), не меняют ожиданий. Публичную копию без согласования ставит только
 * суперпользователь в обход инварианта базы (withPublicAudience; веха K2, решение 0212): обычным путём она появляется
 * только из версии, согласованной по правилу Справки.
 */
export async function seedPublicArticle(phrase = 'Публичная справка: как открыть отчёт') {
  const a = (await withPublicAudience(`insert into hdk_articles (audience, original_locale) values ('public', 'ru') returning article_id, number`))[0]!;
  // Текст копии равен сборке из версии (триггер t_hdk_published_content_guard, решение 0218): фраза и в документе.
  const doc = { version: 1, blocks: [{ type: 'paragraph', attrs: { id: 'seedpublic1' }, content: [{ type: 'text', text: phrase }] }] };
  const v = (
    await pools.root.query(`insert into hdk_article_versions (article_id, locale, number, title, doc, state) values ($1, 'ru', 1, $2, $3, 'published') returning version_id`, [a.article_id, phrase, doc])
  ).rows[0].version_id;
  // Адрес публичной копии равен адресу из заголовка (триггер t_hdk_published_content_guard, волна W15, решение 0224).
  const slug = solutionSlug(phrase);
  await pools.root.query(`insert into hdk_article_translations (article_id, locale, published_version_id, slug) values ($1, 'ru', $2, $3)`, [a.article_id, v, slug]);
  const p = (
    await withPublicAudience(
      `insert into hdk_published (article_id, article_number, locale, version_id, audience, title, doc, body_text, slug, original_locale)
       values ($1, $2, 'ru', $3, 'public', $4, $5, $4, $6, 'ru') returning published_id`,
      [a.article_id, a.number, v, phrase, doc, slug],
    )
  )[0]!.published_id;
  await pools.root.query(
    `insert into hdk_search_documents (published_id, ref_id, kind, article_type, locale, title, body_text, audience) values ($1, $2, 'article', 'solution', 'ru', $3, $3, 'public')`,
    [p, a.article_id, phrase],
  );
  // Тег публичной статьи (веха K0, задача 4): его видит и посетитель.
  await tagPublished(a.article_id, `Тег ${phrase}`);
  return { articleId: a.article_id as string, number: Number(a.number), publishedId: p as string };
}

/** Тег статьи с этим названием, связь и тот же тег в копии для читателей (tag_ids ставит публикация, решение 0192). */
async function tagPublished(articleId: string, name: string): Promise<void> {
  const tag = (await pools.root.query(`insert into hdk_tags (name) values (jsonb_build_object('ru', $1::text)) returning tag_id`, [name])).rows[0].tag_id;
  await pools.root.query(`insert into hdk_article_tags (article_id, tag_id) values ($1, $2)`, [articleId, tag]);
  await pools.root.query(`update hdk_published set tag_ids = array_append(tag_ids, $2::uuid) where article_id = $1`, [articleId, tag]);
}

/**
 * Запрос суперпользователя, который делает публичной копию без согласования: с вехи K2 её отклоняет инвариант
 * t_hdk_published_public_guard у любого актора (решение 0212, заменил запрет t_hdk_articles_no_public решения 0199).
 * Триггер выключается только внутри этой транзакции и включается до её конца: другие подключения его выключенным не
 * видят. Каскад аудитории в копию и индекс работает как обычно.
 */
export async function withPublicAudience(query: string, params: unknown[] = []): Promise<QueryResult['rows']> {
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('alter table hdk_published disable trigger t_hdk_published_public_guard');
    const result = await client.query(query, params);
    await client.query('alter table hdk_published enable trigger t_hdk_published_public_guard');
    await client.query('commit');
    return result.rows;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
