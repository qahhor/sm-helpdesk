-- Волна W15, строка A1.5 (долг K0 B6; docs/decisions/0224). Смена max_audience пространства каскадом внешнего ключа
-- hdk_articles_f5 меняет у каждой статьи пространства колонку-повтор space_max_audience. Общий триггер служебных колонок
-- app.stamp_row() считал это правкой статьи: у всех статей пространства разом менялись modified_on и modified_by,
-- а с ними дата "обновлено" и порядок выдачи AI-сотруднику (представление hda_agent_solutions, article_modified_on).
--
-- У статей свой триггер служебных колонок: если в строке изменилась только space_max_audience, отметки правки остаются
-- прежними. Любая другая правка (в том числе вместе с этой колонкой: перенос статьи в другое пространство) метит
-- строку, как раньше. Копия для читателей hdk_published и индекс этой колонки не повторяют, каскад до них не доходит.
-- Права на таблицу и политики не меняются.

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION app.hdk_articles_stamp() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  probe public.hdk_articles%ROWTYPE;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := app.user_id();
    NEW.created_on := now();
  ELSE
    NEW.created_by := OLD.created_by;
    NEW.created_on := OLD.created_on;
    IF NEW.space_max_audience IS DISTINCT FROM OLD.space_max_audience THEN
      probe := NEW;
      probe.space_max_audience := OLD.space_max_audience;
      -- Вычисляемая колонка section_key в триггере BEFORE ещё пуста: в сравнение не входит (от section_id она и зависит).
      IF to_jsonb(probe) - 'section_key' = to_jsonb(OLD) - 'section_key' THEN
        -- Изменился только повтор аудитории пространства: это каскад, а не правка статьи.
        NEW.modified_by := OLD.modified_by;
        NEW.modified_on := OLD.modified_on;
        RETURN NEW;
      END IF;
    END IF;
  END IF;
  NEW.modified_by := app.user_id();
  NEW.modified_on := now();
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_articles_stamp() IS 'Триггер служебных колонок статьи: как app.stamp_row(), но каскад space_max_audience от пространства (hdk_articles_f5) не меняет modified_on и modified_by';

DROP TRIGGER t_hdk_articles_stamp ON hdk_articles;
CREATE TRIGGER t_hdk_articles_stamp
  BEFORE INSERT OR UPDATE ON hdk_articles
  FOR EACH ROW EXECUTE FUNCTION app.hdk_articles_stamp();
