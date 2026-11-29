-- Рецензии и замечания к абзацу (веха K2, задача 2; ТЗ 18.7 строки 4321-4334, 18.8 строки 4376-4377; KB-20, KB-43,
-- UX-W-14; решения 4-8 плана K2, docs/decisions/0210). В ТЗ таблицы kb_reviews и kb_review_comments, здесь с префиксом
-- модуля hdk (решение 0188, пункт 8).
--
-- Автор отправляет версию выбранному рецензенту (строка hdk_reviews шага 1 нового раунда, версия на проверке).
-- Рецензент (уровень 3 в пространстве статьи) оставляет замечания к абзацам (attrs.id блока), возвращает версию автору
-- при открытом замечании или утверждает шаг без открытых; следующий шаг назначает утвердивший предыдущий. Версия
-- утверждена, когда утверждены все шаги правила пространства в последнем раунде. Возврат закрывает раунд, повторная
-- отправка начинает новый с шага 1; замечания прежних раундов остаются.
--
-- Правило согласования пространства (KB-43) получает два необязательных ключа: final_roles (роли, которые утверждают
-- последний шаг) и notify_email (письма о согласовании сверх колокольчика, по умолчанию нет). Вопросы 3 и 8 плана K2
-- владельцу не отвечены, поэтому оба правила настраиваются у пространства; по умолчанию Справка в два шага, последний
-- утверждает Customer Care (решение 80 ТЗ), писем нет. Правило Справки меняется, только если его не правил управляющий.
--
-- Новые функции с правами владельца возвращают пусто, 0 или ложь при акторе не staff и не system (долг B9). Клиенту,
-- посетителю и агенту ни одной политики. Миграции K1 (0148-0159) эта не касается и на их объекты не ссылается.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Правило согласования пространства
-- ---------------------------------------------------------------------------
ALTER TABLE hdk_spaces DROP CONSTRAINT hdk_spaces_c3;
ALTER TABLE hdk_spaces ADD CONSTRAINT hdk_spaces_c3 CHECK (jsonb_typeof(approval_policy) = 'object'
  AND jsonb_typeof(approval_policy -> 'steps') = 'number' AND (approval_policy ->> 'steps')::numeric IN (1, 2, 3)
  AND jsonb_typeof(approval_policy -> 'self_publish') = 'boolean'
  AND (NOT approval_policy ? 'final_roles'
       OR (jsonb_typeof(approval_policy -> 'final_roles') = 'array' AND jsonb_array_length(approval_policy -> 'final_roles') BETWEEN 1 AND 5
           AND (approval_policy -> 'final_roles') <@ '["agent_l1", "agent_l2", "care", "product", "admin"]'::jsonb))
  AND (NOT approval_policy ? 'notify_email' OR jsonb_typeof(approval_policy -> 'notify_email') = 'boolean')
  AND approval_policy - 'steps' - 'self_publish' - 'final_roles' - 'notify_email' = '{}'::jsonb);
COMMENT ON CONSTRAINT hdk_spaces_c3 ON hdk_spaces IS 'Правило согласования: steps 1..3, self_publish; необязательно final_roles (роли сотрудников, утверждающие последний шаг) и notify_email; других ключей нет';
COMMENT ON COLUMN hdk_spaces.approval_policy IS 'Правило согласования (KB-43): { steps: 1..3, self_publish, final_roles?, notify_email? }. Действует с K2: шаги рецензии, кто утверждает последний шаг, можно ли автору публиковать без второго человека, письма о согласовании сверх колокольчика';

-- Справка по умолчанию в два шага: техническую точность проверяет рецензент, утверждает Customer Care (решение 80 ТЗ).
-- Строка меняется, только если в ней значение K0 (управляющий правило не правил). Под FORCE ROW LEVEL SECURITY у
-- владельца нет политики изменения, а снимать принуждение миграциям нельзя (tests/unit/migrations-force-rls.test.ts):
-- значение пишет перезапись таблицы, как распределение статей в миграции 0145. Триггеры при ней не вызываются,
-- ограничение c3 проверяется заново.
ALTER TABLE hdk_spaces ALTER COLUMN approval_policy TYPE jsonb USING (
  CASE WHEN code = 'help' AND approval_policy = '{"steps": 1, "self_publish": false}'::jsonb
       THEN '{"steps": 2, "self_publish": false, "final_roles": ["care"]}'::jsonb
       ELSE approval_policy END);

