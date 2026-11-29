-- Переходы и рецензии без обхода блокировки и чужих участников (находки B7-B9 независимой проверки K1 и K2, решение
-- 0216; решения 0203, 0210 п. 12). Только сужает: новые редакции функций триггеров 0149 и 0161, политики не меняются.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- B7. Смена состояния чужого черновика уважает блокировку
-- ---------------------------------------------------------------------------
-- Сверх 0149: держатель живой блокировки правит черновик, второй сотрудник не отправляет его на проверку и не
-- отклоняет. Публикация черновика публикующим идёт как раньше и снимает блокировку (t_hdk_article_versions_lock_release).
CREATE OR REPLACE FUNCTION app.hdk_article_versions_lock_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF (NEW.state = 'draft' OR TG_OP = 'UPDATE' AND OLD.state = 'draft' AND NEW.state IN ('in_review', 'rejected'))
     AND app.kb_draft_locked_by_other(NEW.article_id, NEW.locale) THEN
    RAISE EXCEPTION 'Версия: черновик правит другой сотрудник' USING ERRCODE = '55P03';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_article_versions_lock_guard() IS 'Триггер: сотрудник не создаёт, не меняет, не отправляет на проверку и не отклоняет черновик языка, который держит живой блокировкой другой сотрудник (KB-45, решение 0216)';

-- ---------------------------------------------------------------------------
-- B8. Ответ на замечание: автор версии или рецензент, пока версия на проверке или возвращена
-- ---------------------------------------------------------------------------
-- Новая редакция функции 0161 (решение 0210, п. 12): ответ пишет автор версии (app.kb_version_authors) или рецензент
-- одной из её строк hdk_reviews, пока версия на проверке, возвращена в черновик после проверки или ждёт последующей
-- проверки срочной правки. Остальное как в 0161.
CREATE OR REPLACE FUNCTION app.hdk_review_comments_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  checked boolean := app.actor_type() IN ('staff', 'system');
  ver record;
  parent record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF app.actor_type() = 'staff' THEN
      NEW.author_id := app.user_uuid();
    END IF;
    NEW.resolved_on := NULL;
    NEW.resolved_by := NULL;
    IF NOT checked THEN
      RETURN NEW;
    END IF;
    SELECT v.state, v.doc INTO ver FROM public.hdk_article_versions v WHERE v.version_id = NEW.version_id;
    IF NEW.parent_id IS NULL THEN
      IF NOT app.kb_article_at(NEW.article_id, 3) THEN
        RAISE EXCEPTION 'Замечание: пишет рецензент пространства статьи' USING ERRCODE = '42501';
      END IF;
      IF NOT (ver.state = 'in_review' OR ver.state = 'published' AND EXISTS (
                SELECT 1 FROM public.hdk_reviews r WHERE r.version_id = NEW.version_id AND r.kind = 'follow_up' AND r.state = 'requested'
                   AND r.reviewer_id IS NOT DISTINCT FROM NEW.author_id)) THEN
        RAISE EXCEPTION 'Замечание: к версии на проверке' USING ERRCODE = '42501';
      END IF;
      IF NOT jsonb_path_exists(ver.doc, '$.** ? (@.attrs.id == $id)', jsonb_build_object('id', NEW.block_id)) THEN
        RAISE EXCEPTION 'Замечание: блока нет в версии' USING ERRCODE = '22023';
      END IF;
    ELSE
      SELECT c.version_id, c.parent_id INTO parent FROM public.hdk_review_comments c WHERE c.comment_id = NEW.parent_id;
      IF parent.version_id IS DISTINCT FROM NEW.version_id OR parent.parent_id IS NOT NULL THEN
        RAISE EXCEPTION 'Замечание: ответ к замечанию той же версии' USING ERRCODE = '42501';
      END IF;
      IF app.actor_type() = 'staff' AND NOT (app.user_uuid() = ANY (app.kb_version_authors(NEW.version_id))
           OR EXISTS (SELECT 1 FROM public.hdk_reviews r WHERE r.version_id = NEW.version_id AND r.reviewer_id = app.user_uuid())) THEN
        RAISE EXCEPTION 'Замечание: отвечает автор версии или рецензент' USING ERRCODE = '42501';
      END IF;
      IF NOT (ver.state = 'in_review' OR ver.state = 'draft' AND app.kb_version_round(NEW.version_id) > 0
              OR ver.state = 'published' AND EXISTS (SELECT 1 FROM public.hdk_reviews r WHERE r.version_id = NEW.version_id AND r.kind = 'follow_up' AND r.state = 'requested')) THEN
        RAISE EXCEPTION 'Замечание: ответ, пока версия на проверке или возвращена' USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.article_id IS DISTINCT FROM OLD.article_id OR NEW.version_id IS DISTINCT FROM OLD.version_id OR NEW.locale IS DISTINCT FROM OLD.locale
     OR NEW.parent_id IS DISTINCT FROM OLD.parent_id OR NEW.author_id IS DISTINCT FROM OLD.author_id OR NEW.block_id IS DISTINCT FROM OLD.block_id
     OR NEW.body IS DISTINCT FROM OLD.body THEN
    RAISE EXCEPTION 'Замечание: текст, блок и автор не меняются' USING ERRCODE = '42501';
  END IF;
  IF NEW.resolved_on IS NOT DISTINCT FROM OLD.resolved_on AND NEW.resolved_by IS NOT DISTINCT FROM OLD.resolved_by THEN
    RETURN NEW;
  END IF;
  IF OLD.resolved_on IS NOT NULL OR OLD.parent_id IS NOT NULL OR NEW.resolved_on IS NULL THEN
    RAISE EXCEPTION 'Замечание: закрывается только открытое замечание' USING ERRCODE = '42501';
  END IF;
  IF app.actor_type() = 'staff' AND NOT (app.user_uuid() IS NOT DISTINCT FROM OLD.author_id OR app.user_uuid() = ANY (app.kb_version_authors(OLD.version_id))) THEN
    RAISE EXCEPTION 'Замечание: закрывает автор замечания или автор версии' USING ERRCODE = '42501';
  END IF;
  NEW.resolved_on := now();
  NEW.resolved_by := coalesce(app.user_uuid(), NEW.resolved_by);
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_review_comments_guard() IS 'Триггер замечаний: замечание рецензента к существующему блоку версии на проверке, ответ автора версии или рецензента к замечанию той же версии, пока версия на проверке или возвращена, закрытие автором замечания или автором версии, текст не меняется';

