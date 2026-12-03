SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_release_reads (
  release_id uuid NOT NULL REFERENCES hdk_releases ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth."user" ON DELETE CASCADE,
  CONSTRAINT hdk_release_reads_pk PRIMARY KEY (user_id, release_id)
);
COMMENT ON TABLE hdk_release_reads IS 'Прочитанные клиентом версии Smartup (KB-51)';
COMMENT ON COLUMN hdk_release_reads.user_id IS 'Пользователь, который открыл выпуск';
COMMENT ON COLUMN hdk_release_reads.release_id IS 'Видимый пользователю опубликованный выпуск';
ALTER TABLE hdk_release_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_release_reads FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_release_reads_client_select ON hdk_release_reads FOR SELECT TO hub_app USING (
  app.actor_type() = 'client' AND user_id = app.user_uuid()
  AND EXISTS (SELECT 1 FROM hdk_releases r WHERE r.release_id = hdk_release_reads.release_id AND r.status = 'published')
);
CREATE POLICY hdk_release_reads_client_insert ON hdk_release_reads FOR INSERT TO hub_app WITH CHECK (
  app.actor_type() = 'client' AND user_id = app.user_uuid()
  AND EXISTS (SELECT 1 FROM hdk_releases r WHERE r.release_id = hdk_release_reads.release_id AND r.status = 'published')
);
GRANT SELECT, INSERT ON hdk_release_reads TO hub_app;

CREATE TABLE hdk_release_subscriptions (
  user_id uuid NOT NULL REFERENCES auth."user" ON DELETE CASCADE,
  CONSTRAINT hdk_release_subscriptions_pk PRIMARY KEY (user_id)
);
COMMENT ON TABLE hdk_release_subscriptions IS 'Подписки клиентов на письма о выпусках Smartup (KB-52)';
COMMENT ON COLUMN hdk_release_subscriptions.user_id IS 'Пользователь, который подписался на письма';
ALTER TABLE hdk_release_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_release_subscriptions FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_release_subscriptions_client_select ON hdk_release_subscriptions FOR SELECT TO hub_app
  USING (app.actor_type() = 'client' AND user_id = app.user_uuid());
CREATE POLICY hdk_release_subscriptions_client_insert ON hdk_release_subscriptions FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'client' AND user_id = app.user_uuid());
CREATE POLICY hdk_release_subscriptions_client_delete ON hdk_release_subscriptions FOR DELETE TO hub_app
  USING (app.actor_type() = 'client' AND user_id = app.user_uuid());
CREATE POLICY hdk_release_subscriptions_sender_select ON hdk_release_subscriptions FOR SELECT TO hub_app
  USING (app.can_edit_releases() OR app.actor_type() = 'system');
GRANT SELECT, INSERT, DELETE ON hdk_release_subscriptions TO hub_app;
