-- Комментарии клиентов к статьям (веха K3, задача В2; ТЗ KB-04, KB-60, 18.8 kb_comments "К: опубликованные и свои. П:
-- нет. Модерация: уровень 3"; K-T9, K-I12; решение 10 плана K3, решение 0232). Таблица с префиксом модуля hdk (решение
-- 0188, пункт 8): в ТЗ kb_comments.
--
-- Комментарий это простой текст без разметки. Кто что может:
-- - клиент вставляет свой комментарий в состоянии pending к копии, которую видит, и читает из таблицы только свои;
-- - чужие опубликованные клиент читает через представление hdk_comments_shown: в нём нет организации и идентификатора
--   автора (KB-60), и нет комментариев статьи, копия которой клиенту больше не видна;
-- - сотрудник читает опубликованные с уровня 1 в пространстве статьи, все и меняет состояние с уровня 3;
-- - система читает и снимает имя автора обезличенной учётной записи; состояние не меняет;
-- - посетитель и AI-сотрудник: ни одной строки; в модель комментарии не уходят (ТЗ 18.12).
-- Текст, статья, язык, автор и организация строки не меняются, удаления нет. Состояния: pending, published, rejected.

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_comments (
  org_id         uuid        NOT NULL,
  comment_id     uuid        NOT NULL DEFAULT uuidv7(),
  article_id     uuid        NOT NULL,
  author_id      uuid        NOT NULL,
  moderated_by   uuid,
  article_number bigint      NOT NULL,
  locale         text        NOT NULL,
  author_name    text,
  body           text        NOT NULL,
  reject_reason  text,
  moderated_on   timestamptz,
  status         text        NOT NULL DEFAULT 'pending',
  created_on     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_comments_pk PRIMARY KEY (comment_id),
  CONSTRAINT hdk_comments_f1 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id) ON DELETE CASCADE,
  CONSTRAINT hdk_comments_f2 FOREIGN KEY (org_id) REFERENCES hdu_organizations (org_id),
  CONSTRAINT hdk_comments_f3 FOREIGN KEY (author_id) REFERENCES auth."user" ("id"),
  CONSTRAINT hdk_comments_f4 FOREIGN KEY (moderated_by) REFERENCES auth."user" ("id"),
  -- Текст без разметки до 2000 знаков, не из одних пробелов.
  CONSTRAINT hdk_comments_c1 CHECK (char_length(body) BETWEEN 1 AND 2000 AND btrim(body) <> ''),
  CONSTRAINT hdk_comments_c2 CHECK (status IN ('pending', 'published', 'rejected')),
  -- Причина только у отклонённого, до 500 знаков.
  CONSTRAINT hdk_comments_c3 CHECK (reject_reason IS NULL OR (status = 'rejected' AND char_length(reject_reason) BETWEEN 1 AND 500 AND btrim(reject_reason) <> '')),
  -- Время решения есть у решённого и только у него.
  CONSTRAINT hdk_comments_c4 CHECK ((status = 'pending') = (moderated_on IS NULL)),
  CONSTRAINT hdk_comments_c5 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_comments_c6 CHECK (author_name IS NULL OR char_length(author_name) BETWEEN 1 AND 200)
);

-- Комментарии статьи на языке в хронологии; индекс покрывает и внешний ключ статьи.
CREATE INDEX hdk_comments_i1 ON hdk_comments (article_id, locale, created_on);
-- Очередь модерации.
CREATE INDEX hdk_comments_i2 ON hdk_comments (created_on) WHERE status = 'pending';
-- Свои комментарии клиента и внешний ключ автора.
CREATE INDEX hdk_comments_i3 ON hdk_comments (author_id);
CREATE INDEX hdk_comments_i4 ON hdk_comments (org_id);
CREATE INDEX hdk_comments_i5 ON hdk_comments (moderated_by) WHERE moderated_by IS NOT NULL;

