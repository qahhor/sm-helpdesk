-- MR12 часть В (решения 0508, 0511): обращения организации, договор с которой кончился больше трёх лет назад, удаляет
-- ночная задача retention.client_data со всеми связанными строками (ТЗ 14.6, решение 78). Ответ владельца "да" на
-- вопрос 1 (решение 0508) - отдельное согласование политик удаления: они добавляются только для системного актора и
-- только для строк таких обращений. Чтение и запись остальных ролей не меняются; журнал аудита не трогается.
--
-- Граница держится в базе: app.hdt_ticket_expired проверяет срок по дате окончания договора, и ни политика, ни функция
-- удаления не пропускают обращение действующей организации, даже если код ошибся. Таблицам, где удаления не было
-- совсем (история, переписка, обращения), право DELETE даётся вместе с ограничивающей политикой: прежние политики
-- "FOR ALL" (запись сотрудника) удаления не открывают. Удаление с условием видит только строки, которые отдают политики
-- чтения, поэтому система получает и чтение тех же строк (только обращений по сроку). Каскадные ссылки (hdh_message_refs, hdh_ticket_links,
-- hdt_qa_reviews, записи и расшифровки звонков от вложений) и обнуляемые (hdh_calls, hdh_inbound, hdh_visitor_sessions)
-- база выполняет сама.

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION app.hdt_org_expired(org uuid) RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, public AS
$$
  SELECT app.actor_type() = 'system' AND EXISTS (
    SELECT 1 FROM hdu_organizations o WHERE o.org_id = org AND o.contract_ends_on < current_date - interval '3 years')
$$;
COMMENT ON FUNCTION app.hdt_org_expired(uuid) IS 'Истина, если актор - система, а договор организации кончился больше трёх лет назад (ТЗ 14.6, решение 0511)';

-- Политики самих обращений проверяют организацию строки: функция, читающая hdt_tickets, в них зациклилась бы.
CREATE FUNCTION app.hdt_ticket_expired(ticket uuid) RETURNS boolean LANGUAGE sql STABLE
SET search_path = pg_catalog, public AS
$$
  SELECT EXISTS (SELECT 1 FROM hdt_tickets t WHERE t.ticket_id = ticket AND app.hdt_org_expired(t.org_id))
$$;
COMMENT ON FUNCTION app.hdt_ticket_expired(uuid) IS 'Истина, если актор - система, а договор организации обращения кончился больше трёх лет назад (ТЗ 14.6, решение 0511)';

CREATE POLICY hda_ai_actions_retention_delete ON hda_ai_actions FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hda_ai_actions_retention_select ON hda_ai_actions FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hda_candidate_sources_retention_delete ON hda_candidate_sources FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hda_candidate_sources_retention_select ON hda_candidate_sources FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hda_code_analysis_requests_retention_delete ON hda_code_analysis_requests FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hda_code_analysis_requests_retention_select ON hda_code_analysis_requests FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hda_free_answers_retention_delete ON hda_free_answers FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hda_free_answers_retention_select ON hda_free_answers FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hda_message_translations_retention_delete ON hda_message_translations FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hda_message_translations_retention_select ON hda_message_translations FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hda_reply_translations_retention_delete ON hda_reply_translations FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hda_reply_translations_retention_select ON hda_reply_translations FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hda_ticket_summaries_retention_delete ON hda_ticket_summaries FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hda_ticket_summaries_retention_select ON hda_ticket_summaries FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hda_triage_suggestions_retention_delete ON hda_triage_suggestions FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hda_triage_suggestions_retention_select ON hda_triage_suggestions FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hdc_domain_events_retention_delete ON hdc_domain_events FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdc_domain_events_retention_select ON hdc_domain_events FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

GRANT DELETE ON hdk_article_sources TO hub_app;
CREATE POLICY hdk_article_sources_retention_only ON hdk_article_sources AS RESTRICTIVE FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdk_article_sources_retention_delete ON hdk_article_sources FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdk_article_sources_retention_select ON hdk_article_sources FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hdk_deflection_events_retention_delete ON hdk_deflection_events FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdk_deflection_events_retention_select ON hdk_deflection_events FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hdn_email_inbound_retention_delete ON hdn_email_inbound FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdn_email_inbound_retention_select ON hdn_email_inbound FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

