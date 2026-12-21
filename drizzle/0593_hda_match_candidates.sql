-- RDY1, P0-03. Фильтрация до разворачивания 31 строки. Решение 0634.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION app.hda_code_matches(p_code text, p_lines text[], p_statuses text[])
RETURNS TABLE (entry_id uuid, signature text, key text, status text, line_no integer, template_length integer)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS
$$
DECLARE
  v_lines text[];
  v_lower text[];
  v_all text;
  v_code text := upper(nullif(btrim(p_code), ''));
  v_started timestamptz := clock_timestamp();
  v_checked integer := 0;
  v_ids uuid[] := '{}';
  v_signatures text[] := '{}';
  v_keys text[] := '{}';
  v_statuses text[] := '{}';
  v_line_nos integer[] := '{}';
  v_lengths integer[] := '{}';
  r record;
BEGIN
  SELECT coalesce(array_agg(left(u.line, 500) ORDER BY u.n), '{}'), coalesce(array_agg(lower(left(u.line, 500)) ORDER BY u.n), '{}')
    INTO v_lines, v_lower
    FROM unnest(p_lines[1:31]) WITH ORDINALITY AS u(line, n)
   WHERE u.line IS NOT NULL AND btrim(u.line) <> '';
  IF cardinality(v_lines) = 0 THEN
    RETURN;
  END IF;
  -- Каждое обязательное слово должно встретиться хотя бы где-то в сообщении.
  -- Это только предварительный отбор. У прошедших его шаблонов проверяем все
  -- слова в одной строке, затем выражение, в прежнем порядке и с прежним бюджетом.
  v_all := array_to_string(v_lower, E'\n');
  FOR r IN
    WITH candidates AS MATERIALIZED (
      SELECT t.pattern, t.literals, char_length(t.template) AS len, t.locale,
             e.entry_id AS id, e.signature AS sig, e.key AS k, e.status AS st
        FROM public.hda_code_error_templates t
        JOIN public.hda_code_error_entries e ON e.entry_id = t.entry_id
       WHERE e.status = ANY (p_statuses)
         AND (e.code IS NULL OR v_code IS NULL OR e.code = v_code)
         AND cardinality(t.literals) > 0
         AND NOT EXISTS (SELECT FROM unnest(t.literals) AS w(word) WHERE strpos(v_all, w.word) = 0)
    )
    SELECT c.pattern, c.len, c.id, c.sig, c.k, c.st, x.n
      FROM candidates c CROSS JOIN unnest(v_lower) WITH ORDINALITY AS x(line, n)
     WHERE position(c.literals[1] IN x.line) > 0
       AND NOT EXISTS (SELECT FROM unnest(c.literals[2:]) AS w(word) WHERE strpos(x.line, w.word) = 0)
     ORDER BY c.len DESC, c.k, c.locale, x.n
  LOOP
    v_checked := v_checked + 1;
    -- Предел работы: дальше сопоставление не идёт, сигнатура определяется по 11.5.
    IF v_checked > 500 OR clock_timestamp() - v_started > interval '300 milliseconds' THEN
      RETURN;
    END IF;
    BEGIN
      IF v_lines[r.n] ~* r.pattern THEN
        v_ids := v_ids || r.id;
        v_signatures := v_signatures || r.sig;
        v_keys := v_keys || r.k;
        v_statuses := v_statuses || r.st;
        v_line_nos := v_line_nos || r.n::integer;
        v_lengths := v_lengths || r.len;
      END IF;
    EXCEPTION WHEN invalid_regular_expression OR program_limit_exceeded THEN
      NULL;
    END;
  END LOOP;
  RETURN QUERY SELECT * FROM unnest(v_ids, v_signatures, v_keys, v_statuses, v_line_nos, v_lengths);
END
$$;
