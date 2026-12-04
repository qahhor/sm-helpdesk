-- K7. Журнал импорта базы знаний (KB-29, KB-57, SK8).
SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_import_runs (
  run_id uuid DEFAULT uuidv7(),
  space_id uuid NOT NULL,
  source text NOT NULL,
  locale text NOT NULL,
  started_by text NOT NULL DEFAULT app.user_id(),
  status text NOT NULL DEFAULT 'queued',
  counts jsonb NOT NULL DEFAULT '{"created":0,"skipped":0,"failed":0}',
  filename text,
  upload bytea,
  urls jsonb,
  media_refs jsonb NOT NULL DEFAULT '{}',
  lease_id uuid,
  lease_until timestamptz,
  created_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_import_runs_pk PRIMARY KEY (run_id),
  CONSTRAINT hdk_import_runs_f1 FOREIGN KEY (space_id) REFERENCES hdk_spaces (space_id),
  CONSTRAINT hdk_import_runs_c1 CHECK (source IN ('notion', 'markdown', 'docx', 'site')),
  CONSTRAINT hdk_import_runs_c2 CHECK (locale IN ('ru', 'uz', 'en')),
  CONSTRAINT hdk_import_runs_c3 CHECK (status IN ('queued', 'running', 'completed', 'partial', 'failed')),
  CONSTRAINT hdk_import_runs_c4 CHECK (char_length(filename) <= 255 AND octet_length(upload) <= 26214400),
  CONSTRAINT hdk_import_runs_c5 CHECK ((status = 'running') = (lease_id IS NOT NULL AND lease_until IS NOT NULL)),
  CONSTRAINT hdk_import_runs_c6 CHECK (jsonb_typeof(media_refs) = 'object')
);
CREATE INDEX hdk_import_runs_i1 ON hdk_import_runs (space_id, created_on DESC);
COMMENT ON TABLE hdk_import_runs IS 'Запуски импорта материалов. Управляющие пространства видят отчёт и могут повторить сбой';
COMMENT ON COLUMN hdk_import_runs.run_id IS 'Идентификатор запуска';
COMMENT ON COLUMN hdk_import_runs.space_id IS 'Пространство для черновиков и отчёта';
COMMENT ON COLUMN hdk_import_runs.source IS 'Формат или способ получения исходных материалов';
COMMENT ON COLUMN hdk_import_runs.locale IS 'Язык оригинала созданных черновиков';
COMMENT ON COLUMN hdk_import_runs.started_by IS 'Управляющий, поставивший запуск на обработку';
COMMENT ON COLUMN hdk_import_runs.status IS 'Состояние обработки';
COMMENT ON COLUMN hdk_import_runs.counts IS 'Сколько черновиков создано и сколько материалов пропущено или дали ошибку';
COMMENT ON COLUMN hdk_import_runs.filename IS 'Имя загруженного пакета или документа';
COMMENT ON COLUMN hdk_import_runs.upload IS 'Загруженный источник для обработки и повтора; очищается после завершения';
COMMENT ON COLUMN hdk_import_runs.urls IS 'Введённые адреса страниц справки';
COMMENT ON COLUMN hdk_import_runs.media_refs IS 'Резервы карантина с отметкой о записи объекта по хешу и типу изображения';
COMMENT ON COLUMN hdk_import_runs.lease_id IS 'Идентификатор текущей попытки обработки';
COMMENT ON COLUMN hdk_import_runs.lease_until IS 'Когда незавершённую попытку можно повторить';
COMMENT ON COLUMN hdk_import_runs.created_on IS 'Время постановки запуска';
ALTER TABLE hdk_import_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_import_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_import_runs_manager_all ON hdk_import_runs TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_level(space_id) >= 5)
  WITH CHECK (app.actor_type() = 'staff' AND app.kb_level(space_id) >= 5);
GRANT SELECT ON hdk_import_runs TO hub_app;
GRANT INSERT (space_id, source, locale, filename, upload, urls) ON hdk_import_runs TO hub_app;
GRANT UPDATE (status, counts, upload, media_refs, lease_id, lease_until) ON hdk_import_runs TO hub_app;

