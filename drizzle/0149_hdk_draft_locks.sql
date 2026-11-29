-- Блокировка черновика статьи (веха K1, задача 3; ТЗ KB-45, 18.8 строка 4368; решение 0203). В ТЗ kb_draft_locks,
-- здесь с префиксом модуля (решение 0188, пункт 8). Одновременно статью на одном языке правит один автор: второй видит,
-- кто работает, и просит передать черновик. Блокировка держится базой: триггер на версиях отклоняет запись черновика
-- сотрудником, если на этот язык есть живая блокировка другого сотрудника. Система и AI-сотрудник блокировкой не
-- пользуются: их запись в чужой черновик даёт держателю конфликт версии строки (автосохранение этапа 1).
--
-- Кто что может:
-- - сотрудник с уровнем 1 в пространстве статьи читает её блокировки (страница показывает имя держателя);
-- - автор (уровень 2) берёт свободную или истёкшую блокировку, продлевает и снимает свою, передаёт свою просившему;
-- - автор ставит просьбу передать у живой чужой блокировки: меняются только поля просьбы, и только на себя;
-- - система читает все блокировки и удаляет истёкшие;
-- - клиент, посетитель и AI-сотрудник политик не имеют.
-- Принудительного снятия управляющим нет (вопрос 4 плана K1 ждёт владельца): точка расширения в триггере ниже.
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- hdk_draft_locks: кто правит черновик статьи на языке
-- ---------------------------------------------------------------------------
CREATE TABLE hdk_draft_locks (
  article_id   uuid        NOT NULL,
  locale       text        NOT NULL,
  user_id      uuid        NOT NULL,
  locked_on    timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  requested_by uuid,
  requested_on timestamptz,
  created_by   text,
  created_on   timestamptz NOT NULL DEFAULT now(),
  modified_by  text,
  modified_on  timestamptz NOT NULL DEFAULT now(),
  -- Индекс первичного ключа покрывает внешний ключ статьи.
  CONSTRAINT hdk_draft_locks_pk PRIMARY KEY (article_id, locale),
  CONSTRAINT hdk_draft_locks_f1 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id) ON DELETE CASCADE,
  CONSTRAINT hdk_draft_locks_f2 FOREIGN KEY (user_id) REFERENCES auth."user" ("id") ON DELETE CASCADE,
  CONSTRAINT hdk_draft_locks_f3 FOREIGN KEY (requested_by) REFERENCES auth."user" ("id") ON DELETE SET NULL,
  CONSTRAINT hdk_draft_locks_c1 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_draft_locks_c2 CHECK ((requested_by IS NULL) = (requested_on IS NULL)),
  CONSTRAINT hdk_draft_locks_c3 CHECK (requested_by IS NULL OR requested_by <> user_id)
);

CREATE INDEX hdk_draft_locks_i1 ON hdk_draft_locks (user_id);
CREATE INDEX hdk_draft_locks_i2 ON hdk_draft_locks (requested_by);

COMMENT ON TABLE hdk_draft_locks IS 'Блокировка черновика статьи на языке (KB-45): один автор на язык, второй просит передать. Клиенту, посетителю и AI-сотруднику закрыто';
COMMENT ON COLUMN hdk_draft_locks.article_id IS 'Статья';
COMMENT ON COLUMN hdk_draft_locks.locale IS 'Язык черновика: ru, uz, en';
COMMENT ON COLUMN hdk_draft_locks.user_id IS 'Сотрудник, который правит черновик (держатель)';
COMMENT ON COLUMN hdk_draft_locks.locked_on IS 'С какого времени держатель правит: "Правит {имя} с {время}"';
COMMENT ON COLUMN hdk_draft_locks.expires_at IS 'Когда блокировка истекает без сигнала редактора: 2 минуты после последнего сохранения или сигнала';
COMMENT ON COLUMN hdk_draft_locks.requested_by IS 'Сотрудник, который просит передать черновик. Пусто: просьбы нет';
COMMENT ON COLUMN hdk_draft_locks.requested_on IS 'Когда поставлена просьба передать черновик';
COMMENT ON COLUMN hdk_draft_locks.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_draft_locks.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_draft_locks.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_draft_locks.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_draft_locks_f2 ON hdk_draft_locks IS 'Держатель: учётная запись сотрудника';
COMMENT ON CONSTRAINT hdk_draft_locks_f3 ON hdk_draft_locks IS 'Просивший передать: учётная запись сотрудника';
COMMENT ON CONSTRAINT hdk_draft_locks_c2 ON hdk_draft_locks IS 'Просьба передать: оба поля или ни одного';
COMMENT ON CONSTRAINT hdk_draft_locks_c3 ON hdk_draft_locks IS 'Держатель не просит передать черновик сам себе';
COMMENT ON INDEX hdk_draft_locks_i1 IS 'Внешний ключ держателя';
COMMENT ON INDEX hdk_draft_locks_i2 IS 'Внешний ключ просившего передать';

