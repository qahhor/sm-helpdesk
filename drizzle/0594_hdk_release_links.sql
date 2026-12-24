-- UX9, p105. Только внутренние ссылки, отдельно от публикуемых пунктов. Решение 0638.
SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_release_links (
  link_id uuid NOT NULL DEFAULT uuidv7(),
  release_id uuid NOT NULL,
  dev_task_id uuid,
  ticket_id uuid,
  CONSTRAINT hdk_release_links_pk PRIMARY KEY (link_id),
  CONSTRAINT hdk_release_links_f1 FOREIGN KEY (release_id) REFERENCES hdk_releases(release_id) ON DELETE CASCADE,
  CONSTRAINT hdk_release_links_f2 FOREIGN KEY (dev_task_id) REFERENCES hdw_dev_tasks(dev_task_id) ON DELETE CASCADE,
  CONSTRAINT hdk_release_links_f3 FOREIGN KEY (ticket_id) REFERENCES hdt_tickets(ticket_id) ON DELETE CASCADE,
  CONSTRAINT hdk_release_links_c1 CHECK (num_nonnulls(dev_task_id, ticket_id) = 1),
  CONSTRAINT hdk_release_links_u1 UNIQUE (release_id, dev_task_id),
  CONSTRAINT hdk_release_links_u2 UNIQUE (release_id, ticket_id)
);
CREATE INDEX hdk_release_links_i1 ON hdk_release_links(dev_task_id) WHERE dev_task_id IS NOT NULL;
CREATE INDEX hdk_release_links_i2 ON hdk_release_links(ticket_id) WHERE ticket_id IS NOT NULL;

ALTER TABLE hdk_release_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_release_links FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, DELETE ON hdk_release_links TO hub_app;
CREATE POLICY hdk_release_links_editor_select ON hdk_release_links FOR SELECT TO hub_app
  USING (app.can_edit_releases() AND (
    EXISTS (SELECT FROM hdw_dev_tasks d WHERE d.dev_task_id=hdk_release_links.dev_task_id) OR
    EXISTS (SELECT FROM hdt_tickets t WHERE t.ticket_id=hdk_release_links.ticket_id)
  ));
CREATE POLICY hdk_release_links_editor_insert ON hdk_release_links FOR INSERT TO hub_app
  WITH CHECK (app.can_edit_releases()
    AND EXISTS (SELECT FROM hdk_releases r WHERE r.release_id=hdk_release_links.release_id AND r.status='draft')
    AND (EXISTS (SELECT FROM hdw_dev_tasks d WHERE d.dev_task_id=hdk_release_links.dev_task_id) OR
         EXISTS (SELECT FROM hdt_tickets t WHERE t.ticket_id=hdk_release_links.ticket_id)));
CREATE POLICY hdk_release_links_editor_delete ON hdk_release_links FOR DELETE TO hub_app
  USING (app.can_edit_releases()
    AND EXISTS (SELECT FROM hdk_releases r WHERE r.release_id=hdk_release_links.release_id AND r.status='draft')
    AND (EXISTS (SELECT FROM hdw_dev_tasks d WHERE d.dev_task_id=hdk_release_links.dev_task_id) OR
         EXISTS (SELECT FROM hdt_tickets t WHERE t.ticket_id=hdk_release_links.ticket_id)));

COMMENT ON TABLE hdk_release_links IS 'Внутренние связи релиза с задачами разработки и обращениями';
COMMENT ON COLUMN hdk_release_links.link_id IS 'Идентификатор связи';
COMMENT ON COLUMN hdk_release_links.release_id IS 'Релиз Smartup';
COMMENT ON COLUMN hdk_release_links.dev_task_id IS 'Задача разработки, если выбрана задача';
COMMENT ON COLUMN hdk_release_links.ticket_id IS 'Обращение, если выбрано обращение';
