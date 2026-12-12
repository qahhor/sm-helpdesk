-- Внутренние имена записи каталога ошибок при проверке решения перед публикацией (разбор модуля hda, план MR3,
-- задача И; решение 0360). Раньше имена читались в транзакции сотрудника, и у того, кто не видит знаний из кода
-- (agent_l1), список был пуст: пути и объекты из кода в тексте решения не находились.
--
-- Функция владельца отвечает только именами, которые уже есть в переданном тексте, и только тому, кто пишет решения
-- (app.kb_can_write: система и сотрудники, кроме product). Список имён записи она не отдаёт никому. Правило имён как в
-- прежнем коде (FR-CODE-07): ключ, объекты, части объекта от 4 знаков, пути и имена файлов.

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION app.hda_code_entry_terms_in(p_entry uuid, p_text text) RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$
  WITH e AS (
    SELECT key, raised_in FROM public.hda_code_error_entries WHERE entry_id = p_entry AND app.kb_can_write()
  ),
  places AS (
    SELECT r->>'object' AS object, r->>'path' AS path FROM e, jsonb_array_elements(e.raised_in) AS r
  ),
  terms AS (
    SELECT key AS term FROM e
    UNION SELECT object FROM places
    UNION SELECT part FROM places, regexp_split_to_table(places.object, '[.:#$]') AS part
    UNION SELECT path FROM places
    UNION SELECT regexp_replace(path, '^.*/', '') FROM places
  )
  SELECT coalesce(array_agg(DISTINCT btrim(term)), '{}')
    FROM terms
   WHERE term IS NOT NULL AND char_length(btrim(term)) >= 4 AND strpos(lower(coalesce(p_text, '')), lower(btrim(term))) > 0
$$;
COMMENT ON FUNCTION app.hda_code_entry_terms_in(uuid, text) IS 'Внутренние имена записи каталога, которые есть в тексте; только тому, кто пишет решения. Список имён не отдаёт (решение 0360)';
REVOKE ALL ON FUNCTION app.hda_code_entry_terms_in(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.hda_code_entry_terms_in(uuid, text) TO hub_app;