CREATE OR REPLACE FUNCTION app.hdk_default_spaces() RETURNS void LANGUAGE sql AS
$$
  INSERT INTO public.hdk_spaces (space_id, code, max_audience, approval_policy, position, is_default) VALUES
    ('019ac000-0000-7000-8000-000000000001', 'help', 'public', '{"steps": 2, "self_publish": false, "final_roles": ["care"]}', 1, true),
    ('019ac000-0000-7000-8000-000000000002', 'clients', 'clients', '{"steps": 1, "self_publish": true}', 2, true),
    ('019ac000-0000-7000-8000-000000000003', 'internal', 'internal', '{"steps": 1, "self_publish": true}', 3, true)
  ON CONFLICT DO NOTHING;
  INSERT INTO public.hdk_space_translations (space_id, locale, name) VALUES
    ('019ac000-0000-7000-8000-000000000001', 'ru', 'Справка'),
    ('019ac000-0000-7000-8000-000000000001', 'uz', 'Ma''lumotnoma'),
    ('019ac000-0000-7000-8000-000000000001', 'en', 'Help'),
    ('019ac000-0000-7000-8000-000000000002', 'ru', 'Для клиентов'),
    ('019ac000-0000-7000-8000-000000000002', 'uz', 'Mijozlar uchun'),
    ('019ac000-0000-7000-8000-000000000002', 'en', 'For clients'),
    ('019ac000-0000-7000-8000-000000000003', 'ru', 'Внутреннее'),
    ('019ac000-0000-7000-8000-000000000003', 'uz', 'Ichki'),
    ('019ac000-0000-7000-8000-000000000003', 'en', 'Internal')
  ON CONFLICT DO NOTHING;
  INSERT INTO public.hdk_space_members (space_id, role, level)
  SELECT s.space_id, r.role, r.level
    FROM public.hdk_spaces s
   CROSS JOIN (VALUES ('agent_l1', 2), ('agent_l2', 4), ('care', 4), ('product', 1), ('admin', 5)) r(role, level)
   WHERE s.is_default
  ON CONFLICT DO NOTHING;
$$;
COMMENT ON FUNCTION app.hdk_default_spaces() IS 'Три пространства по умолчанию, их названия и уровни ролей как на этапе 1 (решение 0188, пункт 4); Справка с правилом в два шага (K2, миграция 0161). Повторный вызов ничего не меняет';

-- ---------------------------------------------------------------------------
-- hdk_reviews: запросы на проверку и решения рецензентов
-- ---------------------------------------------------------------------------
CREATE TABLE hdk_reviews (
  review_id             uuid        NOT NULL DEFAULT uuidv7(),
  article_id            uuid        NOT NULL,
  version_id            uuid        NOT NULL,
  reviewer_id           uuid        NOT NULL,
  requested_by          uuid,
  text_editor_id        uuid,
  base_version_id       uuid,
  locale                text        NOT NULL,
  round                 integer     NOT NULL,
  step                  smallint    NOT NULL,
  kind                  text        NOT NULL DEFAULT 'step',
  customer_data_checked boolean     NOT NULL DEFAULT false,
  decided_on            timestamptz,
  state                 text        NOT NULL DEFAULT 'requested',
  created_by            text,
  created_on            timestamptz NOT NULL DEFAULT now(),
  modified_by           text,
  modified_on           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_reviews_pk PRIMARY KEY (review_id),
  CONSTRAINT hdk_reviews_f1 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id),
  -- Версия той же статьи и того же языка.
  CONSTRAINT hdk_reviews_f2 FOREIGN KEY (version_id, article_id, locale) REFERENCES hdk_article_versions (version_id, article_id, locale),
  CONSTRAINT hdk_reviews_f3 FOREIGN KEY (reviewer_id) REFERENCES auth."user" ("id"),
  CONSTRAINT hdk_reviews_f4 FOREIGN KEY (requested_by) REFERENCES auth."user" ("id"),
  CONSTRAINT hdk_reviews_f5 FOREIGN KEY (base_version_id) REFERENCES hdk_article_versions (version_id),
  CONSTRAINT hdk_reviews_u1 UNIQUE (version_id, round, step, kind),
  CONSTRAINT hdk_reviews_c1 CHECK (kind IN ('step', 'self', 'follow_up')),
  CONSTRAINT hdk_reviews_c2 CHECK (state IN ('requested', 'approved', 'changes_requested', 'reset', 'cancelled')),
  CONSTRAINT hdk_reviews_c3 CHECK (step BETWEEN 1 AND 3 AND round >= 1),
  CONSTRAINT hdk_reviews_c4 CHECK ((state = 'requested') = (decided_on IS NULL)),
  CONSTRAINT hdk_reviews_c5 CHECK (kind = 'step' OR step = 1)
);

