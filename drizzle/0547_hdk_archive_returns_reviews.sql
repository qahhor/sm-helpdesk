-- HDK2, часть А (разбор hdk2-improve.md, Б13; решение 0567): архив статьи возвращает версии на проверке в черновик и
-- отменяет ждущие запросы, чтобы утверждение и "Опубликовать" не вернули статью из архива без явного решения. Прежде
-- переход "на проверке -> черновик" сотруднику давало только решение рецензента "вернуть" при открытом замечании.
-- Новая редакция функции миграции 0161: исключение только для статьи в архиве, остальные условия прежние. Права на
-- строку держат политики изменения (миграция 0160), архив делает публикующий (уровень 4) в той же транзакции.
CREATE OR REPLACE FUNCTION app.hdk_article_versions_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  need integer;
  move text := OLD.state || '>' || NEW.state;
  cur_round integer;
BEGIN
  IF NEW.article_id IS DISTINCT FROM OLD.article_id OR NEW.locale IS DISTINCT FROM OLD.locale OR NEW.number IS DISTINCT FROM OLD.number THEN
    RAISE EXCEPTION 'Версия: статья, язык и номер не меняются' USING ERRCODE = '42501';
  END IF;
  IF NOT (OLD.state = 'draft' AND NEW.state = 'draft') AND (NEW.title IS DISTINCT FROM OLD.title OR NEW.doc IS DISTINCT FROM OLD.doc
     OR NEW.is_machine IS DISTINCT FROM OLD.is_machine OR NEW.source_version_id IS DISTINCT FROM OLD.source_version_id) THEN
    RAISE EXCEPTION 'Версия: текст не меняется, кроме черновика' USING ERRCODE = '42501';
  END IF;
  IF NEW.is_urgent IS DISTINCT FROM OLD.is_urgent AND OLD.state <> 'draft' THEN
    RAISE EXCEPTION 'Версия: срочной становится только черновик' USING ERRCODE = '42501';
  END IF;
  IF NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at AND NOT (OLD.state = 'scheduled' OR NEW.state = 'scheduled') THEN
    RAISE EXCEPTION 'Версия: время публикации меняется только у запланированной' USING ERRCODE = '42501';
  END IF;
  IF NEW.state = OLD.state THEN
    RETURN NEW;
  END IF;
  need := app.kb_transition_level(OLD.state, NEW.state);
  IF need IS NULL THEN
    RAISE EXCEPTION 'Версия: недопустимый переход состояния % -> %', OLD.state, NEW.state USING ERRCODE = '42501';
  END IF;
  IF app.actor_type() = 'staff' THEN
    -- Уровни 2-4 держат политики (миграция 0160); здесь управляющий и система.
    IF need > 5 OR (need = 5 AND NOT app.kb_article_at(NEW.article_id, 5)) THEN
      RAISE EXCEPTION 'Версия: переход % -> % не по уровню в пространстве', OLD.state, NEW.state USING ERRCODE = '42501';
    END IF;
    cur_round := app.kb_version_round(NEW.version_id);
    IF move = 'draft>published' AND NOT app.kb_direct_publish(NEW.article_id, NEW.locale, NEW.is_urgent) THEN
      RAISE EXCEPTION 'Версия: черновик публикуется только после проверки' USING ERRCODE = '42501';
    ELSIF move = 'draft>in_review' AND NOT EXISTS (
            SELECT 1 FROM public.hdk_reviews r WHERE r.version_id = NEW.version_id AND r.kind = 'step' AND r.round = cur_round AND r.step = 1 AND r.state = 'requested') THEN
      RAISE EXCEPTION 'Версия: на проверку только с назначенным рецензентом' USING ERRCODE = '42501';
    ELSIF move = 'in_review>draft' AND NOT EXISTS (SELECT 1 FROM public.hdk_articles a WHERE a.article_id = NEW.article_id AND a.status = 'archived')
          AND (app.kb_open_comments(NEW.version_id) = 0 OR NOT EXISTS (
            SELECT 1 FROM public.hdk_reviews r WHERE r.version_id = NEW.version_id AND r.kind = 'step' AND r.round = cur_round
               AND r.state = 'changes_requested' AND r.reviewer_id IS NOT DISTINCT FROM app.user_uuid())) THEN
      RAISE EXCEPTION 'Версия: вернуть автору может рецензент своим решением при открытом замечании' USING ERRCODE = '42501';
    ELSIF move = 'in_review>approved' AND (NOT app.kb_version_cleared(NEW.version_id) OR app.kb_open_comments(NEW.version_id) > 0) THEN
      RAISE EXCEPTION 'Версия: утверждена, когда пройдены все шаги правила и открытых замечаний нет' USING ERRCODE = '42501';
    ELSIF move = 'approved>draft' AND NOT (app.user_uuid() = ANY (app.kb_version_authors(NEW.version_id)) OR app.kb_article_at(NEW.article_id, 4)) THEN
      RAISE EXCEPTION 'Версия: утверждённую в черновик возвращает автор' USING ERRCODE = '42501';
    ELSIF move IN ('approved>published', 'approved>scheduled') AND (NOT app.kb_version_cleared(NEW.version_id)
            OR NOT (app.kb_article_policy(NEW.article_id) ->> 'self_publish')::boolean AND app.user_uuid() = ANY (app.kb_version_authors(NEW.version_id))) THEN
      RAISE EXCEPTION 'Версия: автор не публикует свою статью без второго человека' USING ERRCODE = '42501';
    END IF;
  ELSIF app.actor_type() NOT IN ('system', 'none') THEN
    RAISE EXCEPTION 'Версия: переход состояния не для этого актора' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
