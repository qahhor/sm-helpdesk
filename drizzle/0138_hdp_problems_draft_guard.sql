-- Защита признака и итога черновика проблемы в базе (FR-MET-11; план W9, задача 3; находка B5 проверки волны,
-- 28.11.2026). Миграция 0135 добавила is_agent_draft и draft_outcome, но политики hdp_problems_writer_insert и
-- hdp_problems_writer_update и триггер app.hdp_problems_guard() пускают agent_l2, care и admin менять любые колонки
-- активной проблемы: показатель блока "AI-сотрудник" держался только на коде. Теперь правило в отдельном триггере, как
-- у отметки "ответ уже был в знаниях" (t_hdt_tickets_knowledge_guard, 0137). Политики RLS не меняются.
-- Без актора (миграции, начальная настройка, суперпользователь в тестах) правило не действует, как в
-- app.hdp_problems_guard().

CREATE FUNCTION app.hdp_problems_draft_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF app.actor_type() = 'none' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- Признак ставит только AI-сотрудник (createProblemDraftFromAgentTx); итога у новой проблемы нет.
    IF NEW.is_agent_draft AND app.actor_type() <> 'agent' THEN
      RAISE EXCEPTION 'Проблема: признак черновика AI-сотрудника ставит только AI-сотрудник' USING ERRCODE = '42501';
    END IF;
    IF NEW.draft_outcome IS NOT NULL THEN
      RAISE EXCEPTION 'Проблема: итог черновика при создании задать нельзя' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.is_agent_draft IS DISTINCT FROM OLD.is_agent_draft THEN
    RAISE EXCEPTION 'Проблема: признак черновика AI-сотрудника не меняется' USING ERRCODE = '42501';
  END IF;
  -- Итог ставится один раз, выходом из черновика: принятие (investigating, accepted) или отклонение (closed, rejected).
  IF NEW.draft_outcome IS DISTINCT FROM OLD.draft_outcome AND NOT (
    OLD.status = 'draft' AND OLD.draft_outcome IS NULL AND (
      (NEW.status = 'investigating' AND NEW.draft_outcome = 'accepted')
      OR (NEW.status = 'closed' AND NEW.draft_outcome = 'rejected'))) THEN
    RAISE EXCEPTION 'Проблема: итог черновика ставится только принятием или отклонением черновика и потом не меняется' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdp_problems_draft_guard() IS
  'Триггер: признак черновика AI-сотрудника ставит только AI-сотрудник при создании и он не меняется; итог черновика ставится один раз принятием или отклонением черновика';

CREATE TRIGGER t_hdp_problems_draft_guard
  BEFORE INSERT OR UPDATE ON hdp_problems
  FOR EACH ROW EXECUTE FUNCTION app.hdp_problems_draft_guard();
COMMENT ON TRIGGER t_hdp_problems_draft_guard ON hdp_problems IS 'Проверка признака и итога черновика проблемы (FR-MET-11)';