-- Индекс u1 покрывает внешний ключ версии.
CREATE INDEX hdk_reviews_i1 ON hdk_reviews (article_id);
CREATE INDEX hdk_reviews_i2 ON hdk_reviews (reviewer_id, state);
CREATE INDEX hdk_reviews_i3 ON hdk_reviews (requested_by);
CREATE INDEX hdk_reviews_i4 ON hdk_reviews (base_version_id);

COMMENT ON TABLE hdk_reviews IS 'Запросы на проверку версии и решения рецензентов по шагам правила пространства (KB-20, KB-43; ТЗ kb_reviews). Видят сотрудники по уровню в пространстве статьи и система; клиенту закрыто';
COMMENT ON COLUMN hdk_reviews.review_id IS 'Идентификатор строки';
COMMENT ON COLUMN hdk_reviews.article_id IS 'Статья версии';
COMMENT ON COLUMN hdk_reviews.version_id IS 'Проверяемая версия';
COMMENT ON COLUMN hdk_reviews.reviewer_id IS 'Назначенный рецензент: решение по строке пишет только он (у строки self: публикующий)';
COMMENT ON COLUMN hdk_reviews.requested_by IS 'Кто назначил: автор на шаге 1, утвердивший предыдущий шаг на следующих, публикующий у последующей проверки. Ставит база по актору';
COMMENT ON COLUMN hdk_reviews.text_editor_id IS 'Кто последним правил текст до отправки на шаге 1 (modified_by версии): тоже автор для правила четырёх глаз. Ставит база';
COMMENT ON COLUMN hdk_reviews.base_version_id IS 'Действующая опубликованная версия языка на момент утверждения: по ней задача отложенной публикации узнаёт, что основа сменилась. Ставит база';
COMMENT ON COLUMN hdk_reviews.locale IS 'Язык версии: повтор для внешнего ключа на версию того же языка';
COMMENT ON COLUMN hdk_reviews.round IS 'Раунд проверки версии, с 1: возврат автору закрывает раунд, повторная отправка начинает следующий';
COMMENT ON COLUMN hdk_reviews.step IS 'Шаг правила пространства (1..3). У self и follow_up всегда 1';
COMMENT ON COLUMN hdk_reviews.kind IS 'step (шаг правила), self (публикующий утвердил и опубликовал сам по правилу в один шаг), follow_up (последующая проверка срочной правки, KB-44)';
COMMENT ON COLUMN hdk_reviews.customer_data_checked IS 'Рецензент отметил "нет данных клиентов": обязательно на последнем шаге пространства, открытого до public (ТЗ 18.8, строка 4426)';
COMMENT ON COLUMN hdk_reviews.decided_on IS 'Когда строка решена (утверждена, возвращена, отменена). Пусто, пока проверку ждут. Ставит база';
COMMENT ON COLUMN hdk_reviews.state IS 'requested (ждёт), approved (утверждено), changes_requested (возвращено автору), reset (утверждение сброшено: автор вернул утверждённую в черновик), cancelled (отменено: версия отклонена или отправлена заново)';
COMMENT ON COLUMN hdk_reviews.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_reviews.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_reviews.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_reviews.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_reviews_c1 ON hdk_reviews IS 'Три вида строки: шаг правила, самопубликация, последующая проверка';
COMMENT ON CONSTRAINT hdk_reviews_c2 ON hdk_reviews IS 'Пять состояний строки рецензии';
COMMENT ON CONSTRAINT hdk_reviews_c3 ON hdk_reviews IS 'Шаг 1..3 (не больше шагов правила), раунд с 1';
COMMENT ON CONSTRAINT hdk_reviews_c4 ON hdk_reviews IS 'Время решения есть ровно у решённых строк';
COMMENT ON CONSTRAINT hdk_reviews_c5 ON hdk_reviews IS 'У самопубликации и последующей проверки один шаг';
COMMENT ON INDEX hdk_reviews_i1 IS 'Рецензии статьи и внешний ключ статьи';
COMMENT ON INDEX hdk_reviews_i2 IS '"Ждут моей проверки" (KB-20) и внешний ключ рецензента';
COMMENT ON INDEX hdk_reviews_i3 IS 'Внешний ключ назначившего';
COMMENT ON INDEX hdk_reviews_i4 IS 'Внешний ключ основы утверждения';

