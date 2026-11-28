-- Веха K0, задача 1 (docs/plans/K0.md; ТЗ KB-01, 18.10, K-T1; решения 0188 и 0190): актор public и аудитория public.
--
-- Посетитель без входа выполняет запросы от актора public: без пользователя, организации и адреса. Ему даётся только
-- чтение копии опубликованного с audience = 'public' и справочника модулей Smartup; ни одной политики на запись.
-- Клиент дополнительно видит строки public (решение владельца 0188, пункт 2: расширение, а не ослабление). Публичных
-- статей в K0 нет: аудиторию public сотрудник не ставит ни одной точкой входа (решение 0188, пункт 5).
--
-- Три политики этапа 1 вида "любой актор, кроме none" (чтение календарей и сроков SLA, вставка в журнал аудита)
-- переписываются на явный перечень client, staff, system, agent (решение 0188, пункт 1): права этих акторов не
-- меняются, public их не получает. Чтение hdr_product_modules остаётся "любой актор": посетитель читает справочник
-- модулей (решение 0188, пункт 3). Каждая снятая политика создаётся заново в этой же миграции.

COMMENT ON FUNCTION app.actor_type() IS 'Вид актора: client, staff, system, agent или public (посетитель без входа, веха K0). Если актор не задан: none';

-- ---------------------------------------------------------------------------
-- Аудитория public в статьях, копии для читателей и индексе
-- ---------------------------------------------------------------------------
ALTER TABLE hdk_articles DROP CONSTRAINT hdk_articles_c2;
ALTER TABLE hdk_articles ADD CONSTRAINT hdk_articles_c2 CHECK (audience IN ('internal', 'clients', 'public'));
COMMENT ON CONSTRAINT hdk_articles_c2 ON hdk_articles IS 'Аудитория: internal (только сотрудники), clients (вошедшие клиенты) или public (все, веха K0)';
COMMENT ON COLUMN hdk_articles.audience IS 'Кому видна опубликованная статья: public (всем, KB-01), clients (вошедшим клиентам) или internal (только сотрудникам, решение "только через сотрудника", FR-SOL-17). Меняет копию для читателей и индекс каскадом';

ALTER TABLE hdk_published DROP CONSTRAINT hdk_published_c3;
ALTER TABLE hdk_published ADD CONSTRAINT hdk_published_c3 CHECK (audience IN ('internal', 'clients', 'public'));
COMMENT ON CONSTRAINT hdk_published_c3 ON hdk_published IS 'Аудитория копии: internal, clients или public; повторяет статью каскадом';
COMMENT ON COLUMN hdk_published.audience IS 'Кому видна: public (всем), clients (вошедшим клиентам) или internal (только сотрудникам). Следует за статьёй каскадом';
COMMENT ON TABLE hdk_published IS 'Копия опубликованной версии для читателей (ТЗ 10.5, 18.10). Единственная таблица, из которой клиент и посетитель получают текст статьи: клиент строки public и clients, посетитель только public';

ALTER TABLE hdk_search_documents DROP CONSTRAINT hdk_search_documents_c5;
ALTER TABLE hdk_search_documents ADD CONSTRAINT hdk_search_documents_c5 CHECK (audience IN ('internal', 'clients', 'public'));
COMMENT ON CONSTRAINT hdk_search_documents_c5 ON hdk_search_documents IS 'Аудитория документа: internal, clients или public; для статьи повторяет копию каскадом';
COMMENT ON COLUMN hdk_search_documents.audience IS 'Кому виден документ: public, clients или internal. Для статьи повторяет копию для читателей каскадом';

-- Открыть опубликованную статью шире (internal -> clients, internal или clients -> public) может только публикующий.
-- Сузить может любой, кто пишет черновики: это защитное действие, копия и индекс следуют каскадом. Остальное как в 0071.
CREATE OR REPLACE FUNCTION app.hdk_articles_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.number IS DISTINCT FROM OLD.number THEN
    RAISE EXCEPTION 'Статья: номер не меняется' USING ERRCODE = '42501';
  END IF;
  IF app.actor_type() = 'staff' AND (NEW.shown_count IS DISTINCT FROM OLD.shown_count OR NEW.helped_count IS DISTINCT FROM OLD.helped_count
     OR NEW.not_helped_count IS DISTINCT FROM OLD.not_helped_count) THEN
    RAISE EXCEPTION 'Статья: счётчики подсказки пишет только система' USING ERRCODE = '42501';
  END IF;
  IF array_position(ARRAY['internal', 'clients', 'public'], NEW.audience) > array_position(ARRAY['internal', 'clients', 'public'], OLD.audience)
     AND app.actor_type() = 'staff' AND NOT app.kb_can_publish()
     AND EXISTS (SELECT 1 FROM hdk_published p WHERE p.article_id = OLD.article_id) THEN
    RAISE EXCEPTION 'Статья: открыть опубликованное решение шире может только роль публикации' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_articles_guard() IS 'Триггер: номер не меняется, счётчики пишет система, открыть опубликованное решение шире (до clients или public) может только публикующий';

