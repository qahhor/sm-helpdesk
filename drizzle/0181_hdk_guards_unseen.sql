-- Волна W15, проход исправлений (docs/decisions/0228; находка M1 независимой проверки базы и прав). После 0172 функции
-- app.kb_article_active, app.kb_article_was_published, app.hdk_section_depth и app.hdk_section_is_below отвечают
-- актору, которому статья или раздел не видны, "ложь" или ноль. Три сторожа читали это как "нет" и пропускали
-- действие: удаление публичной копии, смену языка оригинала, вложение раздела глубже трёх уровней. Обхода не было:
-- политики записи пускают только того, кому объект виден. Но защита держалась на одном слое вместо двух.
--
-- Теперь сторож отличает "не видно" от "нет": актору, которому объект не виден, отказ 42501. Сторожа только строже,
-- политики RLS не меняются. Подключение без актора (миграции, подготовка данных) работает как раньше.

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION app.hdk_published_delete_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF OLD.audience = 'public' AND app.actor_type() <> 'none' AND (NOT app.kb_article_seen(OLD.article_id) OR app.kb_article_active(OLD.article_id)) THEN
    RAISE EXCEPTION 'Публичная копия: удаляется только вместе с архивом статьи' USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END
$$;
COMMENT ON FUNCTION app.hdk_published_delete_guard() IS 'Триггер: публичную копию действующей статьи не удаляет ни один актор, копию невидимой ему статьи тоже; владелец базы без актора удаляет (решения 0218 и 0228)';

CREATE OR REPLACE FUNCTION app.hdk_articles_locale_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.original_locale IS DISTINCT FROM OLD.original_locale AND app.actor_type() <> 'none'
     AND (NOT app.kb_article_seen(OLD.article_id) OR app.kb_article_was_published(OLD.article_id)) THEN
    RAISE EXCEPTION 'Статья: язык оригинала после первой публикации не меняется' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_articles_locale_guard() IS 'Триггер: язык оригинала опубликованной статьи постоянен; актор, которому статья не видна, его не меняет (решения 0216 и 0228)';

CREATE OR REPLACE FUNCTION app.hdk_sections_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.space_id IS DISTINCT FROM OLD.space_id OR NEW.number IS DISTINCT FROM OLD.number) THEN
    RAISE EXCEPTION 'Раздел: пространство и номер не меняются' USING ERRCODE = '42501';
  END IF;
  IF NEW.parent_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.parent_id IS DISTINCT FROM OLD.parent_id) THEN
    -- Глубину и вложенность функции считают только для видимого раздела: невидящему они отвечают нулём и "нет".
    IF app.actor_type() <> 'none' AND (NOT app.kb_section_seen(NEW.parent_id) OR (TG_OP = 'UPDATE' AND NOT app.kb_section_seen(NEW.section_id))) THEN
      RAISE EXCEPTION 'Раздел: родительского раздела нет или он вам не виден' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'UPDATE' AND app.hdk_section_is_below(NEW.parent_id, NEW.section_id) THEN
      RAISE EXCEPTION 'Раздел: нельзя вложить раздел в него самого' USING ERRCODE = '23514';
    END IF;
    IF app.hdk_section_depth(NEW.parent_id) + (CASE WHEN TG_OP = 'UPDATE' THEN app.hdk_section_height(NEW.section_id) ELSE 1 END) > 3 THEN
      RAISE EXCEPTION 'Раздел: больше трёх уровней вложенности' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_sections_guard() IS 'Триггер: пространство и номер раздела постоянны, не больше трёх уровней (KB-33), нет цикла; родитель виден актору (решение 0228). Родитель из того же пространства держит ключ hdk_sections_f2';
