-- CC1. Назначения и напоминания об обзвоне. Старым задачам не приписываем время назначения и язык.
SET LOCAL lock_timeout = '5s';
ALTER TABLE hdt_contact_tasks
  ADD COLUMN contact_language text,
  ADD COLUMN warning_minutes integer NOT NULL DEFAULT 0,
  ADD COLUMN warned_on timestamptz,
  ADD COLUMN assigned_on timestamptz,
  ADD CONSTRAINT hdt_contact_tasks_warning_range CHECK (warning_minutes BETWEEN 0 AND 10080),
  ADD CONSTRAINT hdt_contact_tasks_language CHECK (contact_language IN ('ru','uz','en'));
COMMENT ON COLUMN hdt_contact_tasks.contact_language IS 'Язык общения из задания или кампании';
COMMENT ON COLUMN hdt_contact_tasks.warning_minutes IS 'Предупреждение до срока в минутах, 0 отключает';
COMMENT ON COLUMN hdt_contact_tasks.warned_on IS 'Предупреждение отправлено текущему исполнителю';
COMMENT ON COLUMN hdt_contact_tasks.assigned_on IS 'Момент назначения текущему исполнителю';
CREATE FUNCTION app.cc1_assignment() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='INSERT' OR OLD.owner_id IS DISTINCT FROM NEW.owner_id THEN
    NEW.assigned_on := CASE WHEN NEW.owner_id IS NOT NULL THEN clock_timestamp() END;
  END IF;
  IF TG_OP='INSERT' OR OLD.owner_id IS DISTINCT FROM NEW.owner_id OR OLD.due_on IS DISTINCT FROM NEW.due_on THEN
    NEW.warned_on := NULL;
    NEW.reminded_on := NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER t_hdt_contact_tasks_assignment BEFORE INSERT OR UPDATE OF owner_id,due_on ON hdt_contact_tasks
  FOR EACH ROW EXECUTE FUNCTION app.cc1_assignment();
CREATE INDEX hdt_contact_tasks_i6 ON hdt_contact_tasks(owner_id,assigned_on DESC) WHERE assigned_on IS NOT NULL;
