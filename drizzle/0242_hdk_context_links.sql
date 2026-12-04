-- K6, KB-17 и KB-39. Привязки статей к справочнику модулей и экранов Smartup.
SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_context_links (
  link_id uuid NOT NULL DEFAULT uuidv7(),
  article_id uuid NOT NULL,
  module_code text NOT NULL,
  screen_code text,
  position integer NOT NULL,
  CONSTRAINT hdk_context_links_pk PRIMARY KEY (link_id),
  CONSTRAINT hdk_context_links_f1 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id) ON DELETE CASCADE,
  CONSTRAINT hdk_context_links_f2 FOREIGN KEY (module_code) REFERENCES hdr_product_modules (code) ON UPDATE CASCADE,
  CONSTRAINT hdk_context_links_u1 UNIQUE NULLS NOT DISTINCT (article_id, module_code, screen_code),
  CONSTRAINT hdk_context_links_c1 CHECK (position >= 0)
);
CREATE INDEX hdk_context_links_i1 ON hdk_context_links (module_code, screen_code, position);
COMMENT ON TABLE hdk_context_links IS 'Статьи для экрана или целого модуля Smartup (KB-39)';
COMMENT ON COLUMN hdk_context_links.link_id IS 'Идентификатор привязки';
COMMENT ON COLUMN hdk_context_links.article_id IS 'Статья базы знаний';
COMMENT ON COLUMN hdk_context_links.module_code IS 'Код модуля из справочника Smartup';
COMMENT ON COLUMN hdk_context_links.screen_code IS 'Код экрана в модуле. Пусто для статьи всего модуля';
COMMENT ON COLUMN hdk_context_links.position IS 'Порядок статьи среди статей этого экрана или модуля, начиная с нуля';

CREATE FUNCTION app.kb_context_target_active(module text, screen text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.hdr_product_modules m WHERE m.code = module AND m.state = 'active'
      AND (screen IS NULL OR m.screens @> jsonb_build_array(jsonb_build_object('code', screen)))
  )
$$;
COMMENT ON FUNCTION app.kb_context_target_active(text, text) IS 'Действующий модуль и принадлежащий ему экран из справочника. Пустой экран выбирает весь модуль';
CREATE FUNCTION app.hdk_context_links_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT app.kb_context_target_active(NEW.module_code, NEW.screen_code) THEN
    RAISE EXCEPTION 'invalid context target' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER t_hdk_context_links_guard BEFORE INSERT OR UPDATE ON hdk_context_links
  FOR EACH ROW EXECUTE FUNCTION app.hdk_context_links_guard();

ALTER TABLE hdk_context_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_context_links FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_context_links_staff_select ON hdk_context_links FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND app.kb_article_at(article_id, 1));
CREATE POLICY hdk_context_links_client_select ON hdk_context_links FOR SELECT TO hub_app
  USING (app.actor_type() = 'client' AND EXISTS (
    SELECT 1 FROM hdk_published p WHERE p.article_id = hdk_context_links.article_id
      AND p.type IN ('solution', 'instruction', 'faq', 'release_note')
  ));
CREATE POLICY hdk_context_links_writer_insert ON hdk_context_links FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND EXISTS (
    SELECT 1 FROM hdk_articles a WHERE a.article_id = hdk_context_links.article_id AND a.status = 'active'
      AND app.kb_level(a.space_id) >= 2 AND EXISTS (SELECT 1 FROM hdk_published p WHERE p.article_id = a.article_id)
  ));
CREATE POLICY hdk_context_links_writer_delete ON hdk_context_links FOR DELETE TO hub_app
  USING (app.actor_type() = 'staff' AND EXISTS (
    SELECT 1 FROM hdk_articles a WHERE a.article_id = hdk_context_links.article_id AND a.status = 'active' AND app.kb_level(a.space_id) >= 2
  ));
GRANT SELECT, INSERT, DELETE ON hdk_context_links TO hub_app;

-- Клиент получает только номера видимых ему статей по популярности. Сами счётчики и редакционные строки остаются закрыты.
CREATE FUNCTION app.kb_context_popular() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT a.article_id FROM public.hdk_articles a
   WHERE app.actor_type() = 'client' AND EXISTS (
     SELECT 1 FROM public.hdk_published p WHERE p.article_id = a.article_id AND p.audience IN ('clients', 'public')
       AND p.type IN ('solution', 'instruction', 'faq', 'release_note')
   )
   ORDER BY a.helped_count DESC, a.shown_count DESC, a.number
   LIMIT 12
$$;
COMMENT ON FUNCTION app.kb_context_popular() IS 'До 12 опубликованных статей для клиентской справки по числу положительных оценок и показов, затем по номеру. Для других акторов пусто';
REVOKE ALL ON FUNCTION app.kb_context_popular() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.kb_context_popular() TO hub_app;