CREATE TRIGGER t_hdk_reviews_stamp
  BEFORE INSERT OR UPDATE ON hdk_reviews
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- ---------------------------------------------------------------------------
-- hdk_review_comments: замечания рецензента к абзацу и ответы
-- ---------------------------------------------------------------------------
CREATE TABLE hdk_review_comments (
  comment_id  uuid        NOT NULL DEFAULT uuidv7(),
  article_id  uuid        NOT NULL,
  version_id  uuid        NOT NULL,
  parent_id   uuid,
  author_id   uuid,
  resolved_by uuid,
  locale      text        NOT NULL,
  block_id    text,
  body        text        NOT NULL,
  resolved_on timestamptz,
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_review_comments_pk PRIMARY KEY (comment_id),
  CONSTRAINT hdk_review_comments_f1 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id),
  CONSTRAINT hdk_review_comments_f2 FOREIGN KEY (version_id, article_id, locale) REFERENCES hdk_article_versions (version_id, article_id, locale),
  CONSTRAINT hdk_review_comments_f3 FOREIGN KEY (parent_id) REFERENCES hdk_review_comments (comment_id),
  CONSTRAINT hdk_review_comments_f4 FOREIGN KEY (author_id) REFERENCES auth."user" ("id"),
  CONSTRAINT hdk_review_comments_f5 FOREIGN KEY (resolved_by) REFERENCES auth."user" ("id"),
  CONSTRAINT hdk_review_comments_c1 CHECK (char_length(body) BETWEEN 1 AND 2000 AND body = btrim(body)),
  -- Замечание привязано к блоку; ответ к замечанию, блок у него не свой.
  CONSTRAINT hdk_review_comments_c2 CHECK ((parent_id IS NULL) = (block_id IS NOT NULL)),
  CONSTRAINT hdk_review_comments_c3 CHECK (block_id IS NULL OR block_id ~ '^[A-Za-z0-9_-]{8,40}$'),
  CONSTRAINT hdk_review_comments_c4 CHECK ((resolved_on IS NULL) = (resolved_by IS NULL) AND (parent_id IS NULL OR resolved_on IS NULL))
);

CREATE INDEX hdk_review_comments_i1 ON hdk_review_comments (version_id, article_id, locale);
CREATE INDEX hdk_review_comments_i2 ON hdk_review_comments (article_id);
CREATE INDEX hdk_review_comments_i3 ON hdk_review_comments (parent_id);
CREATE INDEX hdk_review_comments_i4 ON hdk_review_comments (author_id);
CREATE INDEX hdk_review_comments_i5 ON hdk_review_comments (resolved_by);