COMMENT ON TABLE hdk_comments IS 'Комментарии клиентов к статьям (KB-04, KB-60). Клиент пишет к видимой копии и читает свои; опубликованные чужие читает через hdk_comments_shown; модерирует сотрудник с уровнем 3 в пространстве статьи; посетителю и AI-сотруднику закрыто';
COMMENT ON COLUMN hdk_comments.org_id IS 'Организация автора на момент комментария. Клиентам не показывается';
COMMENT ON COLUMN hdk_comments.comment_id IS 'Идентификатор комментария';
COMMENT ON COLUMN hdk_comments.article_id IS 'Статья. Не меняется; удаление статьи удаляет её комментарии';
COMMENT ON COLUMN hdk_comments.author_id IS 'Автор: вошедший клиент. Другим клиентам не показывается';
COMMENT ON COLUMN hdk_comments.moderated_by IS 'Кто принял последнее решение модерации. Заполняет база';
COMMENT ON COLUMN hdk_comments.article_number IS 'Номер статьи из адреса';
COMMENT ON COLUMN hdk_comments.locale IS 'Язык копии, под которой оставлен комментарий';
COMMENT ON COLUMN hdk_comments.author_name IS 'Имя автора снимком, без организации. Пусто у обезличенной учётной записи';
COMMENT ON COLUMN hdk_comments.body IS 'Текст без разметки, до 2000 знаков. Не меняется. В модель не уходит';
COMMENT ON COLUMN hdk_comments.reject_reason IS 'Причина отклонения, до 500 знаков: её видит автор';
COMMENT ON COLUMN hdk_comments.moderated_on IS 'Когда принято последнее решение модерации. Заполняет база';
COMMENT ON COLUMN hdk_comments.status IS 'Состояние: pending ждёт модерации, published виден клиентам, rejected отклонён (перечень COMMENT_STATES)';
COMMENT ON COLUMN hdk_comments.created_on IS 'Когда комментарий написан. Заполняет база';
COMMENT ON CONSTRAINT hdk_comments_c1 ON hdk_comments IS 'Текст 1-2000 знаков, не из одних пробелов';
COMMENT ON CONSTRAINT hdk_comments_c2 ON hdk_comments IS 'Состояние из перечня';
COMMENT ON CONSTRAINT hdk_comments_c3 ON hdk_comments IS 'Причина 1-500 знаков только у отклонённого';
COMMENT ON CONSTRAINT hdk_comments_c4 ON hdk_comments IS 'Время решения есть у решённого комментария и только у него';
COMMENT ON CONSTRAINT hdk_comments_c5 ON hdk_comments IS 'Язык портала';
COMMENT ON CONSTRAINT hdk_comments_c6 ON hdk_comments IS 'Имя автора 1-200 знаков или пусто';
COMMENT ON INDEX hdk_comments_i1 IS 'Комментарии статьи на языке в хронологии и внешний ключ статьи';
COMMENT ON INDEX hdk_comments_i2 IS 'Очередь модерации: ждущие комментарии по времени';
COMMENT ON INDEX hdk_comments_i3 IS 'Комментарии автора и внешний ключ автора';
COMMENT ON INDEX hdk_comments_i4 IS 'Внешний ключ организации';
COMMENT ON INDEX hdk_comments_i5 IS 'Внешний ключ модератора';

-- Новая строка всегда ждёт модерации: время ставит база, полей решения нет.
CREATE FUNCTION app.hdk_comments_insert_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF app.actor_type() <> 'none' THEN
    NEW.created_on := now();
    NEW.moderated_by := NULL;
    NEW.moderated_on := NULL;
    NEW.reject_reason := NULL;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_comments_insert_guard() IS 'Триггер: время комментария ставит база, полей решения модерации у новой строки нет';

CREATE TRIGGER t_hdk_comments_insert_guard
  BEFORE INSERT ON hdk_comments
  FOR EACH ROW EXECUTE FUNCTION app.hdk_comments_insert_guard();