GRANT DELETE ON hdn_email_threads TO hub_app;
CREATE POLICY hdn_email_threads_retention_only ON hdn_email_threads AS RESTRICTIVE FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdn_email_threads_retention_delete ON hdn_email_threads FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdn_email_threads_retention_select ON hdn_email_threads FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hdn_notifications_retention_delete ON hdn_notifications FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdn_notifications_retention_select ON hdn_notifications FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hdn_outbox_retention_delete ON hdn_outbox FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdn_outbox_retention_select ON hdn_outbox FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hdp_problem_proposals_retention_delete ON hdp_problem_proposals FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdp_problem_proposals_retention_select ON hdp_problem_proposals FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

-- Ограничивающая политика уборки вложений без обращения пускала удалять только их; удаление по сроку добавляется к ней.
DROP POLICY hdt_attachments_delete_sweep ON hdt_attachments;
CREATE POLICY hdt_attachments_delete_sweep ON hdt_attachments AS RESTRICTIVE FOR DELETE TO hub_app
  USING ((app.actor_type() = 'system' AND ticket_id IS NULL AND created_on < now() - interval '1 day') OR app.hdt_ticket_expired(ticket_id));
COMMENT ON POLICY hdt_attachments_delete_sweep ON hdt_attachments IS 'Удалять вложения можно только системе: файлы без обращения старше суток (уборка) и файлы обращений по сроку хранения (решение 0511)';
CREATE POLICY hdt_attachments_retention_delete ON hdt_attachments FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdt_attachments_retention_select ON hdt_attachments FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

GRANT DELETE ON hdt_message_originals TO hub_app;
CREATE POLICY hdt_message_originals_retention_only ON hdt_message_originals AS RESTRICTIVE FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdt_message_originals_retention_delete ON hdt_message_originals FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdt_message_originals_retention_select ON hdt_message_originals FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hdt_reply_drafts_retention_delete ON hdt_reply_drafts FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdt_reply_drafts_retention_select ON hdt_reply_drafts FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

GRANT DELETE ON hdt_ticket_events TO hub_app;
CREATE POLICY hdt_ticket_events_retention_only ON hdt_ticket_events AS RESTRICTIVE FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdt_ticket_events_retention_delete ON hdt_ticket_events FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdt_ticket_events_retention_select ON hdt_ticket_events FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

GRANT DELETE ON hdt_ticket_line_transfers TO hub_app;
CREATE POLICY hdt_ticket_line_transfers_retention_only ON hdt_ticket_line_transfers AS RESTRICTIVE FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdt_ticket_line_transfers_retention_delete ON hdt_ticket_line_transfers FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdt_ticket_line_transfers_retention_select ON hdt_ticket_line_transfers FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

GRANT DELETE ON hdt_ticket_messages TO hub_app;
CREATE POLICY hdt_ticket_messages_retention_only ON hdt_ticket_messages AS RESTRICTIVE FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdt_ticket_messages_retention_delete ON hdt_ticket_messages FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdt_ticket_messages_retention_select ON hdt_ticket_messages FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hdt_ticket_presence_retention_delete ON hdt_ticket_presence FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdt_ticket_presence_retention_select ON hdt_ticket_presence FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

GRANT DELETE ON hdt_ticket_reads TO hub_app;
CREATE POLICY hdt_ticket_reads_retention_only ON hdt_ticket_reads AS RESTRICTIVE FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdt_ticket_reads_retention_delete ON hdt_ticket_reads FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdt_ticket_reads_retention_select ON hdt_ticket_reads FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hdt_ticket_tags_retention_delete ON hdt_ticket_tags FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdt_ticket_tags_retention_select ON hdt_ticket_tags FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hdt_ticket_watchers_retention_delete ON hdt_ticket_watchers FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdt_ticket_watchers_retention_select ON hdt_ticket_watchers FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hdw_dev_task_links_retention_delete ON hdw_dev_task_links FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdw_dev_task_links_retention_select ON hdw_dev_task_links FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hdw_rule_runs_retention_delete ON hdw_rule_runs FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdw_rule_runs_retention_select ON hdw_rule_runs FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hdw_webhook_deliveries_retention_delete ON hdw_webhook_deliveries FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hdw_webhook_deliveries_retention_select ON hdw_webhook_deliveries FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hda_agent_tokens_retention_delete ON hda_agent_tokens FOR DELETE TO hub_app USING (app.hdt_ticket_expired(ticket_id));
CREATE POLICY hda_agent_tokens_retention_select ON hda_agent_tokens FOR SELECT TO hub_app USING (app.hdt_ticket_expired(ticket_id));

