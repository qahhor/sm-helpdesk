SET LOCAL lock_timeout = '5s';

-- Обработчику релизов нужны связи с дополнительными модулями статьи, включая связи с конкретным экраном.
CREATE POLICY hdk_context_links_release_review ON hdk_context_links FOR SELECT TO hub_app
  USING (app.actor_type() = 'system' AND EXISTS (
    SELECT 1 FROM hdk_releases r JOIN hdr_product_modules m ON m.code = hdk_context_links.module_code
    WHERE r.release_id::text = current_setting('app.release_review_id', true) AND r.status = 'published'
      AND (m.module_id = ANY(r.module_ids) OR EXISTS (
        SELECT 1 FROM hdk_release_items i WHERE i.release_id = r.release_id AND i.module_id = m.module_id))
  ));

CREATE TABLE hdk_release_review_queue (
  release_id uuid NOT NULL,
  CONSTRAINT hdk_release_review_queue_pk PRIMARY KEY (release_id),
  CONSTRAINT hdk_release_review_queue_f1 FOREIGN KEY (release_id) REFERENCES hdk_releases(release_id)
);
COMMENT ON TABLE hdk_release_review_queue IS 'Опубликованные релизы, для которых ещё нужно проверить статьи затронутых модулей';
COMMENT ON COLUMN hdk_release_review_queue.release_id IS 'Релиз. Уходит из очереди в транзакции создания задач проверки';
ALTER TABLE hdk_release_review_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_release_review_queue FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_release_review_queue_staff_insert ON hdk_release_review_queue FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('product','admin')
    AND EXISTS (SELECT 1 FROM hdk_releases r WHERE r.release_id = hdk_release_review_queue.release_id AND r.status = 'published'));
CREATE POLICY hdk_release_review_queue_system_read ON hdk_release_review_queue FOR SELECT TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_release_review_queue_system_delete ON hdk_release_review_queue FOR DELETE TO hub_app USING (app.actor_type() = 'system');
CREATE POLICY hdk_release_review_queue_owner_read ON hdk_release_review_queue FOR SELECT TO hub_owner USING (true);
GRANT SELECT, INSERT, DELETE ON hdk_release_review_queue TO hub_app;
