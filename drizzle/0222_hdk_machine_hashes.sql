-- Машинные хеши блоков версии перевода (веха K5, поток А, задача 1; KB-05, KB-22, UX-W-06; решение 2 плана K5).
-- Машинный перевод (задача kb.translate, актор system) пишет в версию хеш каждого блока верхнего уровня своего текста:
-- экран "перевод рядом" отличает блок, который ещё машинный, от блока, который правил человек. Колонку пишет только
-- система; сотрудник и AI-сотрудник её не ставят и не меняют (отдельный триггер, функцию app.hdk_article_versions_guard()
-- миграция не трогает). Политики не меняются.
SET LOCAL lock_timeout = '5s';

-- Без значения по умолчанию: колонка добавляется без перезаписи таблицы, прежние версии получают NULL ("хешей нет").
ALTER TABLE hdk_article_versions ADD COLUMN machine_hashes jsonb;
ALTER TABLE hdk_article_versions ADD CONSTRAINT hdk_article_versions_c11 CHECK (machine_hashes IS NULL OR jsonb_typeof(machine_hashes) = 'object');

COMMENT ON COLUMN hdk_article_versions.machine_hashes IS 'Машинный перевод: идентификатор блока верхнего уровня и хеш его текста от модели (KB-05, UX-W-06). Пишет только система; пусто у версий без машинного текста';
COMMENT ON CONSTRAINT hdk_article_versions_c11 ON hdk_article_versions IS 'Машинные хеши: объект "блок - хеш" или пусто';

-- Хеши ставит и меняет только система (задача kb.translate), только у черновика. Владелец базы без актора ('none', как в
-- миграциях) не ограничен.
CREATE FUNCTION app.hdk_article_versions_machine_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.machine_hashes IS NOT NULL AND app.actor_type() NOT IN ('system', 'none') THEN
      RAISE EXCEPTION 'Версия: машинные хеши пишет только система' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.machine_hashes IS DISTINCT FROM OLD.machine_hashes THEN
    IF app.actor_type() NOT IN ('system', 'none') THEN
      RAISE EXCEPTION 'Версия: машинные хеши пишет только система' USING ERRCODE = '42501';
    END IF;
    IF OLD.state <> 'draft' THEN
      RAISE EXCEPTION 'Версия: машинные хеши опубликованной и прежней версии не меняются' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_article_versions_machine_guard() IS 'Триггер: машинные хеши блоков ставит и меняет только система, только у черновика (решение 2 плана K5)';

CREATE TRIGGER t_hdk_article_versions_machine_guard
  BEFORE INSERT OR UPDATE ON hdk_article_versions
  FOR EACH ROW EXECUTE FUNCTION app.hdk_article_versions_machine_guard();
