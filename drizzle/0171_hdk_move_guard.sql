-- Волна W15, строка A1.2 (долг K0 B3; решение 14 плана K2, решение 0212, пункт 14; docs/decisions/0224). Перенос статьи с
-- копией для читателей требует уровня публикующего (4) в исходном и в целевом пространстве. Послабление для автора
-- оставлено одно: переключатель "только через сотрудника" (FR-SOL-17), когда сужение аудитории само ведёт статью из
-- пространства по умолчанию в пространство её новой аудитории (app.hdk_articles_space, 0145).
--
-- До этой миграции послабление действовало при любом сужении аудитории: автор с уровнем 2 в исходном пространстве
-- вместе с сужением называл любое пространство, где у него уровень 2, и опубликованная статья уходила туда. Теперь
-- сужение с выбранным пространством, которое не совпадает с целью переключателя, это перенос: уровень 4 в обоих.
-- Правило только строже прежнего; политики RLS не меняются.

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION app.hdk_articles_move_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  need integer;
  toggle boolean;
BEGIN
  IF app.actor_type() = 'staff' AND NEW.space_id IS DISTINCT FROM OLD.space_id THEN
    -- Переключатель: аудитория стала уже, статья лежала в пространстве по умолчанию clients или internal и идёт ровно
    -- туда, куда её ведёт триггер t_hdk_articles_assign_space. Первая линия так скрывает неверное решение сразу.
    toggle := app.audience_rank(NEW.audience) < app.audience_rank(OLD.audience)
      AND app.kb_space_code(OLD.space_id) IN ('internal', 'clients')
      AND NEW.space_id IS NOT DISTINCT FROM app.kb_space_by_code(CASE NEW.audience WHEN 'internal' THEN 'internal' WHEN 'public' THEN 'help' ELSE 'clients' END);
    need := CASE WHEN app.kb_article_has_copy(OLD.article_id) AND NOT toggle THEN 4 ELSE 2 END;
    IF app.kb_level(OLD.space_id) < need OR app.kb_level(NEW.space_id) < need THEN
      RAISE EXCEPTION 'Статья: перенос опубликованной статьи требует уровня публикующего в обоих пространствах' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_articles_move_guard() IS 'Триггер: статью с опубликованной копией переносит между пространствами публикующий, уровень 4 в исходном и целевом; без копии автор, уровень 2 в обоих. Автору с копией остаётся только переключатель "только через сотрудника": сужение аудитории, которое ведёт статью из пространства по умолчанию в пространство её новой аудитории (решение 14 плана K2, решения 0212 и 0224)';