CREATE POLICY hda_agent_events_retention_delete ON hda_agent_events FOR DELETE TO hub_app USING (app.hdt_ticket_expired(coalesce(ticket_id, (SELECT k.ticket_id FROM hda_agent_tokens k WHERE k.token_id = run_token_id))));
CREATE POLICY hda_agent_events_retention_select ON hda_agent_events FOR SELECT TO hub_app USING (app.hdt_ticket_expired(coalesce(ticket_id, (SELECT k.ticket_id FROM hda_agent_tokens k WHERE k.token_id = run_token_id))));

CREATE POLICY hda_agent_reports_retention_delete ON hda_agent_reports FOR DELETE TO hub_app USING (app.hdt_ticket_expired((SELECT k.ticket_id FROM hda_agent_tokens k WHERE k.token_id = hda_agent_reports.token_id)));
CREATE POLICY hda_agent_reports_retention_select ON hda_agent_reports FOR SELECT TO hub_app USING (app.hdt_ticket_expired((SELECT k.ticket_id FROM hda_agent_tokens k WHERE k.token_id = hda_agent_reports.token_id)));

CREATE POLICY hda_agent_tool_calls_retention_delete ON hda_agent_tool_calls FOR DELETE TO hub_app USING (app.hdt_ticket_expired((SELECT k.ticket_id FROM hda_agent_tokens k WHERE k.token_id = hda_agent_tool_calls.token_id)));
CREATE POLICY hda_agent_tool_calls_retention_select ON hda_agent_tool_calls FOR SELECT TO hub_app USING (app.hdt_ticket_expired((SELECT k.ticket_id FROM hda_agent_tokens k WHERE k.token_id = hda_agent_tool_calls.token_id)));

GRANT DELETE ON hdt_mentions TO hub_app;
CREATE POLICY hdt_mentions_retention_only ON hdt_mentions AS RESTRICTIVE FOR DELETE TO hub_app USING (app.hdt_ticket_expired((SELECT m.ticket_id FROM hdt_ticket_messages m WHERE m.message_id = hdt_mentions.message_id)));
CREATE POLICY hdt_mentions_retention_delete ON hdt_mentions FOR DELETE TO hub_app USING (app.hdt_ticket_expired((SELECT m.ticket_id FROM hdt_ticket_messages m WHERE m.message_id = hdt_mentions.message_id)));
CREATE POLICY hdt_mentions_retention_select ON hdt_mentions FOR SELECT TO hub_app USING (app.hdt_ticket_expired((SELECT m.ticket_id FROM hdt_ticket_messages m WHERE m.message_id = hdt_mentions.message_id)));

GRANT DELETE ON hdt_tickets TO hub_app;
CREATE POLICY hdt_tickets_retention_only ON hdt_tickets AS RESTRICTIVE FOR DELETE TO hub_app USING (app.hdt_org_expired(org_id));
CREATE POLICY hdt_tickets_retention_delete ON hdt_tickets FOR DELETE TO hub_app USING (app.hdt_org_expired(org_id));
CREATE POLICY hdt_tickets_retention_select ON hdt_tickets FOR SELECT TO hub_app USING (app.hdt_org_expired(org_id));

-- Удаление пачки обращений одной транзакцией, снизу вверх. Функция с правами вызывающего: политики действуют, обращение
-- не по сроку молча пропускается, а строка, которую политика не отдала, останавливает удаление ошибкой внешнего ключа.
CREATE FUNCTION app.hdt_purge_tickets(requested uuid[]) RETURNS integer LANGUAGE plpgsql
SET search_path = pg_catalog, public AS
$$
DECLARE
  ids uuid[];
  tokens uuid[];
  messages uuid[];
  deleted integer;
