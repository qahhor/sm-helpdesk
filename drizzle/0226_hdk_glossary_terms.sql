-- Глоссарий статей базы знаний (веха K5, поток Б, задача 5; ТЗ KB-40, UX-W-15, 18.8 kb_glossary_terms, 18.5
-- "глоссарий ведёт управляющий"; решения 8 и 9 плана K5; решение 0241). Таблица с префиксом модуля hdk (решение 0188,
-- пункт 8): в ТЗ kb_glossary_terms.
--
-- Строка на термин: термин по языкам (русский обязателен), допустимые и запрещённые варианты по языкам, пояснение.
-- Глоссарий общий для всех пространств. Его читают подсветка и замена в редакторе (поток Б), глоссарий во входе
-- перевода (поток А) и замечания "термин" проверки качества (поток В); в модель уходят только термины пары языков,
-- найденные в тексте, без пояснения (решение 6 плана, ответ владельца 0245). Кто что может:
-- - читает сотрудник с уровнем 1 хотя бы в одном пространстве и система;
-- - пишет и удаляет управляющий (уровень 5 хотя бы в одном пространстве; администратор портала всегда 5) и система
--   (перенос glossary.csv командой kb:glossary-import); журнал аудита пишет код той же транзакцией;
-- - клиент, посетитель и AI-сотрудник: политик нет, ни одной строки.

SET LOCAL lock_timeout = '5s';

-- Варианты одного вида по языкам: объект только с ключами 'ru', 'uz', 'en'; у каждого языка от 1 до 10 разных без
-- учёта регистра вариантов, строки 1-80 знаков без пробелов по краям; вариант не равен термину своего языка (без
-- учёта регистра). Порядок проверок задан CASE: длина массива у не массива дала бы ошибку, а не ложь.
CREATE FUNCTION app.hdk_glossary_variants_ok(variants jsonb, terms jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp AS
$$
  SELECT CASE
    WHEN jsonb_typeof(variants) <> 'object' THEN false
    WHEN variants - 'ru' - 'uz' - 'en' <> '{}'::jsonb THEN false
    ELSE NOT EXISTS (
      SELECT 1 FROM jsonb_each(variants) e(locale, list)
       WHERE CASE
         WHEN jsonb_typeof(list) <> 'array' THEN true
         WHEN jsonb_array_length(list) NOT BETWEEN 1 AND 10 THEN true
         WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(list) v(item) WHERE jsonb_typeof(item) <> 'string') THEN true
         WHEN EXISTS (SELECT 1 FROM jsonb_array_elements_text(list) v(item)
                       WHERE char_length(item) NOT BETWEEN 1 AND 80 OR item <> btrim(item) OR lower(item) = lower(terms ->> e.locale)) THEN true
         ELSE (SELECT count(DISTINCT lower(item)) FROM jsonb_array_elements_text(list) v(item)) <> jsonb_array_length(list)
       END)
  END
$$;
COMMENT ON FUNCTION app.hdk_glossary_variants_ok(jsonb, jsonb) IS 'Проверка вариантов глоссария: объект с ключами ru, uz, en; у языка 1-10 разных строк 1-80 знаков без пробелов по краям, не равных термину своего языка без учёта регистра';

CREATE TABLE hdk_glossary_terms (
  term_id     uuid        NOT NULL DEFAULT uuidv7(),
  terms       jsonb       NOT NULL,
  allowed     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  forbidden   jsonb       NOT NULL DEFAULT '{}'::jsonb,
  note        text,
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_glossary_terms_pk PRIMARY KEY (term_id),
  -- Термин объектом только с ключами 'ru', 'uz', 'en'; русский обязателен. Проверка "terms ? 'ru'" нужна: без ключа
  -- остальные условия дают пусто, а пустой итог CHECK пропускает (как hdk_tags_c1).
  CONSTRAINT hdk_glossary_terms_c1 CHECK (jsonb_typeof(terms) = 'object' AND terms - 'ru' - 'uz' - 'en' = '{}'::jsonb AND terms ? 'ru'),
  -- Термин языка, если есть: строка 1-80 знаков без пробелов по краям; 'ru' есть всегда (hdk_glossary_terms_c1).
  CONSTRAINT hdk_glossary_terms_c2 CHECK (jsonb_typeof(terms -> 'ru') = 'string' AND char_length(terms ->> 'ru') BETWEEN 1 AND 80 AND terms ->> 'ru' = btrim(terms ->> 'ru')
                                          AND (NOT terms ? 'uz' OR (jsonb_typeof(terms -> 'uz') = 'string' AND char_length(terms ->> 'uz') BETWEEN 1 AND 80 AND terms ->> 'uz' = btrim(terms ->> 'uz')))
                                          AND (NOT terms ? 'en' OR (jsonb_typeof(terms -> 'en') = 'string' AND char_length(terms ->> 'en') BETWEEN 1 AND 80 AND terms ->> 'en' = btrim(terms ->> 'en')))),
  CONSTRAINT hdk_glossary_terms_c3 CHECK (app.hdk_glossary_variants_ok(allowed, terms)),
  CONSTRAINT hdk_glossary_terms_c4 CHECK (app.hdk_glossary_variants_ok(forbidden, terms)),
  CONSTRAINT hdk_glossary_terms_c5 CHECK (note IS NULL OR (char_length(note) BETWEEN 1 AND 500 AND note = btrim(note)))
);

