-- Веха K8, часть 2а, поток Б (ТЗ KB-56; план K8-2, решения 10-13; решение 0259): пробелы в знаниях для AI-сотрудника
-- и черновики статей трёх видов.
--
-- 1. Представление hda_agent_gaps: открытые и запланированные пробелы без примеров запросов (решение 0259, ответ 2).
--    Номер статьи темы выдаётся, только если статья лежит в пространстве, открытом агенту (как у hda_agent_candidates).
--    Токену запуска и не агенту пусто.
-- 2. Ограничительная политика hdk_articles_agent_kind: актор agent заводит статью только видов solution, instruction,
--    faq и только во "Внутреннем" пространстве по умолчанию (ответ 3). Права только сужаются.
-- 3. Функция app.agent_gap_draft: черновик агента записывается статьёй открытого пробела без статьи, состояние темы
--    остаётся open (решение 0259, уточнение 3). Таблицу hdk_gaps агент по-прежнему не читает и не меняет.

SET LOCAL lock_timeout = '5s';

-- Владелец читает пробелы для представления, которое само отбирает строки (как hdk_articles_owner_select, 0110).
CREATE POLICY hdk_gaps_owner_select ON hdk_gaps FOR SELECT TO hub_owner USING (true);
COMMENT ON POLICY hdk_gaps_owner_select ON hdk_gaps IS 'Владелец читает строки для представления hda_agent_gaps, которое само отбирает строки, и для функции app.agent_gap_draft';

CREATE VIEW hda_agent_gaps WITH (security_barrier = true) AS
SELECT g.gap_id, g.module_id, g.topic, g.source, g.locale, g.count, g.last_seen_on, g.status,
       (SELECT a.number FROM hdk_articles a
         WHERE a.article_id = g.article_id AND a.space_id = ANY ((SELECT app.agent_kb_spaces())::uuid[])) AS article_number
  FROM hdk_gaps g
 WHERE app.actor_type() = 'agent'
   AND app.agent_token_active()
   AND app.agent_ticket_id() IS NULL
   AND g.status IN ('open', 'planned');
COMMENT ON VIEW hda_agent_gaps IS 'Пробелы в знаниях для AI-сотрудника (KB-56): открытые и запланированные темы, модуль, источник, число и дата последнего случая. Примеров запросов нет (решение 0259). Номер статьи темы только из пространства, открытого агенту. Токену запуска пусто';
GRANT SELECT ON hda_agent_gaps TO hub_app;

CREATE POLICY hdk_articles_agent_kind ON hdk_articles AS RESTRICTIVE FOR INSERT TO hub_app
  WITH CHECK (
    app.actor_type() <> 'agent'
    OR (type IN ('solution', 'instruction', 'faq') AND space_id = '019ac000-0000-7000-8000-000000000003'::uuid)
  );
COMMENT ON POLICY hdk_articles_agent_kind ON hdk_articles IS 'AI-сотрудник заводит черновик только видов solution, instruction, faq и только во "Внутреннем" пространстве по умолчанию (решение 0259)';

-- Владелец записывает статью в пробел в функции ниже: у актора agent прав на hdk_gaps нет.
CREATE POLICY hdk_gaps_owner_update ON hdk_gaps FOR UPDATE TO hub_owner
  USING (status = 'open' AND article_id IS NULL) WITH CHECK (status = 'open' AND article_id IS NOT NULL);
COMMENT ON POLICY hdk_gaps_owner_update ON hdk_gaps IS 'Владелец записывает черновик AI-сотрудника статьёй открытого пробела без статьи в функции app.agent_gap_draft; состояние не меняется';

CREATE FUNCTION app.agent_gap_draft(gap uuid, article uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
BEGIN
  IF NOT (app.actor_type() = 'agent' AND app.agent_ticket_id() IS NULL AND app.agent_new_article(article)) THEN
    RAISE EXCEPTION 'Пробел в знаниях: статью темы записывает только AI-сотрудник своим новым черновиком' USING ERRCODE = '42501';
  END IF;
  UPDATE public.hdk_gaps SET article_id = article WHERE gap_id = gap AND status = 'open' AND article_id IS NULL;
  RETURN FOUND;
END
$$;
COMMENT ON FUNCTION app.agent_gap_draft(uuid, uuid) IS 'Черновик AI-сотрудника, только что заведённый в этой транзакции, становится статьёй открытого пробела без статьи; состояние темы остаётся open. Ложь: темы нет, она не открыта или статья уже есть (решение 0259)';
REVOKE ALL ON FUNCTION app.agent_gap_draft(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.agent_gap_draft(uuid, uuid) TO hub_app;
