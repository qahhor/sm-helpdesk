-- Шаблоны статей по видам (веха K1, задача 5; ТЗ KB-31, UX-W-12, 18.8 строка 4388; решение 0205). Таблица с префиксом
-- модуля hdk (решение 0188, пункт 8): в ТЗ kb_templates. Шаблон это данные (вид, язык, название, документ), а не
-- строки интерфейса: тексты шаблонов по умолчанию пишет эта миграция по правилам голоса (решение 7 плана K1).
--
-- Кто что может:
-- - читает сотрудник с уровнем 1 хотя бы в одном пространстве (шаблоны общие для всех пространств) и система;
-- - создаёт, правит и удаляет сотрудник с уровнем 5 хотя бы в одном пространстве (как теги, решение 0192) и система;
-- - клиент, посетитель и AI-сотрудник шаблонов не видят: политик для них нет.
-- Шаблон по умолчанию (по одному на вид и язык) ставит только миграция и система; его нельзя удалить, вид, язык и
-- признак "по умолчанию" у шаблона не меняются (триггер). У ai_fragment шаблона нет (KB-28 это веха K4).

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- hdk_templates: шаблоны документа нового черновика
-- ---------------------------------------------------------------------------
CREATE TABLE hdk_templates (
  template_id uuid        NOT NULL DEFAULT uuidv7(),
  type        text        NOT NULL,
  locale      text        NOT NULL,
  name        text        NOT NULL,
  doc         jsonb       NOT NULL,
  position    integer     NOT NULL DEFAULT 0,
  is_default  boolean     NOT NULL DEFAULT false,
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_templates_pk PRIMARY KEY (template_id),
  CONSTRAINT hdk_templates_c1 CHECK (type IN ('solution', 'instruction', 'faq', 'release_note', 'regulation')),
  CONSTRAINT hdk_templates_c2 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_templates_c3 CHECK (char_length(name) BETWEEN 1 AND 120 AND name = btrim(name)),
  -- Полную проверку документа делает схема Zod при сохранении (src/modules/hdk/doc-schema.ts), как у версий статьи
  -- (hdk_article_versions_c4): база держит форму и предел размера.
  CONSTRAINT hdk_templates_c4 CHECK (jsonb_typeof(doc) = 'object' AND doc -> 'version' = '1' AND jsonb_typeof(doc -> 'blocks') = 'array'
                                     AND octet_length(doc::text) <= 1048576),
  CONSTRAINT hdk_templates_c5 CHECK (position BETWEEN 0 AND 10000)
);

-- Один шаблон по умолчанию на вид и язык: его берёт новая статья без выбора шаблона.
CREATE UNIQUE INDEX hdk_templates_u1 ON hdk_templates (type, locale) WHERE is_default;
CREATE INDEX hdk_templates_i1 ON hdk_templates (type, locale, position);

COMMENT ON TABLE hdk_templates IS 'Шаблоны документа новой статьи по видам и языкам (KB-31, UX-W-12). Общие для всех пространств. Читают сотрудники с уровнем 1, пишут с уровнем 5; клиенту, посетителю и AI-сотруднику закрыто';
COMMENT ON COLUMN hdk_templates.template_id IS 'Идентификатор шаблона';
COMMENT ON COLUMN hdk_templates.type IS 'Вид статьи (KB-34): solution, instruction, faq, release_note, regulation. У ai_fragment шаблона нет';
COMMENT ON COLUMN hdk_templates.locale IS 'Язык текста шаблона: ru, uz, en';
COMMENT ON COLUMN hdk_templates.name IS 'Название шаблона в выборе "Новая статья", до 120 знаков. Данные, а не строка интерфейса';
COMMENT ON COLUMN hdk_templates.doc IS 'Документ шаблона в формате статьи ({ version: 1, blocks }). Новая статья получает его блоки с новыми идентификаторами';
COMMENT ON COLUMN hdk_templates.position IS 'Порядок в выборе шаблона внутри вида и языка';
COMMENT ON COLUMN hdk_templates.is_default IS 'Шаблон по умолчанию для вида и языка: ставит миграция и система, не удаляется и не меняется на другой';
COMMENT ON COLUMN hdk_templates.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_templates.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_templates.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_templates.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_templates_c1 ON hdk_templates IS 'Вид статьи из пяти видов с шаблоном';
COMMENT ON CONSTRAINT hdk_templates_c2 ON hdk_templates IS 'Язык из трёх языков портала';
COMMENT ON CONSTRAINT hdk_templates_c3 ON hdk_templates IS 'Название 1-120 знаков без пробелов по краям';
COMMENT ON CONSTRAINT hdk_templates_c4 ON hdk_templates IS 'Форма документа статьи и предел размера 1 МБ, как hdk_article_versions_c4';
COMMENT ON CONSTRAINT hdk_templates_c5 ON hdk_templates IS 'Порядок от 0 до 10000';
COMMENT ON INDEX hdk_templates_u1 IS 'Не больше одного шаблона по умолчанию на вид и язык';
COMMENT ON INDEX hdk_templates_i1 IS 'Шаблоны вида и языка по порядку: выбор при создании статьи';