-- Неизменность текста и переходы состояния. Для любого актора, включая владельца базы.
CREATE FUNCTION app.hdk_comments_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.comment_id IS DISTINCT FROM OLD.comment_id OR NEW.org_id IS DISTINCT FROM OLD.org_id OR NEW.article_id IS DISTINCT FROM OLD.article_id
     OR NEW.author_id IS DISTINCT FROM OLD.author_id OR NEW.article_number IS DISTINCT FROM OLD.article_number
     OR NEW.locale IS DISTINCT FROM OLD.locale OR NEW.body IS DISTINCT FROM OLD.body OR NEW.created_on IS DISTINCT FROM OLD.created_on THEN
    RAISE EXCEPTION 'Комментарий: текст, статья, язык, автор и время не меняется' USING ERRCODE = '42501';
  END IF;
  IF NEW.author_name IS DISTINCT FROM OLD.author_name AND (NEW.author_name IS NOT NULL OR app.actor_type() NOT IN ('system', 'none')) THEN
    RAISE EXCEPTION 'Комментарий: имя автора только снимает система при обезличивании' USING ERRCODE = '42501';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'pending' THEN
      RAISE EXCEPTION 'Комментарий: на модерацию не возвращается' USING ERRCODE = '42501';
    END IF;
    IF app.actor_type() NOT IN ('staff', 'none') THEN
      RAISE EXCEPTION 'Комментарий: решение модерации принимает сотрудник' USING ERRCODE = '42501';
    END IF;
    NEW.moderated_by := CASE WHEN app.user_id() ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN app.user_id()::uuid END;
    NEW.moderated_on := now();
  ELSE
    NEW.moderated_by := OLD.moderated_by;
    NEW.moderated_on := OLD.moderated_on;
    NEW.reject_reason := OLD.reject_reason;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_comments_guard() IS 'Триггер: текст, статья, язык, автор и время комментария не меняются; имя автора только снимает система; состояние меняет сотрудник и не возвращает на модерацию; кто и когда решил, ставит база';

CREATE TRIGGER t_hdk_comments_guard
  BEFORE UPDATE ON hdk_comments
  FOR EACH ROW EXECUTE FUNCTION app.hdk_comments_guard();

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
-- Вставка клиента: подзапрос к hdk_published идёт под тем же актором, политики копии оставляют клиенту только public
-- и clients. Автор и организация строки равны актору, состояние pending. Уровень сотрудника в пространстве статьи
-- считает app.kb_article_at; она истинна и для системы, поэтому вид актора назван отдельно.
ALTER TABLE hdk_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_comments FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_comments_client_insert ON hdk_comments FOR INSERT TO hub_app
  WITH CHECK (
    app.actor_type() = 'client' AND author_id::text = app.user_id() AND org_id = app.org_id() AND status = 'pending'
    AND EXISTS (
      SELECT 1 FROM hdk_published p
       WHERE p.article_id = hdk_comments.article_id AND p.article_number = hdk_comments.article_number AND p.locale = hdk_comments.locale
         AND p.type IN ('solution', 'instruction', 'faq', 'release_note')));
CREATE POLICY hdk_comments_client_select ON hdk_comments FOR SELECT TO hub_app
  USING (app.actor_type() = 'client' AND author_id::text = app.user_id());
CREATE POLICY hdk_comments_staff_select ON hdk_comments FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND ((status = 'published' AND app.kb_article_at(article_id, 1)) OR app.kb_article_at(article_id, 3)));
CREATE POLICY hdk_comments_moderator_update ON hdk_comments FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 3))
  WITH CHECK (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 3));
