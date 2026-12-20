-- CC1.32-36. Исходная договорённость сохраняется при следующих звонках.
SET LOCAL lock_timeout = '5s';
ALTER TABLE hdt_contact_tasks
  ADD COLUMN origin_id uuid,
  ADD COLUMN action_only boolean NOT NULL DEFAULT false,
  ADD COLUMN completion text,
  ADD CONSTRAINT hdt_contact_tasks_origin_fk FOREIGN KEY (org_id, origin_id)
    REFERENCES hdt_contacts(org_id, contact_id) ON DELETE SET NULL (origin_id) NOT VALID;
COMMENT ON COLUMN hdt_contact_tasks.origin_id IS 'Первоначальный контакт по обязательству';
COMMENT ON COLUMN hdt_contact_tasks.action_only IS 'Действие без телефонного набора';
COMMENT ON COLUMN hdt_contact_tasks.completion IS 'Результат исполнения действия';
CREATE UNIQUE INDEX hdt_contact_tasks_recipient ON hdt_contact_tasks(org_id,campaign_id,person_id)
  NULLS NOT DISTINCT WHERE campaign_id IS NOT NULL;
ALTER TABLE hdt_contact_tasks DROP CONSTRAINT hdt_contact_tasks_u1;

ALTER TABLE hdh_calls ADD COLUMN cc1_media_blocked boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN hdh_calls.cc1_media_blocked IS 'Запись нельзя использовать после отказа в привязанном контакте';
CREATE FUNCTION app.cc1_stop_media() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.call_id IS NOT NULL AND NEW.answers->>'recording' IN ('denied','none') THEN
    UPDATE public.hdh_calls SET cc1_media_blocked=true
      WHERE call_id=NEW.call_id AND org_id=NEW.org_id AND NOT cc1_media_blocked;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER t_cc1_stop_media AFTER INSERT OR UPDATE OF answers, call_id ON hdt_contacts
  FOR EACH ROW EXECUTE FUNCTION app.cc1_stop_media();
COMMENT ON FUNCTION app.cc1_stop_media() IS 'Отказ закрывает доступ к записи и расшифровке того же звонка';

CREATE OR REPLACE FUNCTION app.hdh_calls_staff_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF OLD.cc1_media_blocked AND NOT NEW.cc1_media_blocked THEN
    RAISE EXCEPTION 'запрет использования записи не снимается' USING ERRCODE = '42501';
  END IF;
  IF NEW.cc1_media_blocked IS DISTINCT FROM OLD.cc1_media_blocked AND app.actor_type() = 'staff' THEN
    IF pg_trigger_depth() < 2 OR
       (to_jsonb(NEW)-ARRAY['cc1_media_blocked','modified_on','modified_by']) IS DISTINCT FROM
       (to_jsonb(OLD)-ARRAY['cc1_media_blocked','modified_on','modified_by']) THEN
      RAISE EXCEPTION 'отдельная операция запрета записи' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF app.actor_type() <> 'staff' THEN
    IF (NEW.user_id, NEW.org_id) IS DISTINCT FROM (OLD.user_id, OLD.org_id) THEN
      NEW.identity_checked_on := NULL;
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.call_id, NEW.account_id, NEW.external_call_id, NEW.direction, NEW.client_number, NEW.extension, NEW.staff_user_id,
      NEW.status, NEW.started_on, NEW.answered_on, NEW.ended_on, NEW.duration_s)
     IS DISTINCT FROM
     (OLD.call_id, OLD.account_id, OLD.external_call_id, OLD.direction, OLD.client_number, OLD.extension, OLD.staff_user_id,
      OLD.status, OLD.started_on, OLD.answered_on, OLD.ended_on, OLD.duration_s) THEN
    RAISE EXCEPTION 'сотрудник не меняет данные АТС' USING ERRCODE = '42501';
  END IF;
  IF (NEW.user_id, NEW.org_id, NEW.identity_checked_on)
     IS DISTINCT FROM (OLD.user_id, OLD.org_id, OLD.identity_checked_on) THEN
    -- Отдельное действие. Разбор, итог и автор разбора остаются как были.
    IF NOT coalesce(app.staff_role() IN ('care','admin'), false)
       OR NEW.identity_checked_on IS NULL OR NEW.identity_checked_on IS NOT DISTINCT FROM OLD.identity_checked_on
       OR OLD.status NOT IN ('ended','missed') OR OLD.client_number IS NULL OR OLD.outcome = 'not_client'
       OR (NEW.ticket_id, NEW.summary, NEW.outcome, NEW.bound_by, NEW.bound_on)
          IS DISTINCT FROM (OLD.ticket_id, OLD.summary, OLD.outcome, OLD.bound_by, OLD.bound_on)
       OR (OLD.org_id IS NOT NULL AND NEW.org_id IS DISTINCT FROM OLD.org_id)
       OR (OLD.org_id IS NULL AND (OLD.ticket_id IS NULL OR OLD.user_id IS NOT NULL))
       OR (OLD.ticket_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM hdt_tickets WHERE ticket_id = OLD.ticket_id AND org_id = NEW.org_id
       ))
       OR NOT EXISTS (
         SELECT 1 FROM hdu_memberships m JOIN hdu_organizations o ON o.org_id = m.org_id
          WHERE m.org_id = NEW.org_id AND m.user_id = NEW.user_id AND m.state = 'active'
            AND o.kind = 'client' AND o.state = 'active'
       ) THEN
      RAISE EXCEPTION 'недопустимое изменение собеседника' USING ERRCODE = '42501';
    END IF;
    NEW.identity_checked_on := clock_timestamp();
  ELSIF NEW.bound_by::text IS DISTINCT FROM app.user_id()::text THEN
    RAISE EXCEPTION 'разбор звонка записывается на того, кто его сделал' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdh_calls_staff_guard() IS 'Разбор от своего имени или отдельная проверка собеседника в той же организации';
