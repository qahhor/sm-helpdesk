-- Пометка "статью нужно исправить" из обращения одной транзакцией (проход исправлений K3 и K4, задача координатора 1;
-- решение 0239 заменяет пункт 14 решения 0237). Раньше заметку писал сотрудник, а пометку актуальности feedback ставила
-- система второй транзакцией: сбой между ними оставлял заметку без пометки. Сторож свежести
-- app.hdk_articles_freshness_guard не даёт сотруднику ниже уровня 4 менять пометку, и он не ослабляется.
--
-- Узкая дверь: app.kb_flag_needs_fix(статья) от сотрудника с уровнем автора (2) в пространстве статьи ставит только
-- needs_review_reason = 'feedback' (с моментом, без эскалации) действующей опубликованной статье без пометки. Пометку
-- пишет внутренняя функция app.kb_flag_needs_fix_apply с актором system на время одного оператора (set_config уровня
-- транзакции, затем актор вызывающего возвращается): сторож видит систему, как у задач kb.freshness и kb.feedback_apply. Внутреннюю функцию роль приложения вызвать не
-- может. Журнал kb.needs_review_marked и уведомление владельцу пишет вызывающий в той же транзакции.

SET LOCAL lock_timeout = '5s';

-- Владелец базы меняет в статье только пометку актуальности и только из этих функций: строки без пометки.
CREATE POLICY hdk_articles_owner_flag_update ON hdk_articles FOR UPDATE TO hub_owner
  USING (status = 'active' AND needs_review_reason IS NULL)
  WITH CHECK (status = 'active' AND needs_review_reason = 'feedback');
COMMENT ON POLICY hdk_articles_owner_flag_update ON hdk_articles IS 'Владелец базы ставит пометку feedback действующей статье без пометки: только функция app.kb_flag_needs_fix_apply (пометка из обращения)';

CREATE FUNCTION app.kb_flag_needs_fix_apply(article uuid) RETURNS TABLE (article_id uuid, article_number bigint, space_id uuid, owner_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public, pg_temp AS
$$
DECLARE
  prev_type text := current_setting('app.actor_type', true);
  prev_user text := current_setting('app.user_id', true);
BEGIN
  -- Актор system только на время одного оператора: сторож свежести и триггеры статьи видят систему, затем актор
  -- вызывающего возвращается (параметры уровня транзакции, как их ставит withActor).
  PERFORM set_config('app.actor_type', 'system', true);
  PERFORM set_config('app.user_id', '', true);
  RETURN QUERY
    UPDATE public.hdk_articles a
       SET needs_review_reason = 'feedback', needs_review_since = now(), review_escalated_on = NULL
     WHERE a.article_id = article AND a.status = 'active' AND a.needs_review_reason IS NULL
       AND EXISTS (SELECT 1 FROM public.hdk_published p WHERE p.article_id = a.article_id)
    RETURNING a.article_id, a.number, a.space_id, a.owner_id;
  PERFORM set_config('app.actor_type', coalesce(prev_type, ''), true);
  PERFORM set_config('app.user_id', coalesce(prev_user, ''), true);
END
$$;
COMMENT ON FUNCTION app.kb_flag_needs_fix_apply(uuid) IS 'Внутренняя: пометка feedback от имени системы. Вызывает только app.kb_flag_needs_fix, роли приложения права нет';
REVOKE ALL ON FUNCTION app.kb_flag_needs_fix_apply(uuid) FROM PUBLIC;

CREATE FUNCTION app.kb_flag_needs_fix(article uuid) RETURNS TABLE (article_id uuid, article_number bigint, space_id uuid, owner_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$
DECLARE
  space uuid;
BEGIN
  IF app.actor_type() <> 'staff' THEN
    RAISE EXCEPTION 'Пометка статьи: только сотрудник' USING ERRCODE = '42501';
  END IF;
  SELECT a.space_id INTO space FROM public.hdk_articles a WHERE a.article_id = article;
  IF NOT FOUND OR app.kb_level(space) < 2 THEN
    RAISE EXCEPTION 'Пометка статьи: нужен уровень автора в пространстве статьи' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM app.kb_flag_needs_fix_apply(article);
END
$$;
COMMENT ON FUNCTION app.kb_flag_needs_fix(uuid) IS 'Пометка "статью нужно исправить" из обращения: сотрудник с уровнем 2 в пространстве статьи ставит только пометку feedback действующей опубликованной статье без пометки. Строка: отмеченная статья; пусто: пометка уже стоит или статья не опубликована';
REVOKE ALL ON FUNCTION app.kb_flag_needs_fix(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.kb_flag_needs_fix(uuid) TO hub_app;