COMMENT ON TABLE hdk_review_comments IS 'Замечания рецензента к абзацу версии и ответы на них (UX-W-14; ТЗ kb_review_comments). Видят сотрудники по уровню в пространстве статьи и система; клиенту закрыто, в копию для читателей, поиск и AI не попадают';
COMMENT ON COLUMN hdk_review_comments.comment_id IS 'Идентификатор строки';
COMMENT ON COLUMN hdk_review_comments.article_id IS 'Статья версии';
COMMENT ON COLUMN hdk_review_comments.version_id IS 'Версия, к которой замечание';
COMMENT ON COLUMN hdk_review_comments.parent_id IS 'У ответа: замечание, на которое он отвечает. У замечания пусто';
COMMENT ON COLUMN hdk_review_comments.author_id IS 'Кто написал. Ставит база по актору';
COMMENT ON COLUMN hdk_review_comments.resolved_by IS 'Кто закрыл замечание: его автор или автор версии. Ставит база';
COMMENT ON COLUMN hdk_review_comments.locale IS 'Язык версии: повтор для внешнего ключа на версию того же языка';
COMMENT ON COLUMN hdk_review_comments.block_id IS 'Блок документа (attrs.id), к которому замечание; блок был в версии на момент замечания. Если его удалят при доработке, замечание показывается "абзац удалён" и остаётся открытым';
COMMENT ON COLUMN hdk_review_comments.body IS 'Текст замечания или ответа, до 2000 знаков. Не меняется';
COMMENT ON COLUMN hdk_review_comments.resolved_on IS 'Когда замечание закрыто. Пусто: открыто. У ответа всегда пусто';
COMMENT ON COLUMN hdk_review_comments.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_review_comments.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_review_comments.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_review_comments.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_review_comments_c1 ON hdk_review_comments IS 'Текст 1-2000 знаков без пробелов по краям';
COMMENT ON CONSTRAINT hdk_review_comments_c2 ON hdk_review_comments IS 'Замечание к блоку или ответ к замечанию';
COMMENT ON CONSTRAINT hdk_review_comments_c3 ON hdk_review_comments IS 'Идентификатор блока в формате attrs.id документа';
COMMENT ON CONSTRAINT hdk_review_comments_c4 ON hdk_review_comments IS 'Закрыто вместе с тем, кто закрыл; закрывается только замечание, не ответ';
COMMENT ON INDEX hdk_review_comments_i1 IS 'Замечания версии и внешний ключ версии';
COMMENT ON INDEX hdk_review_comments_i2 IS 'Внешний ключ статьи';
COMMENT ON INDEX hdk_review_comments_i3 IS 'Ответы замечания и внешний ключ замечания';
COMMENT ON INDEX hdk_review_comments_i4 IS 'Внешний ключ автора';
COMMENT ON INDEX hdk_review_comments_i5 IS 'Внешний ключ закрывшего';

CREATE TRIGGER t_hdk_review_comments_stamp
  BEFORE INSERT OR UPDATE ON hdk_review_comments
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- ---------------------------------------------------------------------------
-- Функции для триггеров и кода
-- ---------------------------------------------------------------------------
-- Читают строки всех статей (а не видимые актору) с правами владельца: политики *_owner_select ниже. Решают права
-- другого сотрудника (рецензента), поэтому не опираются на переменные актора, кроме проверки вида актора (долг B9).