CREATE TABLE hdk_import_items (
  run_id uuid NOT NULL,
  source_ref text NOT NULL,
  title text NOT NULL DEFAULT '',
  article_id uuid,
  status text NOT NULL,
  warnings jsonb NOT NULL DEFAULT '[]',
  old_path text,
  CONSTRAINT hdk_import_items_pk PRIMARY KEY (run_id, source_ref),
  CONSTRAINT hdk_import_items_f1 FOREIGN KEY (run_id) REFERENCES hdk_import_runs (run_id),
  CONSTRAINT hdk_import_items_f2 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id),
  CONSTRAINT hdk_import_items_c1 CHECK (char_length(source_ref) BETWEEN 1 AND 2048 AND char_length(title) <= 200),
  CONSTRAINT hdk_import_items_c2 CHECK (status IN ('created', 'skipped', 'failed') AND (status = 'created') = (article_id IS NOT NULL)),
  CONSTRAINT hdk_import_items_c3 CHECK (jsonb_typeof(warnings) = 'array'),
  CONSTRAINT hdk_import_items_c4 CHECK (
    old_path IS NULL OR (article_id IS NOT NULL AND char_length(old_path) <= 297
      AND old_path ~ '^/kb(/[a-z0-9][a-z0-9._-]*)+$' AND old_path !~ '^/kb/(a|s|feed\.xml)(/|$)')
  )
);
CREATE INDEX hdk_import_items_i1 ON hdk_import_items (article_id) WHERE article_id IS NOT NULL;
COMMENT ON TABLE hdk_import_items IS 'Исход обработки каждого материала. Прежний путь используется при публикации';
COMMENT ON COLUMN hdk_import_items.run_id IS 'Запуск импорта';
COMMENT ON COLUMN hdk_import_items.source_ref IS 'URL страницы или путь в пакете, уникальный внутри запуска';
COMMENT ON COLUMN hdk_import_items.title IS 'Извлечённый заголовок материала';
COMMENT ON COLUMN hdk_import_items.article_id IS 'Созданный черновик';
COMMENT ON COLUMN hdk_import_items.status IS 'Черновик создан, материал пропущен или обработка завершилась ошибкой';
COMMENT ON COLUMN hdk_import_items.warnings IS 'Причины пропуска, ошибки и упрощения при преобразовании';
COMMENT ON COLUMN hdk_import_items.old_path IS 'Прежний путь в справке, который начнёт перенаправлять после публикации статьи';
ALTER TABLE hdk_import_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_import_items FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_import_items_manager_all ON hdk_import_items TO hub_app
  USING (EXISTS (SELECT 1 FROM hdk_import_runs r WHERE r.run_id = hdk_import_items.run_id))
  WITH CHECK (EXISTS (
    SELECT 1 FROM hdk_import_runs r WHERE r.run_id = hdk_import_items.run_id AND r.status = 'running'
      AND (article_id IS NULL OR EXISTS (SELECT 1 FROM hdk_articles a WHERE a.article_id = hdk_import_items.article_id AND a.space_id = r.space_id))
  ));
GRANT SELECT, INSERT ON hdk_import_items TO hub_app;
GRANT UPDATE (title, article_id, status, warnings, old_path) ON hdk_import_items TO hub_app;

CREATE POLICY hdk_import_items_owner_select ON hdk_import_items FOR SELECT TO hub_owner USING (true);
CREATE FUNCTION app.hdk_import_redirect() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS
$$
BEGIN
  INSERT INTO public.hdk_redirects (from_path, to_article_id)
  SELECT DISTINCT i.old_path, NEW.article_id FROM public.hdk_import_items i
  WHERE i.article_id = NEW.article_id AND i.old_path IS NOT NULL
  ON CONFLICT (from_path) DO NOTHING;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION app.hdk_import_redirect() FROM PUBLIC;
COMMENT ON FUNCTION app.hdk_import_redirect() IS 'Добавляет прежний путь импортированной статьи в журнал перенаправлений при публикации';
CREATE TRIGGER t_hdk_import_redirect AFTER INSERT OR UPDATE ON hdk_published
FOR EACH ROW EXECUTE FUNCTION app.hdk_import_redirect();