CREATE TRIGGER t_hdk_draft_locks_stamp
  BEFORE INSERT OR UPDATE ON hdk_draft_locks
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- Что сотрудник может поменять в строке блокировки. Политика UPDATE пускает автора к любой строке статьи (иначе он не
-- поставит просьбу у чужой), триггер сужает: у живой чужой блокировки только просьба на себя; истёкшую чужую можно
-- взять только себе; держатель продлевает, снимает просьбу и передаёт блокировку только просившему. Срок не дальше
-- 5 минут вперёд: сигнал редактора не превращает блокировку в постоянную.
CREATE FUNCTION app.hdk_draft_locks_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  me text := app.user_id();
BEGIN
  IF app.actor_type() <> 'staff' THEN
    RETURN NEW;
  END IF;
  IF NEW.expires_at > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'Блокировка черновика: срок дальше 5 минут' USING ERRCODE = '22023';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.user_id::text IS DISTINCT FROM me OR NEW.requested_by IS NOT NULL THEN
      RAISE EXCEPTION 'Блокировка черновика: сотрудник берёт блокировку только себе' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.article_id IS DISTINCT FROM OLD.article_id OR NEW.locale IS DISTINCT FROM OLD.locale THEN
    RAISE EXCEPTION 'Блокировка черновика: статья и язык не меняются' USING ERRCODE = '42501';
  END IF;
  IF OLD.user_id::text = me THEN
    -- Держатель: продление, снятие просьбы, передача только просившему (KB-45). Здесь же встанет принудительное снятие
    -- управляющим, если владелец его разрешит (вопрос 4 плана K1).
    IF NEW.user_id IS DISTINCT FROM OLD.user_id AND (OLD.requested_by IS NULL OR NEW.user_id IS DISTINCT FROM OLD.requested_by) THEN
      RAISE EXCEPTION 'Блокировка черновика: передать можно только просившему' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.expires_at >= now() THEN
    -- Живая чужая блокировка: только просьба передать, на себя.
    IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.expires_at IS DISTINCT FROM OLD.expires_at OR NEW.locked_on IS DISTINCT FROM OLD.locked_on
       OR NEW.requested_by::text IS DISTINCT FROM me OR NEW.requested_on IS NULL THEN
      RAISE EXCEPTION 'Блокировка черновика: черновик правит другой сотрудник' USING ERRCODE = '55P03';
    END IF;
    RETURN NEW;
  END IF;
  -- Истёкшая чужая блокировка: взять можно только себе.
  IF NEW.user_id::text IS DISTINCT FROM me THEN
    RAISE EXCEPTION 'Блокировка черновика: сотрудник берёт блокировку только себе' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_draft_locks_guard() IS 'Триггер: сотрудник берёт блокировку себе, у живой чужой ставит только просьбу на себя, держатель продлевает и передаёт только просившему; срок не дальше 5 минут';

CREATE TRIGGER t_hdk_draft_locks_guard
  BEFORE INSERT OR UPDATE ON hdk_draft_locks
  FOR EACH ROW EXECUTE FUNCTION app.hdk_draft_locks_guard();

ALTER TABLE hdk_draft_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_draft_locks FORCE ROW LEVEL SECURITY;

CREATE POLICY hdk_draft_locks_staff_select ON hdk_draft_locks FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 1));
CREATE POLICY hdk_draft_locks_system_select ON hdk_draft_locks FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_draft_locks_author_insert ON hdk_draft_locks FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND user_id::text = app.user_id() AND app.kb_article_at(article_id, 2));
CREATE POLICY hdk_draft_locks_author_update ON hdk_draft_locks FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 2))
  WITH CHECK (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 2));
CREATE POLICY hdk_draft_locks_holder_delete ON hdk_draft_locks FOR DELETE TO hub_app
  USING (app.actor_type() = 'staff' AND user_id::text = app.user_id());
CREATE POLICY hdk_draft_locks_system_delete ON hdk_draft_locks FOR DELETE TO hub_app
  USING (app.actor_type() = 'system' AND expires_at < now());