-- Два термина с одним русским написанием без учёта регистра не нужны: это один термин.
CREATE UNIQUE INDEX hdk_glossary_terms_u1 ON hdk_glossary_terms (lower(terms ->> 'ru'));

COMMENT ON TABLE hdk_glossary_terms IS 'Глоссарий статей базы знаний (KB-40): термин по языкам, допустимые и запрещённые варианты, пояснение. Общий для всех пространств. Читают сотрудники с уровнем 1, пишет управляющий (уровень 5) и система; клиенту, посетителю и AI-сотруднику закрыт';
COMMENT ON COLUMN hdk_glossary_terms.term_id IS 'Идентификатор термина';
COMMENT ON COLUMN hdk_glossary_terms.terms IS 'Термин по языкам: { ru, uz?, en? }, до 80 знаков, ru обязателен. Им заменяется запрещённый вариант языка. Данные, а не строка интерфейса';
COMMENT ON COLUMN hdk_glossary_terms.allowed IS 'Допустимые варианты по языкам: { ru?: [...], uz?: [...], en?: [...] }, до 10 на язык. Не подсвечиваются и закрывают запрещённый вариант внутри себя';
COMMENT ON COLUMN hdk_glossary_terms.forbidden IS 'Запрещённые варианты по языкам: { ru?: [...], uz?: [...], en?: [...] }, до 10 на язык. Редактор подсвечивает их и предлагает термин языка';
COMMENT ON COLUMN hdk_glossary_terms.note IS 'Пояснение для сотрудников, до 500 знаков. Показывается в подсказке редактора; в модель не уходит';
COMMENT ON COLUMN hdk_glossary_terms.created_by IS 'Кто создал строку. У системы пусто. Заполняет база';
COMMENT ON COLUMN hdk_glossary_terms.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_glossary_terms.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_glossary_terms.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_glossary_terms_c1 ON hdk_glossary_terms IS 'Термин объектом только с ключами ru, uz, en; русский обязателен';
COMMENT ON CONSTRAINT hdk_glossary_terms_c2 ON hdk_glossary_terms IS 'Термин каждого языка: строка 1-80 знаков без пробелов по краям';
COMMENT ON CONSTRAINT hdk_glossary_terms_c3 ON hdk_glossary_terms IS 'Допустимые варианты: языки ru, uz, en, 1-10 разных строк до 80 знаков, не равных термину языка';
COMMENT ON CONSTRAINT hdk_glossary_terms_c4 ON hdk_glossary_terms IS 'Запрещённые варианты: языки ru, uz, en, 1-10 разных строк до 80 знаков, не равных термину языка';
COMMENT ON CONSTRAINT hdk_glossary_terms_c5 ON hdk_glossary_terms IS 'Пояснение, если есть: 1-500 знаков без пробелов по краям';
COMMENT ON INDEX hdk_glossary_terms_u1 IS 'Русский термин уникален без учёта регистра';

CREATE TRIGGER t_hdk_glossary_terms_stamp
  BEFORE INSERT OR UPDATE ON hdk_glossary_terms
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
-- app.kb_spaces считает уровни один раз на запрос (внутри SELECT); у не сотрудника массив пуст.
ALTER TABLE hdk_glossary_terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_glossary_terms FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_glossary_terms_system_all ON hdk_glossary_terms FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdk_glossary_terms_staff_select ON hdk_glossary_terms FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND cardinality((SELECT app.kb_spaces(1))::uuid[]) > 0);
CREATE POLICY hdk_glossary_terms_manager_insert ON hdk_glossary_terms FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND cardinality((SELECT app.kb_spaces(5))::uuid[]) > 0);
CREATE POLICY hdk_glossary_terms_manager_update ON hdk_glossary_terms FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND cardinality((SELECT app.kb_spaces(5))::uuid[]) > 0)
  WITH CHECK (app.actor_type() = 'staff' AND cardinality((SELECT app.kb_spaces(5))::uuid[]) > 0);
CREATE POLICY hdk_glossary_terms_manager_delete ON hdk_glossary_terms FOR DELETE TO hub_app
  USING (app.actor_type() = 'staff' AND cardinality((SELECT app.kb_spaces(5))::uuid[]) > 0);
COMMENT ON POLICY hdk_glossary_terms_system_all ON hdk_glossary_terms IS 'Система читает термины для перевода и проверки качества и переносит glossary.csv (kb:glossary-import)';
COMMENT ON POLICY hdk_glossary_terms_staff_select ON hdk_glossary_terms IS 'Читает сотрудник с уровнем 1 хотя бы в одном пространстве: глоссарий общий для всех пространств';
COMMENT ON POLICY hdk_glossary_terms_manager_insert ON hdk_glossary_terms IS 'Термин добавляет управляющий (уровень 5 хотя бы в одном пространстве, ТЗ 18.5)';
COMMENT ON POLICY hdk_glossary_terms_manager_update ON hdk_glossary_terms IS 'Термин меняет управляющий (уровень 5 хотя бы в одном пространстве)';
COMMENT ON POLICY hdk_glossary_terms_manager_delete ON hdk_glossary_terms IS 'Термин удаляет управляющий (уровень 5 хотя бы в одном пространстве)';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_glossary_terms TO hub_app;
