SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_exports
  ADD COLUMN attempt integer NOT NULL DEFAULT 0,
  ADD COLUMN lease_id uuid,
  ADD COLUMN lease_until timestamptz,
  ADD COLUMN next_attempt_on timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN manifest_hash text,
  ADD COLUMN article_numbers bigint[],
  ADD CONSTRAINT hdk_exports_c7 CHECK ((status = 'running') = (lease_id IS NOT NULL) AND (lease_id IS NULL) = (lease_until IS NULL)),
  ADD CONSTRAINT hdk_exports_c8 CHECK (attempt >= 0 AND (manifest_hash IS NULL OR manifest_hash ~ '^[a-f0-9]{64}$'));
COMMENT ON COLUMN hdk_exports.attempt IS 'Число начатых попыток';
COMMENT ON COLUMN hdk_exports.lease_id IS 'Право завершить конкретную попытку';
COMMENT ON COLUMN hdk_exports.lease_until IS 'Когда другой обработчик может подобрать прерванную задачу';
COMMENT ON COLUMN hdk_exports.next_attempt_on IS 'Когда можно повторить обработку после временного сбоя';
COMMENT ON COLUMN hdk_exports.manifest_hash IS 'Контрольная сумма состава разрешённых опубликованных материалов и изображений';
COMMENT ON COLUMN hdk_exports.article_numbers IS 'Статьи готового файла для повторной проверки прав, новые статьи раздела не меняют старую выгрузку';
CREATE INDEX hdk_exports_i2 ON hdk_exports (expires_at) WHERE status = 'ready';
CREATE INDEX hdk_exports_i3 ON hdk_exports (lease_until) WHERE status = 'running';

CREATE POLICY hdk_exports_system_select ON hdk_exports FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_exports_system_update ON hdk_exports FOR UPDATE TO hub_app USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
GRANT UPDATE (status, attempt, lease_id, lease_until, next_attempt_on, manifest_hash, article_numbers, storage_key, expires_at) ON hdk_exports TO hub_app;
