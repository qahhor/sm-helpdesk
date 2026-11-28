-- Волна 10 (решение 0173, находка B8 независимой проверки): предел попыток рассылки и конечное состояние "доставлено
-- частично". До волны рассылка с получателем, который падает всегда, оставалась sending без предела: обход ставил её
-- раз в час, сигнал broadcast_stuck шёл без конца. Теперь задача problems.broadcast считает свои запуски
-- (attempt_count) и, когда запусков не меньше 24 и с подтверждения прошло не меньше 48 часов, переводит рассылку в
-- partial с числом недоставленных (failed_count) и записью в журнал той же транзакцией. Политики RLS не меняются:
-- ход отправки и раньше вела система по политике hdp_broadcasts_writer_update.

ALTER TABLE hdp_broadcasts ADD COLUMN attempt_count integer NOT NULL DEFAULT 0;
ALTER TABLE hdp_broadcasts ADD COLUMN failed_count integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN hdp_broadcasts.attempt_count IS 'Сколько раз задача problems.broadcast прошла список получателей (решение 0173). Предел вместе со сроком 48 часов ведёт к partial';
COMMENT ON COLUMN hdp_broadcasts.failed_count IS 'Сколько получателей не получили сообщение к переходу в partial (решение 0173). У остальных состояний 0';

ALTER TABLE hdp_broadcasts DROP CONSTRAINT hdp_broadcasts_c3;
ALTER TABLE hdp_broadcasts ADD CONSTRAINT hdp_broadcasts_c3 CHECK (status IN ('draft', 'queued', 'sending', 'done', 'partial'));
ALTER TABLE hdp_broadcasts DROP CONSTRAINT hdp_broadcasts_c8;
ALTER TABLE hdp_broadcasts ADD CONSTRAINT hdp_broadcasts_c8 CHECK (status NOT IN ('done', 'partial') OR sent_on IS NOT NULL);
ALTER TABLE hdp_broadcasts ADD CONSTRAINT hdp_broadcasts_c9 CHECK (attempt_count >= 0 AND failed_count >= 0 AND (status = 'partial') = (failed_count > 0));
COMMENT ON CONSTRAINT hdp_broadcasts_c3 ON hdp_broadcasts IS 'Статус: draft, queued, sending, done или partial (доставлено частично, решение 0173)';
COMMENT ON CONSTRAINT hdp_broadcasts_c8 ON hdp_broadcasts IS 'У законченной рассылки (done или partial) есть момент окончания отправки';
COMMENT ON CONSTRAINT hdp_broadcasts_c9 ON hdp_broadcasts IS 'Счётчики не отрицательны; недоставленные есть только у partial и у partial они есть';
COMMENT ON COLUMN hdp_broadcasts.status IS 'draft (окно подтверждения), queued (подтверждена), sending (идёт задача), done (разослано), partial (доставлено частично: предел попыток пройден, решение 0173)';
COMMENT ON COLUMN hdp_broadcasts.sent_on IS 'Когда задача разослала сообщения всем получателям (done) или перестала пытаться (partial)';

-- Триггер: счётчики ведёт задача, как и статус; из partial рассылка не выходит.
CREATE OR REPLACE FUNCTION app.hdp_broadcasts_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  progress CONSTANT text[] := ARRAY['status', 'delivered_count', 'sent_on', 'attempt_count', 'failed_count', 'created_by', 'created_on', 'modified_by', 'modified_on'];
BEGIN
  IF OLD.status <> 'draft' AND (to_jsonb(NEW) - progress) IS DISTINCT FROM (to_jsonb(OLD) - progress) THEN
    RAISE EXCEPTION 'Рассылка: подтверждённую рассылку менять нельзя' USING ERRCODE = '42501';
  END IF;
  IF NEW.author_id IS DISTINCT FROM OLD.author_id OR NEW.problem_id IS DISTINCT FROM OLD.problem_id OR NEW.kind IS DISTINCT FROM OLD.kind THEN
    RAISE EXCEPTION 'Рассылка: автор, проблема и вид не меняются' USING ERRCODE = '42501';
  END IF;
  IF OLD.status = 'partial' AND (to_jsonb(NEW) - ARRAY['modified_by', 'modified_on']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['modified_by', 'modified_on']) THEN
    RAISE EXCEPTION 'Рассылка: доставленная частично рассылка конечна' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdp_broadcasts_guard() IS 'Триггер: подтверждённая рассылка меняет только статус, счётчики и момент отправки; автор, проблема и вид не меняются; partial конечно';