CREATE FUNCTION app.kb_article_policy(article uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT s.approval_policy FROM public.hdk_articles a JOIN public.hdk_spaces s ON s.space_id = a.space_id
   WHERE a.article_id = article AND app.actor_type() IN ('staff', 'system')
$$;
COMMENT ON FUNCTION app.kb_article_policy(uuid) IS 'Правило согласования пространства статьи. Не сотруднику и не системе пусто';

CREATE FUNCTION app.kb_user_level(space uuid, staff_user uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE WHEN app.actor_type() NOT IN ('staff', 'system') OR space IS NULL OR staff_user IS NULL THEN 0 ELSE coalesce((
    SELECT CASE WHEN st.state <> 'active' OR st.role = 'agent_bot' THEN 0
                WHEN st.role = 'admin' THEN 5
                ELSE coalesce((SELECT m.level FROM public.hdk_space_members m WHERE m.space_id = space AND m.user_id = staff_user),
                              (SELECT m.level FROM public.hdk_space_members m WHERE m.space_id = space AND m.role = st.role), 0) END
      FROM public.hdu_staff st WHERE st.user_id = staff_user), 0) END
$$;
COMMENT ON FUNCTION app.kb_user_level(uuid, uuid) IS 'Уровень другого сотрудника в пространстве (как app.kb_level для актора): выбор рецензента. Неактивный сотрудник и не сотрудник: 0; не сотруднику и не системе 0';

CREATE FUNCTION app.kb_user_role(staff_user uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$ SELECT st.role FROM public.hdu_staff st WHERE st.user_id = staff_user AND st.state = 'active' AND app.actor_type() IN ('staff', 'system') $$;
COMMENT ON FUNCTION app.kb_user_role(uuid) IS 'Роль активного сотрудника: проверка final_roles правила. Не сотруднику и не системе пусто';

CREATE FUNCTION app.kb_version_authors(version uuid) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE WHEN app.actor_type() NOT IN ('staff', 'system') THEN '{}'::uuid[] ELSE coalesce((
    SELECT array_agg(DISTINCT x.u) FROM (
      SELECT CASE WHEN v.created_by ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN v.created_by::uuid END AS u
        FROM public.hdk_article_versions v WHERE v.version_id = version
      UNION ALL SELECT r.text_editor_id FROM public.hdk_reviews r WHERE r.version_id = version AND r.kind = 'step' AND r.step = 1
      UNION ALL SELECT r.requested_by FROM public.hdk_reviews r WHERE r.version_id = version AND r.kind = 'step' AND r.step = 1
    ) x WHERE x.u IS NOT NULL), '{}') END
$$;
COMMENT ON FUNCTION app.kb_version_authors(uuid) IS 'Авторы версии для правила четырёх глаз (решение 4 плана K2): создавший, последний правивший текст до отправки и отправивший на проверку в любом раунде. Не сотруднику и не системе пусто';

CREATE FUNCTION app.kb_open_comments(version uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE WHEN app.actor_type() NOT IN ('staff', 'system') THEN 0 ELSE (
    SELECT count(*)::integer FROM public.hdk_review_comments c WHERE c.version_id = version AND c.parent_id IS NULL AND c.resolved_on IS NULL) END
$$;
COMMENT ON FUNCTION app.kb_open_comments(uuid) IS 'Сколько открытых замечаний у версии (всех раундов). Не сотруднику и не системе 0';

CREATE FUNCTION app.kb_version_round(version uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE WHEN app.actor_type() NOT IN ('staff', 'system') THEN 0 ELSE (
    SELECT coalesce(max(r.round), 0) FROM public.hdk_reviews r WHERE r.version_id = version AND r.kind = 'step') END
$$;
COMMENT ON FUNCTION app.kb_version_round(uuid) IS 'Последний раунд проверки версии; 0: не отправлялась. Не сотруднику и не системе 0';

-- Утверждена по правилу: в последнем раунде утверждены все шаги правила пространства (рецензенты не авторы при
-- self_publish false держит триггер рецензий), либо публикующий утвердил сам по правилу в один шаг с самопубликацией.
CREATE FUNCTION app.kb_version_cleared(version uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.actor_type() IN ('staff', 'system') AND EXISTS (
    SELECT 1 FROM public.hdk_article_versions v
      JOIN public.hdk_articles a ON a.article_id = v.article_id
      JOIN public.hdk_spaces s ON s.space_id = a.space_id
     WHERE v.version_id = version
       AND ((s.approval_policy ->> 'steps')::integer = 1 AND (s.approval_policy ->> 'self_publish')::boolean
            AND EXISTS (SELECT 1 FROM public.hdk_reviews r WHERE r.version_id = version AND r.kind = 'self' AND r.state = 'approved')
            OR (SELECT count(DISTINCT r.step) FROM public.hdk_reviews r
                 WHERE r.version_id = version AND r.kind = 'step' AND r.state = 'approved' AND r.step <= (s.approval_policy ->> 'steps')::integer
                   AND r.round = (SELECT max(x.round) FROM public.hdk_reviews x WHERE x.version_id = version AND x.kind = 'step'))
               = (s.approval_policy ->> 'steps')::integer))
$$;
COMMENT ON FUNCTION app.kb_version_cleared(uuid) IS 'Прошла ли версия все шаги правила своего пространства в последнем раунде (или самопубликацию по правилу в один шаг). Не сотруднику и не системе ложь';

CREATE POLICY hdk_reviews_owner_select ON hdk_reviews FOR SELECT TO hub_owner USING (true);
CREATE POLICY hdk_review_comments_owner_select ON hdk_review_comments FOR SELECT TO hub_owner USING (true);
COMMENT ON POLICY hdk_reviews_owner_select ON hdk_reviews IS 'Владелец читает рецензии в функциях app.kb_version_authors, app.kb_version_cleared, app.kb_version_round';
COMMENT ON POLICY hdk_review_comments_owner_select ON hdk_review_comments IS 'Владелец читает замечания в функции app.kb_open_comments';

-- ---------------------------------------------------------------------------
-- Триггер рецензий
-- ---------------------------------------------------------------------------
-- Вставка: назначивший ставится по актору; рецензент с уровнем 3 в пространстве статьи; шаг 1 нового раунда только у
-- черновика, следующий шаг того же раунда только у версии на проверке и только от утвердившего предыдущий; шагов не
-- больше правила; при self_publish false рецензент не автор версии и не утверждал другой шаг раунда; последний шаг
-- утверждает роль из final_roles, если она задана. Изменение: решение пишет только назначенный рецензент с уровнем 3,
-- утвердить можно без открытых замечаний (на последнем шаге публичного пространства с отметкой "нет данных
-- клиентов"), вернуть только с открытым; ждущую строку отменяет автор, утверждённую сбрасывает автор; решённая строка
-- больше не меняется. Суперпользователь без актора (подготовка данных в тестах) проверяется только по форме строки.
CREATE FUNCTION app.hdk_reviews_guard() RETURNS trigger LANGUAGE plpgsql AS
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
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_reviews_guard() IS 'Триггер рецензий: назначение по правилу пространства и уровням, решение только назначенным рецензентом по замечаниям, решённая строка не меняется';

CREATE TRIGGER t_hdk_reviews_guard
  BEFORE INSERT OR UPDATE ON hdk_reviews
  FOR EACH ROW EXECUTE FUNCTION app.hdk_reviews_guard();

-- ---------------------------------------------------------------------------
-- Триггер замечаний
-- ---------------------------------------------------------------------------
-- Вставка: автор строки по актору; замечание пишет рецензент (уровень 3) к блоку, который есть в документе версии,
-- пока версия на проверке (или его последующая проверка опубликованной); ответ пишет автор (уровень 2) или рецензент
-- к замечанию той же версии. Изменение: только закрытие открытого замечания его автором или автором версии; текст,
-- блок и привязка не меняются. Удаления нет (нет права).
CREATE FUNCTION app.hdk_review_comments_guard() RETURNS trigger LANGUAGE plpgsql AS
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
COMMENT ON FUNCTION app.hdk_review_comments_guard() IS 'Триггер замечаний: замечание рецензента к существующему блоку версии на проверке, ответ к замечанию той же версии, закрытие автором замечания или автором версии, текст не меняется';

CREATE TRIGGER t_hdk_review_comments_guard
  BEFORE INSERT OR UPDATE ON hdk_review_comments
  FOR EACH ROW EXECUTE FUNCTION app.hdk_review_comments_guard();

-- ---------------------------------------------------------------------------
-- Переходы версии с условиями рецензии (новая редакция функции миграции 0160)
-- ---------------------------------------------------------------------------
-- Сверх 0160 у сотрудника: на проверку только с назначенным рецензентом шага 1 нового раунда; вернуть только своим
-- решением "вернуть" в последнем раунде и при открытом замечании; утвердить, когда пройдены все шаги правила и
-- открытых замечаний нет; вернуть утверждённую в черновик может автор версии или публикующий; утверждённую публикует
-- или планирует публикующий, который при self_publish false не автор версии (четыре глаза, ТЗ 18.10 assertFourEyes).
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
    ELSIF move = 'in_review>draft' AND (app.kb_open_comments(NEW.version_id) = 0 OR NOT EXISTS (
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
COMMENT ON FUNCTION app.hdk_article_versions_guard() IS 'Триггер: принадлежность версии постоянна, текст меняется только у черновика, переходы по таблице ТЗ 18.7 с уровнем сотрудника и условиями рецензии (назначенный рецензент, замечания, шаги правила, четыре глаза)';

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
ALTER TABLE hdk_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_reviews_staff_select ON hdk_reviews FOR SELECT TO hub_app USING (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 1));
CREATE POLICY hdk_reviews_system_select ON hdk_reviews FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_reviews_writer_insert ON hdk_reviews FOR INSERT TO hub_app WITH CHECK (app.kb_article_at(article_id, 2));
CREATE POLICY hdk_reviews_writer_update ON hdk_reviews FOR UPDATE TO hub_app USING (app.kb_article_at(article_id, 2)) WITH CHECK (app.kb_article_at(article_id, 2));
COMMENT ON POLICY hdk_reviews_staff_select ON hdk_reviews IS 'Рецензии читает сотрудник, которому видна статья (уровень 1 в её пространстве)';
COMMENT ON POLICY hdk_reviews_system_select ON hdk_reviews IS 'Система читает все рецензии (задачи и уведомления)';
COMMENT ON POLICY hdk_reviews_writer_insert ON hdk_reviews IS 'Запрос на проверку ставит автор (уровень 2) пространства статьи и система; кому и какой шаг, проверяет триггер';
COMMENT ON POLICY hdk_reviews_writer_update ON hdk_reviews IS 'Решение, отмену и сброс пишут сотрудники с уровнем 2 и выше и система; кто именно, проверяет триггер (решение только назначенный рецензент)';

ALTER TABLE hdk_review_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_review_comments FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_review_comments_staff_select ON hdk_review_comments FOR SELECT TO hub_app USING (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 1));
CREATE POLICY hdk_review_comments_system_select ON hdk_review_comments FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_review_comments_writer_insert ON hdk_review_comments FOR INSERT TO hub_app WITH CHECK (app.kb_article_at(article_id, 2));
CREATE POLICY hdk_review_comments_writer_update ON hdk_review_comments FOR UPDATE TO hub_app USING (app.kb_article_at(article_id, 2)) WITH CHECK (app.kb_article_at(article_id, 2));
COMMENT ON POLICY hdk_review_comments_staff_select ON hdk_review_comments IS 'Замечания читает сотрудник, которому видна статья (уровень 1 в её пространстве)';
COMMENT ON POLICY hdk_review_comments_system_select ON hdk_review_comments IS 'Система читает все замечания';
COMMENT ON POLICY hdk_review_comments_writer_insert ON hdk_review_comments IS 'Ответ пишет автор (уровень 2), замечание рецензент (уровень 3, проверяет триггер) пространства статьи';
COMMENT ON POLICY hdk_review_comments_writer_update ON hdk_review_comments IS 'Закрывает замечание его автор или автор версии (проверяет триггер); текст не меняется';

GRANT SELECT, INSERT, UPDATE ON hdk_reviews TO hub_app;
GRANT SELECT, INSERT, UPDATE ON hdk_review_comments TO hub_app;