CREATE POLICY hdk_comments_system_select ON hdk_comments FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_comments_system_update ON hdk_comments FOR UPDATE TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
CREATE POLICY hdk_comments_owner_select ON hdk_comments FOR SELECT TO hub_owner USING (true);
COMMENT ON POLICY hdk_comments_client_insert ON hdk_comments IS 'Клиент пишет комментарий от своего имени и своей организации в состоянии pending к копии вида для чтения, которую видит';
COMMENT ON POLICY hdk_comments_client_select ON hdk_comments IS 'Клиент читает из таблицы только свои комментарии; чужие опубликованные только через hdk_comments_shown (K-I12)';
COMMENT ON POLICY hdk_comments_staff_select ON hdk_comments IS 'Сотрудник читает опубликованные комментарии с уровня 1 в пространстве статьи, все с уровня 3';
COMMENT ON POLICY hdk_comments_moderator_update ON hdk_comments IS 'Состояние комментария меняет сотрудник с уровнем 3 в пространстве статьи; что именно можно менять, держит триггер';
COMMENT ON POLICY hdk_comments_system_select ON hdk_comments IS 'Система читает комментарии: уведомление модераторам, обезличивание';
COMMENT ON POLICY hdk_comments_system_update ON hdk_comments IS 'Система снимает имя автора обезличенной учётной записи; состояние ей менять не даёт триггер';
COMMENT ON POLICY hdk_comments_owner_select ON hdk_comments IS 'Владелец базы читает строки для представления hdk_comments_shown; отбор по актору стоит в самом представлении';
GRANT SELECT, INSERT ON hdk_comments TO hub_app;
GRANT UPDATE (status, reject_reason, author_name) ON hdk_comments TO hub_app;

-- ---------------------------------------------------------------------------
-- hdk_comments_shown: что клиент видит о чужих комментариях (решение 10 плана K3)
-- ---------------------------------------------------------------------------
-- Только опубликованные комментарии статей, копия которых на языке комментария видна клиенту (аудитория public или
-- clients, вид для чтения). Нет организации и идентификатора автора: только имя снимком и признак "мой". Посетителю,
-- сотруднику, системе, AI-сотруднику и запросу без актора под ролями приложения представление пусто; владелец базы и
-- суперпользователь без актора (миграции, тесты) видят опубликованные.
CREATE VIEW hdk_comments_shown WITH (security_barrier = true) AS
SELECT c.comment_id, c.article_number, c.locale, c.body, c.author_name, c.created_on,
       coalesce(c.author_id::text = app.user_id(), false) AS is_mine
  FROM hdk_comments c
 WHERE c.status = 'published'
   AND (app.kb_trusted_session()
        OR (app.actor_type() = 'client'
            AND EXISTS (SELECT 1 FROM hdk_published p
                         WHERE p.article_id = c.article_id AND p.locale = c.locale AND p.audience IN ('public', 'clients')
                           AND p.type IN ('solution', 'instruction', 'faq', 'release_note'))));

COMMENT ON VIEW hdk_comments_shown IS 'Опубликованные комментарии к статьям для клиентов (KB-60): текст, имя автора без организации, время и признак "мой". Только у статей, копия которых видна клиенту';
GRANT SELECT ON hdk_comments_shown TO hub_app;

-- Кому сообщить о комментарии на модерации: действующие сотрудники с уровнем 3 и выше в пространстве статьи.
CREATE FUNCTION app.kb_comment_moderators(article uuid) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE WHEN app.actor_type() <> 'system' THEN '{}'::uuid[] ELSE coalesce((
    SELECT array_agg(st.user_id ORDER BY st.user_id)
      FROM public.hdk_articles a, public.hdu_staff st
     WHERE a.article_id = article AND st.state = 'active' AND app.kb_user_level(a.space_id, st.user_id) >= 3), '{}') END
$$;
COMMENT ON FUNCTION app.kb_comment_moderators(uuid) IS 'Действующие сотрудники с уровнем 3 и выше в пространстве статьи: адресаты уведомления о комментарии на модерации. Отвечает только системе';
