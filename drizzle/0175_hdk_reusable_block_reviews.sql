-- Согласование повторного блока публичной статьи по шагам правила пространства (W15, строка A2.1; долг решения 0216,
-- пункт 1; решение владельца в docs/plans/W15-debts.md, пункт 1: "Публичный текст не должен иметь пути короче статьи";
-- ТЗ 18.7 строки 4321-4334, 18.8 строка 4426, KB-43; решения 0206, 0211, 0218, 0225).
--
-- До этой миграции версию блока, который использован в публичной статье, публиковал один второй сотрудник (0167). Теперь
-- её текст проходит шаги правила согласования каждого пространства, где у блока есть публичная статья (для Справки два
-- шага, последний утверждает Customer Care с отметкой "нет данных клиентов"), и только потом её публикует сотрудник с
-- уровнем 4, который не автор версии. Своего состояния "на проверке" у версии блока нет: рецензия привязана к тексту
-- отпечатком документа (doc_hash), правка черновика после отправки делает утверждения недействительными.
--
-- Миграция только сужает: политики и триггеры 0152, 0167, 0169 не меняются, добавлены таблица рецензий блока, функции
-- проверки и ещё один триггер на публикацию версии блока.

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- hdk_reusable_block_reviews: запросы на проверку версии блока и решения рецензентов
-- ---------------------------------------------------------------------------
CREATE TABLE hdk_reusable_block_reviews (
  review_id             uuid        NOT NULL DEFAULT uuidv7(),
  block_id              uuid        NOT NULL,
  version_id            uuid        NOT NULL,
  reviewer_id           uuid        NOT NULL,
  requested_by          uuid,
  round                 integer     NOT NULL,
  step                  smallint    NOT NULL,
  doc_hash              text        NOT NULL,
  customer_data_checked boolean     NOT NULL DEFAULT false,
  note                  text,
  decided_on            timestamptz,
  state                 text        NOT NULL DEFAULT 'requested',
  created_by            text,
  created_on            timestamptz NOT NULL DEFAULT now(),
  modified_by           text,
  modified_on           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_reusable_block_reviews_pk PRIMARY KEY (review_id),
  CONSTRAINT hdk_reusable_block_reviews_f1 FOREIGN KEY (block_id) REFERENCES hdk_reusable_blocks (block_id) ON DELETE CASCADE,
  CONSTRAINT hdk_reusable_block_reviews_f2 FOREIGN KEY (version_id) REFERENCES hdk_reusable_block_versions (version_id) ON DELETE CASCADE,
  CONSTRAINT hdk_reusable_block_reviews_f3 FOREIGN KEY (reviewer_id) REFERENCES auth."user" ("id"),
  CONSTRAINT hdk_reusable_block_reviews_f4 FOREIGN KEY (requested_by) REFERENCES auth."user" ("id"),
  CONSTRAINT hdk_reusable_block_reviews_u1 UNIQUE (version_id, round, step),
  CONSTRAINT hdk_reusable_block_reviews_c1 CHECK (state IN ('requested', 'approved', 'changes_requested', 'cancelled')),
  CONSTRAINT hdk_reusable_block_reviews_c2 CHECK (step BETWEEN 1 AND 3 AND round >= 1),
  CONSTRAINT hdk_reusable_block_reviews_c3 CHECK ((state = 'requested') = (decided_on IS NULL)),
  CONSTRAINT hdk_reusable_block_reviews_c4 CHECK (doc_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT hdk_reusable_block_reviews_c5 CHECK (note IS NULL OR (char_length(note) BETWEEN 1 AND 2000 AND note = btrim(note))),
  CONSTRAINT hdk_reusable_block_reviews_c6 CHECK ((state = 'changes_requested') = (note IS NOT NULL))
);

CREATE INDEX hdk_reusable_block_reviews_i1 ON hdk_reusable_block_reviews (block_id);
CREATE INDEX hdk_reusable_block_reviews_i2 ON hdk_reusable_block_reviews (reviewer_id, state);
CREATE INDEX hdk_reusable_block_reviews_i3 ON hdk_reusable_block_reviews (requested_by);
-- Версию ждёт не больше одного запроса: следующий шаг назначается после решения предыдущего.
CREATE UNIQUE INDEX hdk_reusable_block_reviews_u2 ON hdk_reusable_block_reviews (version_id) WHERE state = 'requested';

COMMENT ON TABLE hdk_reusable_block_reviews IS 'Запросы на проверку версии повторно используемого блока публичной статьи и решения рецензентов по шагам правила пространства (решение 0225). Видят сотрудники, которым виден блок, и система; клиенту закрыто';
COMMENT ON COLUMN hdk_reusable_block_reviews.review_id IS 'Идентификатор строки';
COMMENT ON COLUMN hdk_reusable_block_reviews.block_id IS 'Блок версии. Ставит база по версии';
COMMENT ON COLUMN hdk_reusable_block_reviews.version_id IS 'Проверяемая версия блока (черновик языка)';
COMMENT ON COLUMN hdk_reusable_block_reviews.reviewer_id IS 'Назначенный рецензент: решение по строке пишет только он';
COMMENT ON COLUMN hdk_reusable_block_reviews.requested_by IS 'Кто назначил: автор на шаге 1, утвердивший предыдущий шаг на следующих. Ставит база по актору';
COMMENT ON COLUMN hdk_reusable_block_reviews.round IS 'Раунд проверки версии, с 1: возврат автору и правка текста закрывают раунд, повторная отправка начинает следующий';
COMMENT ON COLUMN hdk_reusable_block_reviews.step IS 'Шаг правила пространства (1..3)';
COMMENT ON COLUMN hdk_reusable_block_reviews.doc_hash IS 'Отпечаток документа версии на момент запроса (sha256 текста jsonb, app.kb_doc_hash): утверждение относится к этому тексту. Ставит база';
COMMENT ON COLUMN hdk_reusable_block_reviews.customer_data_checked IS 'Рецензент отметил "нет данных клиентов": обязательно на последнем шаге правила (ТЗ 18.8, строка 4426)';
COMMENT ON COLUMN hdk_reusable_block_reviews.note IS 'Причина возврата автору, до 2000 знаков. Есть только у возвращённой строки';
COMMENT ON COLUMN hdk_reusable_block_reviews.decided_on IS 'Когда строка решена (утверждена, возвращена, отменена). Пусто, пока проверку ждут. Ставит база';
COMMENT ON COLUMN hdk_reusable_block_reviews.state IS 'requested (ждёт), approved (утверждено), changes_requested (возвращено автору), cancelled (отменено: отправлено заново)';
COMMENT ON COLUMN hdk_reusable_block_reviews.created_by IS 'Кто создал строку. Заполняет база';
COMMENT ON COLUMN hdk_reusable_block_reviews.created_on IS 'Когда создана строка. Заполняет база';
COMMENT ON COLUMN hdk_reusable_block_reviews.modified_by IS 'Кто изменил строку последним. Заполняет база';
COMMENT ON COLUMN hdk_reusable_block_reviews.modified_on IS 'Когда строка изменена последний раз. Заполняет база';
COMMENT ON CONSTRAINT hdk_reusable_block_reviews_f1 ON hdk_reusable_block_reviews IS 'Блок: рецензии уходят вместе с ним';
COMMENT ON CONSTRAINT hdk_reusable_block_reviews_f2 ON hdk_reusable_block_reviews IS 'Версия блока: рецензии уходят вместе с ней';
COMMENT ON CONSTRAINT hdk_reusable_block_reviews_f3 ON hdk_reusable_block_reviews IS 'Рецензент: пользователь';
COMMENT ON CONSTRAINT hdk_reusable_block_reviews_f4 ON hdk_reusable_block_reviews IS 'Назначивший: пользователь';
COMMENT ON CONSTRAINT hdk_reusable_block_reviews_u1 ON hdk_reusable_block_reviews IS 'Один шаг раунда версии: одна строка';
COMMENT ON CONSTRAINT hdk_reusable_block_reviews_c1 ON hdk_reusable_block_reviews IS 'Четыре состояния строки рецензии блока';
COMMENT ON CONSTRAINT hdk_reusable_block_reviews_c2 ON hdk_reusable_block_reviews IS 'Шаг 1..3 (не больше шагов правила), раунд с 1';
COMMENT ON CONSTRAINT hdk_reusable_block_reviews_c3 ON hdk_reusable_block_reviews IS 'Время решения есть ровно у решённых строк';
COMMENT ON CONSTRAINT hdk_reusable_block_reviews_c4 ON hdk_reusable_block_reviews IS 'Отпечаток документа: sha256 в шестнадцатеричной записи';
COMMENT ON CONSTRAINT hdk_reusable_block_reviews_c5 ON hdk_reusable_block_reviews IS 'Причина возврата 1-2000 знаков без пробелов по краям';
COMMENT ON CONSTRAINT hdk_reusable_block_reviews_c6 ON hdk_reusable_block_reviews IS 'Причина есть ровно у возвращённой строки';
COMMENT ON INDEX hdk_reusable_block_reviews_i1 IS 'Рецензии блока и внешний ключ блока';
COMMENT ON INDEX hdk_reusable_block_reviews_i2 IS '"Ждут моей проверки" и внешний ключ рецензента';
COMMENT ON INDEX hdk_reusable_block_reviews_i3 IS 'Внешний ключ назначившего';
COMMENT ON INDEX hdk_reusable_block_reviews_u2 IS 'У версии блока не больше одного ждущего запроса';

CREATE TRIGGER t_hdk_reusable_block_reviews_stamp
  BEFORE INSERT OR UPDATE ON hdk_reusable_block_reviews
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

-- ---------------------------------------------------------------------------
-- Функции для триггеров и кода
-- ---------------------------------------------------------------------------
-- Читают блоки, версии, использования, статьи и пространства всех пространств с правами владельца и решают права
-- другого сотрудника (рецензента). Не сотруднику и не системе отвечают пусто, 0 или ложь (долг B9 вехи K0).

-- Отпечаток документа: sha256 текста jsonb (запись jsonb каноническая: порядок ключей и пробелы от ввода не зависят).
CREATE FUNCTION app.kb_doc_hash(doc jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT encode(sha256(convert_to(doc::text, 'UTF8')), 'hex') $$;
COMMENT ON FUNCTION app.kb_doc_hash(jsonb) IS 'Отпечаток документа: sha256 его текста jsonb. К нему привязано утверждение рецензента блока';

-- Пространства, где у блока есть публичная статья: статья с аудиторией public с блоком в рабочей или действующей
-- версии либо публичная копия с подставленным блоком. Тот же охват, что app.kb_reusable_public_use (0167).
CREATE FUNCTION app.kb_block_public_spaces(block uuid) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE WHEN NOT (app.actor_type() = 'system' OR app.actor_type() = 'staff' AND app.kb_reusable_visible(block)) THEN '{}'::uuid[] ELSE coalesce((
    SELECT array_agg(DISTINCT x.space_id ORDER BY x.space_id) FROM (
      SELECT a.space_id FROM public.hdk_reusable_block_usages u JOIN public.hdk_articles a ON a.article_id = u.article_id
       WHERE u.block_id = block AND a.audience = 'public'
      UNION ALL
      SELECT a.space_id FROM public.hdk_published p JOIN public.hdk_articles a ON a.article_id = p.article_id
       WHERE p.audience = 'public' AND p.reusable_block_ids @> ARRAY[block]) x), '{}') END
$$;
COMMENT ON FUNCTION app.kb_block_public_spaces(uuid) IS 'Пространства публичных статей и публичных копий с блоком: их правила согласования проходит текст блока (решение 0225). Сотруднику, которому блок не виден, не сотруднику и не системе пусто';

CREATE FUNCTION app.kb_block_review_steps(block uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT coalesce((SELECT max((s.approval_policy ->> 'steps')::integer) FROM public.hdk_spaces s WHERE s.space_id = ANY (app.kb_block_public_spaces(block))), 0)
$$;
COMMENT ON FUNCTION app.kb_block_review_steps(uuid) IS 'Сколько шагов проверки проходит текст блока: наибольшее число шагов правил пространств его публичных статей; 0: блок не в публичной статье, проверка не нужна';

-- Последний ли это шаг правила хотя бы одного пространства публичной статьи блока: на нём отметка "нет данных клиентов".
CREATE FUNCTION app.kb_block_final_step(block uuid, review_step integer) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT EXISTS (SELECT 1 FROM public.hdk_spaces s WHERE s.space_id = ANY (app.kb_block_public_spaces(block)) AND (s.approval_policy ->> 'steps')::integer = review_step)
$$;
COMMENT ON FUNCTION app.kb_block_final_step(uuid, integer) IS 'Последний ли шаг правила пространства публичной статьи блока: на нём рецензент отмечает "нет данных клиентов" и действует final_roles';

-- Уровень сотрудника для проверки блока: наименьший из его уровней в пространствах публичных статей блока.
CREATE FUNCTION app.kb_block_reviewer_level(block uuid, staff_user uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT coalesce((SELECT min(app.kb_user_level(s, staff_user)) FROM unnest(app.kb_block_public_spaces(block)) s), 0)
$$;
COMMENT ON FUNCTION app.kb_block_reviewer_level(uuid, uuid) IS 'Наименьший уровень сотрудника в пространствах публичных статей блока; 0: блок не в публичной статье, сотрудник неактивен или вызвал не сотрудник и не система';

CREATE FUNCTION app.kb_block_review_round(version uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT CASE WHEN app.actor_type() NOT IN ('staff', 'system') THEN 0 ELSE (
    SELECT coalesce(max(r.round), 0) FROM public.hdk_reusable_block_reviews r
     WHERE r.version_id = version AND (app.actor_type() = 'system' OR app.kb_reusable_visible(r.block_id))) END
$$;
COMMENT ON FUNCTION app.kb_block_review_round(uuid) IS 'Последний раунд проверки версии блока; 0: не отправлялась. Сотруднику, которому блок не виден, не сотруднику и не системе 0';

-- Кого можно назначить на шаг раунда (как у статьи при self_publish false, решение 7 плана K2): уровень рецензента во
-- всех пространствах публичных статей блока; не автор текста версии, не отправивший раунд на проверку и не проверявший
-- другой шаг раунда; на последнем шаге правила пространства роль из его final_roles.
CREATE FUNCTION app.kb_block_reviewer_allowed(version uuid, review_round integer, review_step integer, requester uuid, reviewer uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT app.actor_type() IN ('staff', 'system') AND EXISTS (
    SELECT 1 FROM public.hdk_reusable_block_versions v
     WHERE v.version_id = version
       AND review_step BETWEEN 1 AND app.kb_block_review_steps(v.block_id)
       AND app.kb_block_reviewer_level(v.block_id, reviewer) >= 3
       AND NOT reviewer = ANY (v.author_ids)
       AND NOT (review_step = 1 AND reviewer IS NOT DISTINCT FROM requester)
       AND NOT EXISTS (SELECT 1 FROM public.hdk_reusable_block_reviews r
                        WHERE r.version_id = version AND r.round = review_round
                          AND (r.reviewer_id = reviewer OR (r.step = 1 AND r.requested_by = reviewer)))
       AND NOT EXISTS (SELECT 1 FROM public.hdk_spaces s
                        WHERE s.space_id = ANY (app.kb_block_public_spaces(v.block_id)) AND (s.approval_policy ->> 'steps')::integer = review_step
                          AND s.approval_policy ? 'final_roles' AND NOT (s.approval_policy -> 'final_roles') ? coalesce(app.kb_user_role(reviewer), '')))
$$;
COMMENT ON FUNCTION app.kb_block_reviewer_allowed(uuid, integer, integer, uuid, uuid) IS 'Можно ли назначить сотрудника рецензентом шага раунда версии блока: уровень 3 во всех пространствах публичных статей блока, не автор, не отправивший, не проверявший другой шаг, роль последнего шага по правилу. Не сотруднику и не системе ложь';

-- Прошёл ли текст версии блока правила всех пространств его публичных статей. Текст и авторы передаются вызывающим:
-- триггер публикации сверяет строку, которая записывается (NEW), а не прежнюю. В последнем раунде у каждого шага правила
-- пространства есть утверждение этого текста сотрудником с уровнем рецензента в этом пространстве, не автором и не
-- отправившим на проверку; рецензенты шагов разные; последний шаг с отметкой "нет данных клиентов" и ролью из
-- final_roles. Блок не в публичной статье: истина (проверка не нужна).
CREATE FUNCTION app.kb_block_version_cleared(block uuid, version uuid, doc_sha text, authors uuid[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
  SELECT (app.actor_type() = 'system' OR app.actor_type() = 'staff' AND app.kb_reusable_visible(block)) AND NOT EXISTS (
    SELECT 1 FROM public.hdk_spaces s
     CROSS JOIN LATERAL (SELECT (s.approval_policy ->> 'steps')::integer AS steps) n
     WHERE s.space_id = ANY (app.kb_block_public_spaces(block))
       AND NOT (
         (SELECT count(*) = n.steps AND count(DISTINCT r.reviewer_id) = n.steps
            FROM public.hdk_reusable_block_reviews r
           WHERE r.version_id = version AND r.round = app.kb_block_review_round(version) AND r.state = 'approved' AND r.doc_hash = doc_sha
             AND r.step <= n.steps AND NOT r.reviewer_id = ANY (authors) AND app.kb_user_level(s.space_id, r.reviewer_id) >= 3
             AND NOT EXISTS (SELECT 1 FROM public.hdk_reusable_block_reviews f
                              WHERE f.version_id = version AND f.round = r.round AND f.step = 1 AND f.requested_by = r.reviewer_id))
         AND EXISTS (SELECT 1 FROM public.hdk_reusable_block_reviews r
                      WHERE r.version_id = version AND r.round = app.kb_block_review_round(version) AND r.state = 'approved' AND r.doc_hash = doc_sha
                        AND r.step = n.steps AND r.customer_data_checked
                        AND (NOT s.approval_policy ? 'final_roles' OR (s.approval_policy -> 'final_roles') ? coalesce(app.kb_user_role(r.reviewer_id), '')))))
$$;
COMMENT ON FUNCTION app.kb_block_version_cleared(uuid, uuid, text, uuid[]) IS 'Прошёл ли текст версии блока (отпечаток документа) все шаги правил пространств его публичных статей в последнем раунде; блок не в публичной статье: истина. Сотруднику, которому блок не виден, не сотруднику и не системе ложь';

CREATE POLICY hdk_reusable_block_reviews_owner_select ON hdk_reusable_block_reviews FOR SELECT TO hub_owner USING (true);
COMMENT ON POLICY hdk_reusable_block_reviews_owner_select ON hdk_reusable_block_reviews IS 'Владелец читает рецензии блоков в функциях app.kb_block_review_round, app.kb_block_reviewer_allowed, app.kb_block_version_cleared';

-- ---------------------------------------------------------------------------
-- Триггер рецензий блока
-- ---------------------------------------------------------------------------
-- Вставка: блок, назначивший и отпечаток текста ставит база; проверяется черновик блока публичной статьи; шаг 1 новым
-- раундом отправляет автор (уровень 2 в пространстве блока), следующий шаг того же раунда назначает утвердивший
-- предыдущий, пока текст тот же; рецензент по app.kb_block_reviewer_allowed. Изменение: решение пишет только
-- назначенный рецензент, утверждает текст, который видел (отпечаток совпадает с черновиком), на последнем шаге правила
-- с отметкой "нет данных клиентов"; возвращает с причиной; ждущую строку отменяет автор или рецензент; решённая строка
-- не меняется. Суперпользователь без актора (подготовка данных в тестах) проверяется только по форме строки.
CREATE FUNCTION app.hdk_reusable_block_reviews_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  actor_kind text := app.actor_type();
  checked boolean := app.actor_type() IN ('staff', 'system');
  ver record;
  cur_hash text;
  move text;
BEGIN
  SELECT v.block_id, v.state, app.kb_doc_hash(v.doc) AS doc_sha, b.space_id, b.status
    INTO ver
    FROM public.hdk_reusable_block_versions v JOIN public.hdk_reusable_blocks b ON b.block_id = v.block_id
   WHERE v.version_id = NEW.version_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Рецензия блока: версии нет' USING ERRCODE = '23503';
  END IF;
  cur_hash := ver.doc_sha;
  IF TG_OP = 'INSERT' THEN
    NEW.block_id := ver.block_id;
    NEW.doc_hash := cur_hash;
    NEW.customer_data_checked := false;
    NEW.note := NULL;
    IF actor_kind = 'staff' THEN
      NEW.requested_by := app.user_uuid();
    END IF;
    IF NEW.state <> 'requested' OR NEW.decided_on IS NOT NULL THEN
      RAISE EXCEPTION 'Рецензия блока: новая строка только ждёт решения' USING ERRCODE = '42501';
    END IF;
    IF NOT checked THEN
      RETURN NEW;
    END IF;
    IF actor_kind <> 'staff' OR NEW.requested_by IS NULL THEN
      RAISE EXCEPTION 'Рецензия блока: на проверку отправляет сотрудник' USING ERRCODE = '42501';
    END IF;
    IF ver.state <> 'draft' OR ver.status <> 'active' THEN
      RAISE EXCEPTION 'Рецензия блока: на проверку отправляется черновик действующего блока' USING ERRCODE = '42501';
    END IF;
    IF app.kb_block_review_steps(ver.block_id) = 0 THEN
      RAISE EXCEPTION 'Рецензия блока: проверка нужна блоку публичной статьи' USING ERRCODE = '42501';
    END IF;
    IF NEW.step = 1 THEN
      IF app.kb_level(ver.space_id) < 2 OR NEW.round <> app.kb_block_review_round(NEW.version_id) + 1 THEN
        RAISE EXCEPTION 'Рецензия блока: на проверку отправляет автор пространства блока, новым раундом' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.round <> app.kb_block_review_round(NEW.version_id)
          OR NOT EXISTS (SELECT 1 FROM public.hdk_reusable_block_reviews r WHERE r.version_id = NEW.version_id AND r.round = NEW.round
                            AND r.step = NEW.step - 1 AND r.state = 'approved' AND r.doc_hash = cur_hash AND r.reviewer_id = NEW.requested_by) THEN
      RAISE EXCEPTION 'Рецензия блока: следующий шаг назначает утвердивший предыдущий, пока текст тот же' USING ERRCODE = '42501';
    END IF;
    IF NOT app.kb_block_reviewer_allowed(NEW.version_id, NEW.round, NEW.step, NEW.requested_by, NEW.reviewer_id) THEN
      RAISE EXCEPTION 'Рецензия блока: рецензент по правилу пространств публичных статей блока, не автор и не проверявший другой шаг' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- Изменение
  IF NEW.block_id IS DISTINCT FROM OLD.block_id OR NEW.version_id IS DISTINCT FROM OLD.version_id OR NEW.round IS DISTINCT FROM OLD.round
     OR NEW.step IS DISTINCT FROM OLD.step OR NEW.reviewer_id IS DISTINCT FROM OLD.reviewer_id OR NEW.requested_by IS DISTINCT FROM OLD.requested_by
     OR NEW.doc_hash IS DISTINCT FROM OLD.doc_hash THEN
    RAISE EXCEPTION 'Рецензия блока: версия, шаг, участники и отпечаток текста не меняются' USING ERRCODE = '42501';
  END IF;
  move := OLD.state || '>' || NEW.state;
  IF move NOT IN ('requested>approved', 'requested>changes_requested', 'requested>cancelled') THEN
    RAISE EXCEPTION 'Рецензия блока: решённая строка не меняется' USING ERRCODE = '42501';
  END IF;
  IF move <> 'requested>approved' AND NEW.customer_data_checked IS DISTINCT FROM OLD.customer_data_checked THEN
    RAISE EXCEPTION 'Рецензия блока: отметку "нет данных клиентов" ставит утверждение' USING ERRCODE = '42501';
  END IF;
  IF move <> 'requested>changes_requested' AND NEW.note IS NOT NULL THEN
    RAISE EXCEPTION 'Рецензия блока: причина пишется при возврате' USING ERRCODE = '42501';
  END IF;
  NEW.decided_on := now();
  IF NOT checked THEN
    RETURN NEW;
  END IF;
  IF move = 'requested>cancelled' THEN
    IF actor_kind <> 'staff' OR NOT (app.kb_level(ver.space_id) >= 2 OR app.user_uuid() IS NOT DISTINCT FROM OLD.reviewer_id) THEN
      RAISE EXCEPTION 'Рецензия блока: запрос отменяет автор пространства блока или рецензент' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF actor_kind <> 'staff' OR app.user_uuid() IS DISTINCT FROM OLD.reviewer_id OR app.kb_block_reviewer_level(ver.block_id, OLD.reviewer_id) < 3 THEN
    RAISE EXCEPTION 'Рецензия блока: решение пишет назначенный рецензент' USING ERRCODE = '42501';
  END IF;
  IF ver.state <> 'draft' THEN
    RAISE EXCEPTION 'Рецензия блока: решение по черновику' USING ERRCODE = '42501';
  END IF;
  IF move = 'requested>approved' THEN
    IF cur_hash <> OLD.doc_hash THEN
      RAISE EXCEPTION 'Рецензия блока: текст изменился после отправки, утвердить можно только текст запроса' USING ERRCODE = '42501';
    END IF;
    IF NOT NEW.customer_data_checked AND app.kb_block_final_step(ver.block_id, OLD.step) THEN
      RAISE EXCEPTION 'Рецензия блока: на последнем шаге правила отметьте "нет данных клиентов"' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_reusable_block_reviews_guard() IS 'Триггер рецензий блока: назначение по правилам пространств публичных статей блока, решение только назначенным рецензентом и только по тексту запроса, решённая строка не меняется (решение 0225)';

CREATE TRIGGER t_hdk_reusable_block_reviews_guard
  BEFORE INSERT OR UPDATE ON hdk_reusable_block_reviews
  FOR EACH ROW EXECUTE FUNCTION app.hdk_reusable_block_reviews_guard();

-- ---------------------------------------------------------------------------
-- Публикация версии блока публичной статьи только после шагов правила
-- ---------------------------------------------------------------------------
-- Отдельный триггер сверх t_hdk_reusable_block_versions_guard (0152: уровень 4 во всех пространствах блока) и
-- t_hdk_reusable_block_versions_review (0167: публикует не автор версии); оба остаются как есть. Срабатывает после них
-- (по имени), поэтому видит авторов версии с учётом этой записи. Сверяется текст, который записывается: правка
-- документа тем же запросом, что публикация, утверждений не наследует. Для сотрудника и системы; суперпользователь без
-- актора (миграции, подготовка данных в тестах) публикует как раньше.
CREATE FUNCTION app.hdk_reusable_block_versions_steps() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.state = 'published' AND (TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM 'published') AND app.actor_type() <> 'none'
     AND app.kb_reusable_public_use(NEW.block_id)
     AND NOT app.kb_block_version_cleared(NEW.block_id, NEW.version_id, app.kb_doc_hash(NEW.doc), NEW.author_ids) THEN
    RAISE EXCEPTION 'Блок: текст блока публичной статьи публикуется после шагов правила пространства' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_reusable_block_versions_steps() IS 'Триггер: версию блока публичной статьи публикуют после утверждения её текста по шагам правил пространств публичных статей блока (решение 0225)';

CREATE TRIGGER t_hdk_reusable_block_versions_steps
  BEFORE INSERT OR UPDATE ON hdk_reusable_block_versions
  FOR EACH ROW EXECUTE FUNCTION app.hdk_reusable_block_versions_steps();

-- ---------------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------------
ALTER TABLE hdk_reusable_block_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_reusable_block_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_reusable_block_reviews_staff_select ON hdk_reusable_block_reviews FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_reusable_visible(block_id));
CREATE POLICY hdk_reusable_block_reviews_system_select ON hdk_reusable_block_reviews FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_reusable_block_reviews_writer_insert ON hdk_reusable_block_reviews FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND (app.kb_block_reviewer_level(block_id, app.user_uuid()) >= 3
              OR EXISTS (SELECT 1 FROM hdk_reusable_blocks b WHERE b.block_id = hdk_reusable_block_reviews.block_id AND app.kb_level(b.space_id) >= 2)));
CREATE POLICY hdk_reusable_block_reviews_writer_update ON hdk_reusable_block_reviews FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND (app.kb_block_reviewer_level(block_id, app.user_uuid()) >= 3
         OR EXISTS (SELECT 1 FROM hdk_reusable_blocks b WHERE b.block_id = hdk_reusable_block_reviews.block_id AND app.kb_level(b.space_id) >= 2)))
  WITH CHECK (app.actor_type() = 'staff' AND (app.kb_block_reviewer_level(block_id, app.user_uuid()) >= 3
              OR EXISTS (SELECT 1 FROM hdk_reusable_blocks b WHERE b.block_id = hdk_reusable_block_reviews.block_id AND app.kb_level(b.space_id) >= 2)));
COMMENT ON POLICY hdk_reusable_block_reviews_staff_select ON hdk_reusable_block_reviews IS 'Рецензии блока читает сотрудник, которому виден блок (уровень 1 в пространстве блока или статьи с ним)';
COMMENT ON POLICY hdk_reusable_block_reviews_system_select ON hdk_reusable_block_reviews IS 'Система читает все рецензии блоков (задачи и уведомления)';
COMMENT ON POLICY hdk_reusable_block_reviews_writer_insert ON hdk_reusable_block_reviews IS 'Запрос на проверку ставит автор (уровень 2) пространства блока или рецензент (уровень 3) пространств его публичных статей; кому и какой шаг, проверяет триггер';
COMMENT ON POLICY hdk_reusable_block_reviews_writer_update ON hdk_reusable_block_reviews IS 'Решение и отмену пишут автор пространства блока и рецензент пространств его публичных статей; кто именно, проверяет триггер (решение только назначенный рецензент)';

GRANT SELECT, INSERT, UPDATE ON hdk_reusable_block_reviews TO hub_app;