-- Владелец читает все строки в функции SECURITY DEFINER app.kb_draft_locked_by_other (FORCE RLS действует и на него).
CREATE POLICY hdk_draft_locks_owner_select ON hdk_draft_locks FOR SELECT TO hub_owner USING (true);
COMMENT ON POLICY hdk_draft_locks_owner_select ON hdk_draft_locks IS 'Владелец читает блокировки в функции SECURITY DEFINER app.kb_draft_locked_by_other';
COMMENT ON POLICY hdk_draft_locks_staff_select ON hdk_draft_locks IS 'Блокировки читает сотрудник, которому видна статья (уровень 1 в её пространстве)';
COMMENT ON POLICY hdk_draft_locks_system_select ON hdk_draft_locks IS 'Система читает все блокировки (уборка истёкших)';
COMMENT ON POLICY hdk_draft_locks_author_insert ON hdk_draft_locks IS 'Блокировку себе берёт автор (уровень 2) пространства статьи';
COMMENT ON POLICY hdk_draft_locks_author_update ON hdk_draft_locks IS 'Автор пространства статьи меняет блокировку; что именно можно, сужает триггер t_hdk_draft_locks_guard';
COMMENT ON POLICY hdk_draft_locks_holder_delete ON hdk_draft_locks IS 'Держатель снимает свою блокировку';
COMMENT ON POLICY hdk_draft_locks_system_delete ON hdk_draft_locks IS 'Система удаляет только истёкшие блокировки';

GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_draft_locks TO hub_app;

-- ---------------------------------------------------------------------------
-- Запись черновика при живой чужой блокировке
-- ---------------------------------------------------------------------------
-- Строки блокировок читаются все, а не видимые актору: иначе блокировка статьи, которую сотрудник видит уровнем 2, но
-- чья строка ему не видна, не остановила бы запись. Не сотруднику ложь (долг B9 проверки K0).
CREATE FUNCTION app.kb_draft_locked_by_other(article uuid, loc text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.actor_type() = 'staff'
     AND EXISTS (SELECT 1 FROM public.hdk_draft_locks l
                  WHERE l.article_id = article AND l.locale = loc AND l.expires_at >= now() AND l.user_id::text IS DISTINCT FROM app.user_id())
$$;
COMMENT ON FUNCTION app.kb_draft_locked_by_other(uuid, text) IS 'Истина, если черновик статьи на языке держит живой блокировкой другой сотрудник. Для системы, клиента, посетителя и AI-сотрудника ложь';

CREATE FUNCTION app.hdk_article_versions_lock_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.state = 'draft' AND app.kb_draft_locked_by_other(NEW.article_id, NEW.locale) THEN
    RAISE EXCEPTION 'Версия: черновик правит другой сотрудник' USING ERRCODE = '55P03';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_article_versions_lock_guard() IS 'Триггер: сотрудник не создаёт и не меняет черновик языка, который держит живой блокировкой другой сотрудник (KB-45)';

CREATE TRIGGER t_hdk_article_versions_lock_guard
  BEFORE INSERT OR UPDATE ON hdk_article_versions
  FOR EACH ROW EXECUTE FUNCTION app.hdk_article_versions_lock_guard();

-- Черновик опубликован (или ушёл из черновиков иначе): блокировка языка снимается в той же транзакции. Без этого
-- держатель, чей черновик опубликовал публикующий, ещё 2 минуты запирал бы язык: "Править" и откат другого сотрудника
-- получали бы "занято" без черновика. Строку держателя удаляет функция с правами владельца (политика owner_delete):
-- у публикующего права на чужую строку нет.
CREATE FUNCTION app.hdk_article_versions_lock_release() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
BEGIN
  IF OLD.state = 'draft' AND NEW.state <> 'draft' THEN
    DELETE FROM public.hdk_draft_locks WHERE article_id = NEW.article_id AND locale = NEW.locale;
  END IF;
  RETURN NULL;
END
$$;
COMMENT ON FUNCTION app.hdk_article_versions_lock_release() IS 'Триггер: черновик стал опубликованной версией, блокировка его языка снимается той же транзакцией';

CREATE POLICY hdk_draft_locks_owner_delete ON hdk_draft_locks FOR DELETE TO hub_owner USING (true);
COMMENT ON POLICY hdk_draft_locks_owner_delete ON hdk_draft_locks IS 'Владелец снимает блокировку в функции SECURITY DEFINER app.hdk_article_versions_lock_release';

CREATE TRIGGER t_hdk_article_versions_lock_release
  AFTER UPDATE OF state ON hdk_article_versions
  FOR EACH ROW EXECUTE FUNCTION app.hdk_article_versions_lock_release();
