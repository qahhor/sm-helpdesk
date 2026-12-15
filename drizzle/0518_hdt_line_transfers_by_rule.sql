-- HDT1 часть Б, пункт Б5 (FR-LINE-06, решение 0552; отдельное согласие владельца на политику 15.12.2026): смена линии
-- правилом пишет строку передачи, как сотрудник. Раньше правило меняло очередь без строки: у такого обращения не было
-- срока "взять в работу", отметки "взято" и записи в отчёте по передачам. У передачи правилом нет автора: by_user пуст
-- только при reason_code = 'rule'. Записывает её только системный актор, новой узкой политикой на вставку; прежние
-- политики не меняются. Срок "взять в работу" обязателен, как у передачи сотрудником, кроме передачи на первую линию.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdt_ticket_line_transfers ALTER COLUMN by_user DROP NOT NULL;
COMMENT ON COLUMN hdt_ticket_line_transfers.by_user IS 'Кто передал или вернул; пусто только у передачи правилом (reason_code = rule)';

ALTER TABLE hdt_ticket_line_transfers DROP CONSTRAINT hdt_ticket_line_transfers_c2;
ALTER TABLE hdt_ticket_line_transfers ADD CONSTRAINT hdt_ticket_line_transfers_c2 CHECK (
    (reason_code = 'rule' AND by_user IS NULL AND (to_line = 'l1' OR pickup_due_on IS NOT NULL))
    OR (by_user IS NOT NULL AND (
        (to_line = 'l1' AND explanation IS NOT NULL AND char_length(explanation) BETWEEN 1 AND 2000)
        OR (to_line = 'sales' AND explanation IS NOT NULL AND char_length(explanation) BETWEEN 1 AND 2000 AND pickup_due_on IS NOT NULL)
        OR (to_line NOT IN ('l1', 'sales')
            AND reason_code IN ('needs_client_data', 'suspected_bug', 'client_configuration', 'data_fix', 'not_in_playbook', 'other')
            AND char_length(checked) BETWEEN 1 AND 2000 AND char_length(needed) BETWEEN 1 AND 2000 AND pickup_due_on IS NOT NULL)))
  ) NOT VALID;
COMMENT ON COLUMN hdt_ticket_line_transfers.reason_code IS 'Причина передачи на вторую линию из списка (решение 3 плана M3); rule: передача правилом (решение 0552)';

CREATE OR REPLACE FUNCTION app.hdt_line_transfers_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF app.actor_type() = 'none' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF app.actor_type() = 'system' THEN
      IF NEW.by_user IS NOT NULL OR NEW.reason_code IS DISTINCT FROM 'rule' OR NEW.picked_up_on IS NOT NULL THEN
        RAISE EXCEPTION 'Передача: система пишет только передачу правилом без автора' USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.by_user IS DISTINCT FROM app.user_uuid() OR NEW.picked_up_on IS NOT NULL OR NEW.reason_code IS NOT DISTINCT FROM 'rule' THEN
      RAISE EXCEPTION 'Передача: автор передачи только текущий сотрудник, отметка "взято" ставится позже' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['picked_up_on', 'picked_up_by', 'modified_by', 'modified_on'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['picked_up_on', 'picked_up_by', 'modified_by', 'modified_on'])
     OR OLD.picked_up_on IS NOT NULL OR NEW.picked_up_by IS DISTINCT FROM app.user_uuid() THEN
    RAISE EXCEPTION 'Передача: записку не меняют, отметку "взято" ставит один раз взявший сотрудник' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdt_line_transfers_guard() IS
  'Триггер: передачу записывает текущий сотрудник или система (только правилом, без автора), затем меняется только отметка "взято в работу", один раз';

CREATE POLICY hdt_ticket_line_transfers_system_insert ON hdt_ticket_line_transfers FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'system' AND reason_code = 'rule' AND by_user IS NULL);
COMMENT ON POLICY hdt_ticket_line_transfers_system_insert ON hdt_ticket_line_transfers IS
  'Передачу правилом (reason_code = rule, без автора) записывает только система (решение 0552)';