-- ---------------------------------------------------------------------------
-- Чтение опубликованного: клиент видит public и clients, посетитель только public
-- ---------------------------------------------------------------------------
DROP POLICY hdk_published_client_select ON hdk_published;
CREATE POLICY hdk_published_client_select ON hdk_published FOR SELECT TO hub_app
  USING (app.actor_type() = 'client' AND audience IN ('public', 'clients'));
COMMENT ON POLICY hdk_published_client_select ON hdk_published IS 'Клиент любой организации читает статьи для всех и для клиентов. Решение "только через сотрудника" (internal) невидимо (FR-SOL-17)';

CREATE POLICY hdk_published_public_select ON hdk_published FOR SELECT TO hub_app
  USING (app.actor_type() = 'public' AND audience = 'public');
COMMENT ON POLICY hdk_published_public_select ON hdk_published IS 'Посетитель без входа читает только статьи для всех (KB-01, K-I1). Записи у него нет';

-- Публичного поиска посетителя в K0 нет (K4): политики для public на индексе не создаются.
DROP POLICY hdk_search_documents_client_select ON hdk_search_documents;
CREATE POLICY hdk_search_documents_client_select ON hdk_search_documents FOR SELECT TO hub_app
  USING (app.actor_type() = 'client' AND audience IN ('public', 'clients'));
COMMENT ON POLICY hdk_search_documents_client_select ON hdk_search_documents IS 'Подсказка от имени клиента находит документы для всех и для клиентов (ТЗ 10.4, 18.5)';

-- ---------------------------------------------------------------------------
-- Политики "любой актор, кроме none": явный перечень акторов (решение 0188, пункты 1 и 3)
-- ---------------------------------------------------------------------------
DROP POLICY hdr_business_calendars_actor_select ON hdr_business_calendars;
CREATE POLICY hdr_business_calendars_actor_select ON hdr_business_calendars FOR SELECT TO hub_app
  USING (app.actor_type() IN ('client', 'staff', 'system', 'agent'));
COMMENT ON POLICY hdr_business_calendars_actor_select ON hdr_business_calendars IS 'Календари читают клиент, сотрудник, система и AI-сотрудник. Посетителю (public) закрыты';

DROP POLICY hdr_sla_policies_actor_select ON hdr_sla_policies;
CREATE POLICY hdr_sla_policies_actor_select ON hdr_sla_policies FOR SELECT TO hub_app
  USING (app.actor_type() IN ('client', 'staff', 'system', 'agent'));
COMMENT ON POLICY hdr_sla_policies_actor_select ON hdr_sla_policies IS 'Сроки SLA читают клиент, сотрудник, система и AI-сотрудник. Посетителю (public) закрыты';

DROP POLICY hdc_audit_log_actor_insert ON hdc_audit_log;
CREATE POLICY hdc_audit_log_actor_insert ON hdc_audit_log FOR INSERT TO hub_app, hub_auth
  WITH CHECK (
    app.actor_type() IN ('client', 'staff', 'system', 'agent')
    AND actor_type = app.actor_type()
    AND actor_id IS NOT DISTINCT FROM app.user_id()
    AND created_on = now()
  );
COMMENT ON POLICY hdc_audit_log_actor_insert ON hdc_audit_log IS 'Запись журнала делают клиент, сотрудник, система и AI-сотрудник, только от своего имени и текущим временем. Посетитель (public) и запрос без актора не пишут';

COMMENT ON POLICY hdr_product_modules_actor_select ON hdr_product_modules IS 'Справочник модулей читает любой актор: клиент, сотрудник, система, AI-сотрудник и посетитель (public, решение 0188). Данных клиентов в нём нет';

-- ---------------------------------------------------------------------------
-- Очередь индекса поиска: вставку разрешает политика "от любого актора" (0088), у неё нет условия на актора вовсе.
-- Посетитель не меняет исходных таблиц, поэтому и строк очереди не пишет: второй замок закрывает ему вставку, не
-- трогая политику 0088 (права остальных акторов и каскада от владельца прежние). Нашёл тест registry.test.ts.
-- ---------------------------------------------------------------------------
CREATE POLICY hdc_search_outbox_public_insert_guard ON hdc_search_outbox AS RESTRICTIVE FOR INSERT TO hub_app, hub_auth
  WITH CHECK (app.actor_type() <> 'public');
COMMENT ON POLICY hdc_search_outbox_public_insert_guard ON hdc_search_outbox IS 'Посетитель (public) строк очереди не пишет ни при какой другой политике (веха K0, решение 0190)';