BEGIN
  IF app.actor_type() <> 'system' THEN
    RAISE EXCEPTION 'Удаление обращений по сроку хранения: только система' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(array_agg(t.ticket_id), '{}') INTO ids FROM hdt_tickets t WHERE t.ticket_id = ANY (requested) AND app.hdt_ticket_expired(t.ticket_id);
  IF cardinality(ids) = 0 THEN
    RETURN 0;
  END IF;
  SELECT coalesce(array_agg(token_id), '{}') INTO tokens FROM hda_agent_tokens WHERE ticket_id = ANY (ids);
  SELECT coalesce(array_agg(message_id), '{}') INTO messages FROM hdt_ticket_messages WHERE ticket_id = ANY (ids);

  DELETE FROM hda_agent_events WHERE ticket_id = ANY (ids) OR run_token_id = ANY (tokens);
  DELETE FROM hda_agent_tool_calls WHERE token_id = ANY (tokens);
  DELETE FROM hda_agent_reports WHERE token_id = ANY (tokens);
  DELETE FROM hda_agent_tokens WHERE token_id = ANY (tokens);
  DELETE FROM hda_ai_actions WHERE ticket_id = ANY (ids);
  DELETE FROM hda_free_answers WHERE ticket_id = ANY (ids);
  DELETE FROM hda_candidate_sources WHERE ticket_id = ANY (ids);
  DELETE FROM hda_code_analysis_requests WHERE ticket_id = ANY (ids);
  DELETE FROM hda_message_translations WHERE ticket_id = ANY (ids);
  DELETE FROM hda_reply_translations WHERE ticket_id = ANY (ids);
  DELETE FROM hda_ticket_summaries WHERE ticket_id = ANY (ids);
  DELETE FROM hda_triage_suggestions WHERE ticket_id = ANY (ids);
  DELETE FROM hdc_domain_events WHERE ticket_id = ANY (ids);
  DELETE FROM hdk_article_sources WHERE ticket_id = ANY (ids);
  DELETE FROM hdk_deflection_events WHERE ticket_id = ANY (ids);
  DELETE FROM hdn_email_inbound WHERE ticket_id = ANY (ids);
  DELETE FROM hdn_email_threads WHERE ticket_id = ANY (ids);
  DELETE FROM hdn_notifications WHERE ticket_id = ANY (ids);
  DELETE FROM hdn_outbox WHERE ticket_id = ANY (ids);
  DELETE FROM hdp_problem_proposals WHERE ticket_id = ANY (ids);
  DELETE FROM hdt_message_originals WHERE ticket_id = ANY (ids);
  DELETE FROM hdt_reply_drafts WHERE ticket_id = ANY (ids);
  DELETE FROM hdt_ticket_events WHERE ticket_id = ANY (ids);
  DELETE FROM hdt_ticket_line_transfers WHERE ticket_id = ANY (ids);
  DELETE FROM hdt_ticket_presence WHERE ticket_id = ANY (ids);
  DELETE FROM hdt_ticket_reads WHERE ticket_id = ANY (ids);
  DELETE FROM hdt_ticket_tags WHERE ticket_id = ANY (ids);
  DELETE FROM hdt_ticket_watchers WHERE ticket_id = ANY (ids);
  DELETE FROM hdw_dev_task_links WHERE ticket_id = ANY (ids);
  DELETE FROM hdw_rule_runs WHERE ticket_id = ANY (ids);
  DELETE FROM hdw_webhook_deliveries WHERE ticket_id = ANY (ids);
  DELETE FROM hdt_mentions WHERE message_id = ANY (messages);
  DELETE FROM hdt_attachments WHERE ticket_id = ANY (ids);
  DELETE FROM hdt_ticket_messages WHERE ticket_id = ANY (ids);
  -- Ссылки из обращений вне пачки (слияние, связанное обращение) обнуляются.
  UPDATE hdt_tickets SET merged_into_id = NULL WHERE merged_into_id = ANY (ids) AND NOT ticket_id = ANY (ids);
  UPDATE hdt_tickets SET related_ticket_id = NULL WHERE related_ticket_id = ANY (ids) AND NOT ticket_id = ANY (ids);
  DELETE FROM hdt_tickets WHERE ticket_id = ANY (ids);
  GET DIAGNOSTICS deleted = ROW_COUNT;
  IF deleted <> cardinality(ids) THEN
    RAISE EXCEPTION 'Удаление обращений по сроку хранения: удалено % из %', deleted, cardinality(ids) USING ERRCODE = '42501';
  END IF;
  RETURN deleted;
END
$$;
COMMENT ON FUNCTION app.hdt_purge_tickets(uuid[]) IS 'Удаляет обращения по сроку хранения со связанными строками; только система и только обращения с договором, кончившимся больше трёх лет назад (решение 0511)';
REVOKE ALL ON FUNCTION app.hdt_purge_tickets(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.hdt_purge_tickets(uuid[]) TO hub_app;
