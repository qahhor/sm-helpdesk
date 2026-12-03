-- K7. Очередь запросов на выгрузку статьи или раздела базы знаний.
SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_exports (
  export_id uuid NOT NULL DEFAULT uuidv7(),
  requested_by text NOT NULL DEFAULT app.user_id(),
  actor_kind text NOT NULL DEFAULT app.actor_type(),
  org_id uuid DEFAULT app.org_id(),
  target text NOT NULL,
  target_number bigint NOT NULL,
  locale text NOT NULL,
  format text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  storage_key text,
  expires_at timestamptz,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_exports_pk PRIMARY KEY (export_id),
  CONSTRAINT hdk_exports_c1 CHECK (actor_kind IN ('staff', 'client') AND (actor_kind = 'client') = (org_id IS NOT NULL)),
  CONSTRAINT hdk_exports_c2 CHECK ((status = 'ready') = (storage_key IS NOT NULL) AND (status <> 'ready' OR expires_at IS NOT NULL)),
  CONSTRAINT hdk_exports_c3 CHECK (target IN ('article', 'section') AND target_number > 0),
  CONSTRAINT hdk_exports_c4 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_exports_c5 CHECK (format IN ('pdf', 'docx', 'markdown')),
  CONSTRAINT hdk_exports_c6 CHECK (status IN ('queued', 'running', 'ready', 'failed', 'expired'))
);

COMMENT ON TABLE hdk_exports IS 'Очередь выгрузки справки. Запрос принадлежит сотруднику или клиенту в выбранной организации';
COMMENT ON COLUMN hdk_exports.export_id IS 'Идентификатор задания';
COMMENT ON COLUMN hdk_exports.requested_by IS 'Пользователь, запросивший файл';
COMMENT ON COLUMN hdk_exports.actor_kind IS 'Вид актора запроса';
COMMENT ON COLUMN hdk_exports.org_id IS 'Организация клиентской сессии';
COMMENT ON COLUMN hdk_exports.target IS 'Статья или раздел';
COMMENT ON COLUMN hdk_exports.target_number IS 'Номер статьи или раздела';
COMMENT ON COLUMN hdk_exports.locale IS 'Язык, выбранный читателем';
COMMENT ON COLUMN hdk_exports.format IS 'Формат файла';
COMMENT ON COLUMN hdk_exports.status IS 'Состояние обработки задания';
COMMENT ON COLUMN hdk_exports.storage_key IS 'Ключ готового файла в закрытом хранилище';
COMMENT ON COLUMN hdk_exports.expires_at IS 'Когда заканчивается доступ к готовому файлу';
COMMENT ON COLUMN hdk_exports.created_by IS 'Кто создал запись';
COMMENT ON COLUMN hdk_exports.created_on IS 'Время постановки в очередь';
COMMENT ON COLUMN hdk_exports.modified_by IS 'Кто изменил запись';
COMMENT ON COLUMN hdk_exports.modified_on IS 'Время последнего изменения';

CREATE INDEX hdk_exports_i1 ON hdk_exports (created_on, export_id) WHERE status = 'queued';
CREATE TRIGGER t_hdk_exports_stamp BEFORE INSERT OR UPDATE ON hdk_exports FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdk_exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_exports FORCE ROW LEVEL SECURITY;

CREATE POLICY hdk_exports_reader ON hdk_exports FOR SELECT TO hub_app USING (
  (actor_kind = app.actor_type() AND requested_by = app.user_id() AND org_id IS NOT DISTINCT FROM app.org_id())
  OR (app.actor_type() = 'staff' AND app.staff_role() = 'admin')
);
CREATE POLICY hdk_exports_request ON hdk_exports FOR INSERT TO hub_app WITH CHECK (
  actor_kind = app.actor_type() AND requested_by = app.user_id() AND org_id IS NOT DISTINCT FROM app.org_id()
  AND status = 'queued' AND (
    (target = 'article' AND EXISTS (SELECT 1 FROM hdk_published p WHERE p.article_number = target_number AND p.type IN ('solution', 'instruction', 'faq', 'release_note')))
    OR (target = 'section' AND EXISTS (SELECT 1 FROM hdk_sections s WHERE s.number = target_number))
  )
);
COMMENT ON POLICY hdk_exports_reader ON hdk_exports IS 'Запросивший в своём контексте и администратор видят запись';
COMMENT ON POLICY hdk_exports_request ON hdk_exports IS 'Человек с доступом к цели ставит задание только от себя';
GRANT SELECT ON hdk_exports TO hub_app;
GRANT INSERT (target, target_number, locale, format) ON hdk_exports TO hub_app;