CREATE TRIGGER t_hdk_templates_stamp
  BEFORE INSERT OR UPDATE ON hdk_templates
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- Шаблон по умолчанию постоянен: без него новая статья вида осталась бы без заготовки из данных. Вид и язык любого
-- шаблона не меняются: другой вид это новый шаблон.
CREATE FUNCTION app.hdk_templates_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.is_default AND app.actor_type() <> 'system' THEN
      RAISE EXCEPTION 'Шаблон: шаблон по умолчанию не удаляется' USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.type IS DISTINCT FROM OLD.type OR NEW.locale IS DISTINCT FROM OLD.locale OR NEW.is_default IS DISTINCT FROM OLD.is_default THEN
    RAISE EXCEPTION 'Шаблон: вид, язык и признак "по умолчанию" не меняются' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_templates_guard() IS 'Триггер: шаблон по умолчанию удаляет только система; вид, язык и признак "по умолчанию" шаблона не меняются';

CREATE TRIGGER t_hdk_templates_guard
  BEFORE UPDATE OR DELETE ON hdk_templates
  FOR EACH ROW EXECUTE FUNCTION app.hdk_templates_guard();

-- ---------------------------------------------------------------------------
-- Шаблоны по умолчанию
-- ---------------------------------------------------------------------------
-- По шаблону на каждый из пяти видов на трёх языках. Шаблон решения повторяет три заголовка заготовки этапа 1
-- (messages agent.solutions.template), поэтому articleTemplate остаётся запасным путём без строк шаблона. Функцию
-- вызывают миграция и очистка интеграционных тестов, как app.hdk_default_spaces().
CREATE FUNCTION app.hdk_default_templates() RETURNS void LANGUAGE sql AS
$$
  INSERT INTO public.hdk_templates (template_id, type, locale, name, doc, position, is_default) VALUES
    ('019ad000-0000-7000-8000-000000000001', 'solution', 'ru', 'Решение проблемы', '{"version":1,"blocks":[{"type":"heading","attrs":{"id":"tplsolru01","level":2},"content":[{"type":"text","text":"Что видит пользователь"}]},{"type":"paragraph","attrs":{"id":"tplsolru02"}},{"type":"heading","attrs":{"id":"tplsolru03","level":2},"content":[{"type":"text","text":"Почему так происходит"}]},{"type":"paragraph","attrs":{"id":"tplsolru04"}},{"type":"heading","attrs":{"id":"tplsolru05","level":2},"content":[{"type":"text","text":"Что сделать"}]},{"type":"step","attrs":{"id":"tplsolru06"},"content":[{"type":"paragraph","attrs":{"id":"tplsolru07"}}]}]}', 1, true),
    ('019ad000-0000-7000-8000-000000000002', 'solution', 'uz', 'Muammo yechimi', '{"version":1,"blocks":[{"type":"heading","attrs":{"id":"tplsoluz01","level":2},"content":[{"type":"text","text":"Foydalanuvchi nimani ko''radi"}]},{"type":"paragraph","attrs":{"id":"tplsoluz02"}},{"type":"heading","attrs":{"id":"tplsoluz03","level":2},"content":[{"type":"text","text":"Nega shunday bo''ladi"}]},{"type":"paragraph","attrs":{"id":"tplsoluz04"}},{"type":"heading","attrs":{"id":"tplsoluz05","level":2},"content":[{"type":"text","text":"Nima qilish kerak"}]},{"type":"step","attrs":{"id":"tplsoluz06"},"content":[{"type":"paragraph","attrs":{"id":"tplsoluz07"}}]}]}', 1, true),
    ('019ad000-0000-7000-8000-000000000003', 'solution', 'en', 'Problem solution', '{"version":1,"blocks":[{"type":"heading","attrs":{"id":"tplsolen01","level":2},"content":[{"type":"text","text":"What the user sees"}]},{"type":"paragraph","attrs":{"id":"tplsolen02"}},{"type":"heading","attrs":{"id":"tplsolen03","level":2},"content":[{"type":"text","text":"Why it happens"}]},{"type":"paragraph","attrs":{"id":"tplsolen04"}},{"type":"heading","attrs":{"id":"tplsolen05","level":2},"content":[{"type":"text","text":"What to do"}]},{"type":"step","attrs":{"id":"tplsolen06"},"content":[{"type":"paragraph","attrs":{"id":"tplsolen07"}}]}]}', 1, true),
    ('019ad000-0000-7000-8000-000000000004', 'instruction', 'ru', 'Инструкция', '{"version":1,"blocks":[{"type":"heading","attrs":{"id":"tplinsru01","level":2},"content":[{"type":"text","text":"Что понадобится"}]},{"type":"paragraph","attrs":{"id":"tplinsru02"}},{"type":"heading","attrs":{"id":"tplinsru03","level":2},"content":[{"type":"text","text":"Что сделать"}]},{"type":"step","attrs":{"id":"tplinsru04"},"content":[{"type":"paragraph","attrs":{"id":"tplinsru05"}}]},{"type":"heading","attrs":{"id":"tplinsru06","level":2},"content":[{"type":"text","text":"Что получится"}]},{"type":"paragraph","attrs":{"id":"tplinsru07"}}]}', 2, true),
    ('019ad000-0000-7000-8000-000000000005', 'instruction', 'uz', 'Yo''riqnoma', '{"version":1,"blocks":[{"type":"heading","attrs":{"id":"tplinsuz01","level":2},"content":[{"type":"text","text":"Nima kerak bo''ladi"}]},{"type":"paragraph","attrs":{"id":"tplinsuz02"}},{"type":"heading","attrs":{"id":"tplinsuz03","level":2},"content":[{"type":"text","text":"Nima qilish kerak"}]},{"type":"step","attrs":{"id":"tplinsuz04"},"content":[{"type":"paragraph","attrs":{"id":"tplinsuz05"}}]},{"type":"heading","attrs":{"id":"tplinsuz06","level":2},"content":[{"type":"text","text":"Natijada nima bo''ladi"}]},{"type":"paragraph","attrs":{"id":"tplinsuz07"}}]}', 2, true),
    ('019ad000-0000-7000-8000-000000000006', 'instruction', 'en', 'Instruction', '{"version":1,"blocks":[{"type":"heading","attrs":{"id":"tplinsen01","level":2},"content":[{"type":"text","text":"What you need"}]},{"type":"paragraph","attrs":{"id":"tplinsen02"}},{"type":"heading","attrs":{"id":"tplinsen03","level":2},"content":[{"type":"text","text":"What to do"}]},{"type":"step","attrs":{"id":"tplinsen04"},"content":[{"type":"paragraph","attrs":{"id":"tplinsen05"}}]},{"type":"heading","attrs":{"id":"tplinsen06","level":2},"content":[{"type":"text","text":"What you get"}]},{"type":"paragraph","attrs":{"id":"tplinsen07"}}]}', 2, true),
    ('019ad000-0000-7000-8000-000000000007', 'faq', 'ru', 'Вопрос и ответ', '{"version":1,"blocks":[{"type":"heading","attrs":{"id":"tplfaqru01","level":2},"content":[{"type":"text","text":"Ответ"}]},{"type":"paragraph","attrs":{"id":"tplfaqru02"}},{"type":"heading","attrs":{"id":"tplfaqru03","level":2},"content":[{"type":"text","text":"Подробнее"}]},{"type":"paragraph","attrs":{"id":"tplfaqru04"}}]}', 3, true),
    ('019ad000-0000-7000-8000-000000000008', 'faq', 'uz', 'Savol va javob', '{"version":1,"blocks":[{"type":"heading","attrs":{"id":"tplfaquz01","level":2},"content":[{"type":"text","text":"Javob"}]},{"type":"paragraph","attrs":{"id":"tplfaquz02"}},{"type":"heading","attrs":{"id":"tplfaquz03","level":2},"content":[{"type":"text","text":"Batafsil"}]},{"type":"paragraph","attrs":{"id":"tplfaquz04"}}]}', 3, true),
    ('019ad000-0000-7000-8000-000000000009', 'faq', 'en', 'Question and answer', '{"version":1,"blocks":[{"type":"heading","attrs":{"id":"tplfaqen01","level":2},"content":[{"type":"text","text":"Answer"}]},{"type":"paragraph","attrs":{"id":"tplfaqen02"}},{"type":"heading","attrs":{"id":"tplfaqen03","level":2},"content":[{"type":"text","text":"Details"}]},{"type":"paragraph","attrs":{"id":"tplfaqen04"}}]}', 3, true),
    ('019ad000-0000-7000-8000-000000000010', 'release_note', 'ru', 'Заметка о релизе', '{"version":1,"blocks":[{"type":"heading","attrs":{"id":"tplrelru01","level":2},"content":[{"type":"text","text":"Что нового"}]},{"type":"bulletList","attrs":{"id":"tplrelru02"},"content":[{"type":"listItem","content":[{"type":"paragraph","attrs":{"id":"tplrelru03"}}]}]},{"type":"heading","attrs":{"id":"tplrelru04","level":2},"content":[{"type":"text","text":"Что изменилось"}]},{"type":"bulletList","attrs":{"id":"tplrelru05"},"content":[{"type":"listItem","content":[{"type":"paragraph","attrs":{"id":"tplrelru06"}}]}]},{"type":"heading","attrs":{"id":"tplrelru07","level":2},"content":[{"type":"text","text":"Что сделать пользователям"}]},{"type":"paragraph","attrs":{"id":"tplrelru08"}}]}', 4, true),
    ('019ad000-0000-7000-8000-000000000011', 'release_note', 'uz', 'Reliz haqida eslatma', '{"version":1,"blocks":[{"type":"heading","attrs":{"id":"tplreluz01","level":2},"content":[{"type":"text","text":"Nima yangi"}]},{"type":"bulletList","attrs":{"id":"tplreluz02"},"content":[{"type":"listItem","content":[{"type":"paragraph","attrs":{"id":"tplreluz03"}}]}]},{"type":"heading","attrs":{"id":"tplreluz04","level":2},"content":[{"type":"text","text":"Nima o''zgardi"}]},{"type":"bulletList","attrs":{"id":"tplreluz05"},"content":[{"type":"listItem","content":[{"type":"paragraph","attrs":{"id":"tplreluz06"}}]}]},{"type":"heading","attrs":{"id":"tplreluz07","level":2},"content":[{"type":"text","text":"Foydalanuvchilar nima qilishi kerak"}]},{"type":"paragraph","attrs":{"id":"tplreluz08"}}]}', 4, true),
    ('019ad000-0000-7000-8000-000000000012', 'release_note', 'en', 'Release note', '{"version":1,"blocks":[{"type":"heading","attrs":{"id":"tplrelen01","level":2},"content":[{"type":"text","text":"What is new"}]},{"type":"bulletList","attrs":{"id":"tplrelen02"},"content":[{"type":"listItem","content":[{"type":"paragraph","attrs":{"id":"tplrelen03"}}]}]},{"type":"heading","attrs":{"id":"tplrelen04","level":2},"content":[{"type":"text","text":"What has changed"}]},{"type":"bulletList","attrs":{"id":"tplrelen05"},"content":[{"type":"listItem","content":[{"type":"paragraph","attrs":{"id":"tplrelen06"}}]}]},{"type":"heading","attrs":{"id":"tplrelen07","level":2},"content":[{"type":"text","text":"What users should do"}]},{"type":"paragraph","attrs":{"id":"tplrelen08"}}]}', 4, true),
    ('019ad000-0000-7000-8000-000000000013', 'regulation', 'ru', 'Регламент', '{"version":1,"blocks":[{"type":"heading","attrs":{"id":"tplregru01","level":2},"content":[{"type":"text","text":"Для кого"}]},{"type":"paragraph","attrs":{"id":"tplregru02"}},{"type":"heading","attrs":{"id":"tplregru03","level":2},"content":[{"type":"text","text":"Порядок"}]},{"type":"orderedList","attrs":{"id":"tplregru04","start":1},"content":[{"type":"listItem","content":[{"type":"paragraph","attrs":{"id":"tplregru05"}}]}]},{"type":"heading","attrs":{"id":"tplregru06","level":2},"content":[{"type":"text","text":"Кто отвечает"}]},{"type":"paragraph","attrs":{"id":"tplregru07"}}]}', 5, true),
    ('019ad000-0000-7000-8000-000000000014', 'regulation', 'uz', 'Reglament', '{"version":1,"blocks":[{"type":"heading","attrs":{"id":"tplreguz01","level":2},"content":[{"type":"text","text":"Kim uchun"}]},{"type":"paragraph","attrs":{"id":"tplreguz02"}},{"type":"heading","attrs":{"id":"tplreguz03","level":2},"content":[{"type":"text","text":"Tartib"}]},{"type":"orderedList","attrs":{"id":"tplreguz04","start":1},"content":[{"type":"listItem","content":[{"type":"paragraph","attrs":{"id":"tplreguz05"}}]}]},{"type":"heading","attrs":{"id":"tplreguz06","level":2},"content":[{"type":"text","text":"Kim javob beradi"}]},{"type":"paragraph","attrs":{"id":"tplreguz07"}}]}', 5, true),
    ('019ad000-0000-7000-8000-000000000015', 'regulation', 'en', 'Regulation', '{"version":1,"blocks":[{"type":"heading","attrs":{"id":"tplregen01","level":2},"content":[{"type":"text","text":"Who it is for"}]},{"type":"paragraph","attrs":{"id":"tplregen02"}},{"type":"heading","attrs":{"id":"tplregen03","level":2},"content":[{"type":"text","text":"Procedure"}]},{"type":"orderedList","attrs":{"id":"tplregen04","start":1},"content":[{"type":"listItem","content":[{"type":"paragraph","attrs":{"id":"tplregen05"}}]}]},{"type":"heading","attrs":{"id":"tplregen06","level":2},"content":[{"type":"text","text":"Who is responsible"}]},{"type":"paragraph","attrs":{"id":"tplregen07"}}]}', 5, true)
  ON CONFLICT DO NOTHING;