-- ---------------------------------------------------------------------------
-- B9. Отмена и сброс рецензии: автор версии или назначивший, вместе с выходом версии из проверки
-- ---------------------------------------------------------------------------
-- Новая редакция функции 0161. Сверх 0161: ждущую строку отменяет автор версии, назначивший её или управляющий
-- (отклонение, уровень 5), утверждённую сбрасывает автор версии, назначивший или публикующий (уровень 4); строка шага
-- отменяется, только когда версия уже не на проверке (отклонение), и сбрасывается, только когда версия уже не
-- утверждена (возврат в черновик): версия на проверке не остаётся без рецензента, утверждённая без пройденных шагов.
-- rejectTx и withdrawTx сначала переводят версию, потом отменяют и сбрасывают строки. Остальное как в 0161.
CREATE OR REPLACE FUNCTION app.hdk_reviews_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  actor_kind text := app.actor_type();
  checked boolean := app.actor_type() IN ('staff', 'system');
  ver_state text;
  ver_editor text;
  space uuid;
  max_audience text;
  policy jsonb;
  steps integer;
  move text;
BEGIN
  SELECT v.state, v.modified_by INTO ver_state, ver_editor FROM public.hdk_article_versions v WHERE v.version_id = NEW.version_id;
  SELECT a.space_id INTO space FROM public.hdk_articles a WHERE a.article_id = NEW.article_id;
  SELECT s.max_audience INTO max_audience FROM public.hdk_spaces s WHERE s.space_id = space;
  policy := app.kb_article_policy(NEW.article_id);
  steps := (policy ->> 'steps')::integer;
  IF TG_OP = 'INSERT' THEN
    IF actor_kind = 'staff' THEN
      NEW.requested_by := app.user_uuid();
    END IF;
    NEW.base_version_id := NULL;
    NEW.customer_data_checked := false;
    IF NEW.kind = 'step' AND NEW.step = 1 THEN
      NEW.text_editor_id := CASE WHEN ver_editor ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN ver_editor::uuid END;
    ELSE
      NEW.text_editor_id := NULL;
    END IF;
    IF NEW.kind = 'self' THEN
      -- Публикующий записывает собственное утверждение при публикации по правилу в один шаг с самопубликацией.
      IF checked AND (NEW.reviewer_id IS DISTINCT FROM NEW.requested_by AND actor_kind = 'staff' OR NOT app.kb_article_at(NEW.article_id, 4)) THEN
        RAISE EXCEPTION 'Рецензия: самопубликацию записывает сам публикующий' USING ERRCODE = '42501';
      END IF;
      NEW.state := 'approved';
      NEW.decided_on := now();
      RETURN NEW;
    END IF;
    IF NEW.state <> 'requested' OR NEW.decided_on IS NOT NULL THEN
      RAISE EXCEPTION 'Рецензия: новая строка только ждёт решения' USING ERRCODE = '42501';
    END IF;
    IF NOT checked THEN
      RETURN NEW;
    END IF;
    IF app.kb_user_level(space, NEW.reviewer_id) < 3 THEN
      RAISE EXCEPTION 'Рецензия: рецензент с уровнем рецензента в пространстве статьи' USING ERRCODE = '42501';
    END IF;
    IF NEW.kind = 'follow_up' THEN
      IF ver_state <> 'published' OR NEW.reviewer_id = NEW.requested_by THEN
        RAISE EXCEPTION 'Рецензия: последующая проверка опубликованной версии другим сотрудником' USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.step = 1 THEN
      IF ver_state <> 'draft' OR NEW.round <> app.kb_version_round(NEW.version_id) + 1 THEN
        RAISE EXCEPTION 'Рецензия: на проверку отправляется черновик, новым раундом' USING ERRCODE = '42501';
      END IF;
    ELSIF ver_state <> 'in_review' OR NEW.round <> app.kb_version_round(NEW.version_id)
          OR NOT EXISTS (SELECT 1 FROM public.hdk_reviews r WHERE r.version_id = NEW.version_id AND r.kind = 'step' AND r.round = NEW.round
                            AND r.step = NEW.step - 1 AND r.state = 'approved' AND r.reviewer_id IS NOT DISTINCT FROM NEW.requested_by) THEN
      RAISE EXCEPTION 'Рецензия: следующий шаг назначает утвердивший предыдущий' USING ERRCODE = '42501';
    END IF;
    IF NEW.step > steps THEN
      RAISE EXCEPTION 'Рецензия: шагов больше, чем в правиле пространства' USING ERRCODE = '42501';
    END IF;
    IF NOT (policy ->> 'self_publish')::boolean AND (
         NEW.reviewer_id = ANY (app.kb_version_authors(NEW.version_id)) OR NEW.reviewer_id = NEW.requested_by AND NEW.step = 1
         OR NEW.reviewer_id IS NOT DISTINCT FROM NEW.text_editor_id
         OR EXISTS (SELECT 1 FROM public.hdk_reviews r WHERE r.version_id = NEW.version_id AND r.kind = 'step' AND r.round = NEW.round AND r.reviewer_id = NEW.reviewer_id)) THEN
      RAISE EXCEPTION 'Рецензия: рецензент не автор версии и не проверял другой шаг раунда' USING ERRCODE = '42501';
    END IF;
    IF NEW.step = steps AND policy ? 'final_roles' AND NOT (policy -> 'final_roles') ? coalesce(app.kb_user_role(NEW.reviewer_id), '') THEN
      RAISE EXCEPTION 'Рецензия: последний шаг утверждает роль из правила пространства' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- Изменение
  IF NEW.article_id IS DISTINCT FROM OLD.article_id OR NEW.version_id IS DISTINCT FROM OLD.version_id OR NEW.locale IS DISTINCT FROM OLD.locale
     OR NEW.round IS DISTINCT FROM OLD.round OR NEW.step IS DISTINCT FROM OLD.step OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.reviewer_id IS DISTINCT FROM OLD.reviewer_id OR NEW.requested_by IS DISTINCT FROM OLD.requested_by OR NEW.text_editor_id IS DISTINCT FROM OLD.text_editor_id THEN
    RAISE EXCEPTION 'Рецензия: версия, шаг и участники не меняются' USING ERRCODE = '42501';
  END IF;
  move := OLD.state || '>' || NEW.state;
  IF move NOT IN ('requested>approved', 'requested>changes_requested', 'requested>cancelled', 'approved>reset') THEN
    RAISE EXCEPTION 'Рецензия: решённая строка не меняется' USING ERRCODE = '42501';
  END IF;
  IF move <> 'requested>approved' AND NEW.customer_data_checked IS DISTINCT FROM OLD.customer_data_checked THEN
    RAISE EXCEPTION 'Рецензия: отметку "нет данных клиентов" ставит утверждение' USING ERRCODE = '42501';
  END IF;
  NEW.decided_on := CASE WHEN move = 'approved>reset' THEN OLD.decided_on ELSE now() END;
  NEW.base_version_id := OLD.base_version_id;
  IF move IN ('requested>approved', 'requested>changes_requested') THEN
    IF checked AND (actor_kind <> 'staff' OR app.user_uuid() IS DISTINCT FROM OLD.reviewer_id OR NOT app.kb_article_at(NEW.article_id, 3)) THEN
      RAISE EXCEPTION 'Рецензия: решение пишет назначенный рецензент' USING ERRCODE = '42501';
    END IF;
    IF checked AND OLD.kind = 'step' AND ver_state <> 'in_review' THEN
      RAISE EXCEPTION 'Рецензия: решение по версии на проверке' USING ERRCODE = '42501';
    END IF;
    IF checked AND move = 'requested>approved' AND OLD.kind = 'step' AND app.kb_open_comments(NEW.version_id) > 0 THEN
      RAISE EXCEPTION 'Рецензия: утвердить можно без открытых замечаний' USING ERRCODE = '42501';
    END IF;
    IF checked AND move = 'requested>changes_requested' AND app.kb_open_comments(NEW.version_id) = 0 THEN
      RAISE EXCEPTION 'Рецензия: вернуть можно только с открытым замечанием' USING ERRCODE = '42501';
    END IF;
    IF checked AND move = 'requested>approved' AND OLD.kind = 'step' AND OLD.step = steps AND max_audience = 'public' AND NOT NEW.customer_data_checked THEN
      RAISE EXCEPTION 'Рецензия: на последнем шаге публичного пространства отметьте "нет данных клиентов"' USING ERRCODE = '42501';
    END IF;
    IF move = 'requested>approved' THEN
      NEW.base_version_id := (SELECT v.version_id FROM public.hdk_article_versions v
                               WHERE v.article_id = NEW.article_id AND v.locale = NEW.locale AND v.state = 'published' AND v.version_id <> NEW.version_id);
    END IF;
  ELSIF checked AND NOT app.kb_article_at(NEW.article_id, 2) THEN
    RAISE EXCEPTION 'Рецензия: отменить и сбросить может автор пространства' USING ERRCODE = '42501';
  ELSIF actor_kind = 'staff' AND NOT (app.user_uuid() = ANY (app.kb_version_authors(NEW.version_id)) OR app.user_uuid() IS NOT DISTINCT FROM OLD.requested_by
          OR app.kb_article_at(NEW.article_id, CASE WHEN move = 'requested>cancelled' THEN 5 ELSE 4 END)) THEN
    RAISE EXCEPTION 'Рецензия: отменить и сбросить может автор версии или назначивший' USING ERRCODE = '42501';
  ELSIF checked AND OLD.kind = 'step' AND (move = 'requested>cancelled' AND ver_state = 'in_review' OR move = 'approved>reset' AND ver_state IN ('approved', 'scheduled')) THEN
    RAISE EXCEPTION 'Рецензия: отмена и сброс только вместе с выходом версии из проверки' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_reviews_guard() IS 'Триггер рецензий: назначение по правилу пространства и уровням, решение только назначенным рецензентом по замечаниям, отмена и сброс автором версии или назначившим вместе с выходом версии из проверки, решённая строка не меняется';
