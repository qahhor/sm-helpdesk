SET LOCAL lock_timeout = '5s';
ALTER TABLE hdt_contact_tasks VALIDATE CONSTRAINT hdt_contact_tasks_origin_fk;
ALTER TABLE hdt_contact_refusals ADD COLUMN scope text NOT NULL DEFAULT 'goal', ADD COLUMN target uuid, ADD COLUMN number_key text;
COMMENT ON COLUMN hdt_contact_refusals.number_key IS 'Обособленная для организации метка номера без открытого телефона';
COMMENT ON COLUMN hdt_contact_refusals.scope IS 'Цель, все звонки, адресат, номер или кампания';
COMMENT ON COLUMN hdt_contact_refusals.target IS 'Адресат или кампания в пределах организации';
CREATE UNIQUE INDEX hdt_contact_refusals_active ON hdt_contact_refusals
  (org_id,scope,(case when scope='goal' then goal end),(case when scope<>'number' then target end),number_key) NULLS NOT DISTINCT WHERE released_on IS NULL;
DROP INDEX hdt_contact_refusals_u1;

-- Сохраняем уже зафиксированные отказы, поступившие до установки триггера.
UPDATE hdh_calls AS c SET cc1_media_blocked = true
FROM hdt_contacts AS t
WHERE t.call_id = c.call_id AND t.org_id = c.org_id
  AND t.answers->>'recording' IN ('denied', 'none') AND NOT c.cc1_media_blocked;
