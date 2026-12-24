-- SRCH1, решение 0643. Маску строим по тем же триграммам, что word_similarity.
-- Первые девять бит отпечатка задают одну из 512 позиций. Совпадение позиций
-- разных триграмм может только оставить лишнюю пару для точного сравнения.
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION app.hdk_trgm_mask(value text) RETURNS bit varying
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT coalesce(bit_or(set_bit(0::bit(512), ('x' || left(md5(trigram), 3))::bit(9)::integer, 1)), 0::bit(512))
    FROM unnest(public.show_trgm(value)) AS trigrams(trigram)
$$;
COMMENT ON FUNCTION app.hdk_trgm_mask(text) IS 'Позиции триграмм приведённой строки для предварительного отбора перед word_similarity';
REVOKE ALL ON FUNCTION app.hdk_trgm_mask(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.hdk_trgm_mask(text) TO hub_app;

-- Вычисляемые столбцы не могут ссылаться на вычисляемый title_key (0551).
-- Оба поля добавляем за одну перезапись таблицы.
ALTER TABLE hdk_search_documents
  ADD COLUMN title_mask bit(512) GENERATED ALWAYS AS
    (CASE WHEN part = 0 THEN app.hdk_trgm_mask(lower(app.hdk_search_text(locale, title))) END) STORED,
  ADD COLUMN title_trigrams integer GENERATED ALWAYS AS
    (CASE WHEN part = 0 THEN cardinality(public.show_trgm(lower(app.hdk_search_text(locale, title)))) END) STORED;
COMMENT ON COLUMN hdk_search_documents.title_mask IS 'Маска триграмм title_key для нулевой части документа';
COMMENT ON COLUMN hdk_search_documents.title_trigrams IS 'Число разных триграмм title_key до объединения позиций в маске';