$$;
COMMENT ON FUNCTION app.hdk_default_templates() IS 'Шаблоны по умолчанию: пять видов на трёх языках (решение 0205). Повторный вызов ничего не меняет';

SELECT app.hdk_default_templates();

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
ALTER TABLE hdk_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_templates_staff_select ON hdk_templates FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND cardinality((SELECT app.kb_spaces(1))) > 0);
CREATE POLICY hdk_templates_system_select ON hdk_templates FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_templates_manager_insert ON hdk_templates FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND NOT is_default AND cardinality((SELECT app.kb_spaces(5))) > 0));
CREATE POLICY hdk_templates_manager_update ON hdk_templates FOR UPDATE TO hub_app
  USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND cardinality((SELECT app.kb_spaces(5))) > 0))
  WITH CHECK (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND cardinality((SELECT app.kb_spaces(5))) > 0));
CREATE POLICY hdk_templates_manager_delete ON hdk_templates FOR DELETE TO hub_app
  USING (app.actor_type() = 'system' OR (app.actor_type() = 'staff' AND cardinality((SELECT app.kb_spaces(5))) > 0));
COMMENT ON POLICY hdk_templates_staff_select ON hdk_templates IS 'Шаблоны читает сотрудник с уровнем 1 хотя бы в одном пространстве: они общие для всех пространств';
COMMENT ON POLICY hdk_templates_system_select ON hdk_templates IS 'Система читает все шаблоны';
COMMENT ON POLICY hdk_templates_manager_insert ON hdk_templates IS 'Шаблон создаёт управляющий (уровень 5 хотя бы в одном пространстве), не по умолчанию; система любой';
COMMENT ON POLICY hdk_templates_manager_update ON hdk_templates IS 'Название, документ и порядок шаблона меняет управляющий (уровень 5 хотя бы в одном пространстве) и система';
COMMENT ON POLICY hdk_templates_manager_delete ON hdk_templates IS 'Шаблон удаляет управляющий (уровень 5 хотя бы в одном пространстве) и система; шаблон по умолчанию защищает триггер';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_templates TO hub_app;
