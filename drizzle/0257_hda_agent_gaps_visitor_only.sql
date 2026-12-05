-- Веха K8, часть 2а, независимая проверка (решение 0259, уточнение 11; ТЗ 14.3). Темы пробелов из обращений, из
-- подсказки в форме обращения и из поиска вошедших клиентов собираются без организации: отличить организацию с
-- выключенной AI-обработкой нельзя, а в заголовке обращения бывают названия организаций и имена. Такие темы AI-сотруднику
-- не уходят. hdk_gaps.agent_visible ставит ночная задача kb.gaps: истина, только если все появления темы за окно это
-- поиск посетителя открытой справки (вид спрашивающего public). Представление hda_agent_gaps отдаёт только такие темы.
-- Номер статьи темы представление отдаёт, только если у статьи есть опубликованная копия в пространстве, открытом агенту.
-- Сотрудник признак не меняет (триггер). Права только сужаются.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_gaps ADD COLUMN agent_visible boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN hdk_gaps.agent_visible IS 'Тему видит AI-сотрудник (list_kb_gaps): все появления темы за окно это поиск посетителя открытой справки. Темы из обращений, подсказки и поиска клиентов не видит (ТЗ 14.3, решение 0259). Ставит ночная задача';

CREATE OR REPLACE FUNCTION app.hdk_gaps_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.gap_id IS DISTINCT FROM OLD.gap_id OR NEW.source IS DISTINCT FROM OLD.source OR NEW.topic_key IS DISTINCT FROM OLD.topic_key
    OR NEW.module_id IS DISTINCT FROM OLD.module_id THEN
    RAISE EXCEPTION 'Пробел в знаниях: источник, ключ темы и модуль не меняются' USING ERRCODE = '42501';
  END IF;
  -- Сотрудник меняет только состояние и статью темы; тему, счёт, примеры, дату и видимость агенту пересчитывает система.
  IF app.actor_type() = 'staff' AND (NEW.topic IS DISTINCT FROM OLD.topic OR NEW.locale IS DISTINCT FROM OLD.locale OR NEW.examples IS DISTINCT FROM OLD.examples
    OR NEW.count IS DISTINCT FROM OLD.count OR NEW.last_seen_on IS DISTINCT FROM OLD.last_seen_on OR NEW.agent_visible IS DISTINCT FROM OLD.agent_visible) THEN
    RAISE EXCEPTION 'Пробел в знаниях: сотрудник меняет только состояние и статью темы' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE VIEW hda_agent_gaps WITH (security_barrier = true) AS
SELECT g.gap_id, g.module_id, g.topic, g.source, g.locale, g.count, g.last_seen_on, g.status,
       (SELECT a.number FROM hdk_articles a
         WHERE a.article_id = g.article_id AND a.space_id = ANY ((SELECT app.agent_kb_spaces())::uuid[])
           AND EXISTS (SELECT 1 FROM hdk_published p WHERE p.article_id = a.article_id)) AS article_number
  FROM hdk_gaps g
 WHERE app.actor_type() = 'agent'
   AND app.agent_token_active()
   AND app.agent_ticket_id() IS NULL
   AND g.agent_visible
   AND g.status IN ('open', 'planned');
COMMENT ON VIEW hda_agent_gaps IS 'Пробелы в знаниях для AI-сотрудника (KB-56): открытые и запланированные темы только из поиска посетителей открытой справки (agent_visible), модуль, источник, число и дата последнего случая. Примеров запросов нет (решение 0259). Номер статьи темы только у опубликованной статьи пространства, открытого агенту. Токену запуска пусто';
