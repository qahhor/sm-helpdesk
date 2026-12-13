-- MR10 (решение 0505): снимок имени автора в комментариях к идеям заменяется при обезличивании учётной записи.
-- Раньше триггер не давал менять его никому (решение 0162 п.2), и настоящее имя оставалось видно клиентам всех
-- организаций. Теперь менять может только система и только на нынешнее обезличенное имя учётной записи.
CREATE OR REPLACE FUNCTION app.hdi_comments_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  actor CONSTANT text := app.actor_type();
  author_cols CONSTANT text[] := ARRAY['body', 'status', 'created_by', 'created_on', 'modified_by', 'modified_on'];
  moderator_cols CONSTANT text[] := ARRAY['status', 'hide_reason', 'hidden_by', 'created_by', 'created_on', 'modified_by', 'modified_on'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF actor IN ('client', 'staff') THEN
      IF NEW.hidden_by IS NOT NULL OR NEW.hide_reason IS NOT NULL OR NEW.status = 'hidden' OR NEW.is_official <> (actor = 'staff')
         OR (actor = 'staff' AND NEW.status <> 'published') THEN
        RAISE EXCEPTION 'Комментарий: клиент пишет комментарий, сотрудник ответ Smartup, остальное нельзя' USING ERRCODE = '42501';
      END IF;
      IF NEW.author_name IS DISTINCT FROM (SELECT p.name FROM hdu_user_profiles p WHERE p.user_id = NEW.author_id) THEN
        RAISE EXCEPTION 'Комментарий: имя автора берётся из его профиля, другое нельзя' USING ERRCODE = '42501';
      END IF;
    ELSIF actor NOT IN ('system', 'none') THEN
      RAISE EXCEPTION 'Комментарий: писать нельзя' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.idea_id IS DISTINCT FROM OLD.idea_id OR NEW.author_id IS DISTINCT FROM OLD.author_id OR NEW.org_id IS DISTINCT FROM OLD.org_id
     OR NEW.is_official IS DISTINCT FROM OLD.is_official THEN
    RAISE EXCEPTION 'Комментарий: идея, автор и вид не меняются, нельзя' USING ERRCODE = '42501';
  END IF;
  -- Снимок имени меняет только система на обезличенное имя учётной записи (MR10, решение 0505).
  IF NEW.author_name IS DISTINCT FROM OLD.author_name AND NOT (
       actor = 'system' AND NEW.author_name ~ '^#[0-9a-f]{8}$'
       AND NEW.author_name = (SELECT p.name FROM hdu_user_profiles p WHERE p.user_id = NEW.author_id)
       AND NOT EXISTS (SELECT 1 FROM hdu_memberships m WHERE m.user_id = NEW.author_id AND m.state = 'active')) THEN
    RAISE EXCEPTION 'Комментарий: имя автора меняется только при обезличивании учётной записи' USING ERRCODE = '42501';
  END IF;
  IF actor IN ('system', 'none') THEN
    RETURN NEW;
  END IF;
  IF actor = 'staff' AND app.ideas_can_moderate() AND (to_jsonb(NEW) - moderator_cols) = (to_jsonb(OLD) - moderator_cols) THEN
    IF NEW.status = 'hidden' AND OLD.status <> 'hidden' THEN
      NEW.hidden_by := app.user_uuid();
    ELSIF NEW.status <> 'hidden' THEN
      NEW.hidden_by := NULL;
      NEW.hide_reason := NULL;
    END IF;
    RETURN NEW;
  END IF;
  -- Свой комментарий на проверке автор сам не публикует: это делает модератор.
  IF OLD.author_id = app.user_uuid() AND OLD.status <> 'hidden' AND NEW.status IN ('published', 'pending') AND (actor = 'client' OR NEW.status = 'published')
     AND NOT (OLD.status = 'pending' AND NEW.status = 'published')
     AND (to_jsonb(NEW) - author_cols) = (to_jsonb(OLD) - author_cols) AND OLD.created_on > now() - interval '15 minutes' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Комментарий: менять этот комментарий нельзя (чужой, скрытый или прошло 15 минут)' USING ERRCODE = '42501';
END
$$;
COMMENT ON FUNCTION app.hdi_comments_guard() IS 'Триггер: кто что пишет и меняет в комментариях идей (план M7, решение 8; имя при обезличивании, решение 0505)';
