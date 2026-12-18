-- MET1 P1, решение 0617. В истории нет содержимого и адресатов.
SET LOCAL lock_timeout = '5s';
CREATE TABLE hdk_inventory_reviews (
  review_id uuid NOT NULL DEFAULT uuidv7(),
  term_id uuid,
  article_template_id uuid,
  block_id uuid,
  file_id uuid,
  media_id uuid,
  check_id uuid,
  link_id uuid,
  playbook_id uuid,
  reply_template_id uuid,
  macro_id uuid,
  channel_template_id uuid,
  problem_id uuid,
  announcement_id uuid,
  broadcast_id uuid,
  policy_id uuid,
  previous_id uuid,
  fingerprint text NOT NULL,
  checks jsonb NOT NULL,
  verdict text NOT NULL,
  reviewer_id uuid NOT NULL,
  created_by text,
  created_on timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_inventory_reviews_pk PRIMARY KEY (review_id),
  CONSTRAINT hdk_inventory_reviews_f1 FOREIGN KEY (term_id) REFERENCES hdk_glossary_terms (term_id) ON DELETE CASCADE,
  CONSTRAINT hdk_inventory_reviews_f2 FOREIGN KEY (article_template_id) REFERENCES hdk_templates (template_id) ON DELETE CASCADE,
  CONSTRAINT hdk_inventory_reviews_f3 FOREIGN KEY (block_id) REFERENCES hdk_reusable_blocks (block_id) ON DELETE CASCADE,
  CONSTRAINT hdk_inventory_reviews_f4 FOREIGN KEY (file_id) REFERENCES hdk_article_files (file_id) ON DELETE CASCADE,
  CONSTRAINT hdk_inventory_reviews_f5 FOREIGN KEY (media_id) REFERENCES hdk_media (media_id) ON DELETE CASCADE,
  CONSTRAINT hdk_inventory_reviews_f6 FOREIGN KEY (check_id) REFERENCES hdk_link_checks (check_id) ON DELETE CASCADE,
  CONSTRAINT hdk_inventory_reviews_f7 FOREIGN KEY (link_id) REFERENCES hdk_context_links (link_id) ON DELETE CASCADE,
  CONSTRAINT hdk_inventory_reviews_f8 FOREIGN KEY (playbook_id) REFERENCES hdr_l1_playbooks (playbook_id) ON DELETE CASCADE,
  CONSTRAINT hdk_inventory_reviews_f9 FOREIGN KEY (reply_template_id) REFERENCES hdr_reply_templates (template_id) ON DELETE CASCADE,
  CONSTRAINT hdk_inventory_reviews_f10 FOREIGN KEY (macro_id) REFERENCES hdw_macros (macro_id) ON DELETE CASCADE,
  CONSTRAINT hdk_inventory_reviews_f11 FOREIGN KEY (channel_template_id) REFERENCES hdh_wa_templates (template_id) ON DELETE CASCADE,
  CONSTRAINT hdk_inventory_reviews_f12 FOREIGN KEY (problem_id) REFERENCES hdp_problems (problem_id) ON DELETE CASCADE,
  CONSTRAINT hdk_inventory_reviews_f13 FOREIGN KEY (announcement_id) REFERENCES hdp_announcements (announcement_id) ON DELETE CASCADE,
  CONSTRAINT hdk_inventory_reviews_f14 FOREIGN KEY (broadcast_id) REFERENCES hdp_broadcasts (broadcast_id) ON DELETE CASCADE,
  CONSTRAINT hdk_inventory_reviews_f15 FOREIGN KEY (reviewer_id) REFERENCES auth."user" ("id"),
  CONSTRAINT hdk_inventory_reviews_c1 CHECK (num_nonnulls(term_id, article_template_id, block_id, file_id, media_id, check_id, link_id, playbook_id, reply_template_id, macro_id, channel_template_id, problem_id, announcement_id, broadcast_id, policy_id) = 1),
  CONSTRAINT hdk_inventory_reviews_c2 CHECK (policy_id IS NULL OR policy_id = '00000000-0000-4000-8000-000000000057'),
  CONSTRAINT hdk_inventory_reviews_c3 CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  CONSTRAINT hdk_inventory_reviews_c4 CHECK (verdict IN ('passed','issue','critical','pending')),
  CONSTRAINT hdk_inventory_reviews_c5 CHECK (jsonb_typeof(checks)='array' AND jsonb_array_length(checks)=3),
  CONSTRAINT hdk_inventory_reviews_u1 UNIQUE NULLS NOT DISTINCT (term_id, article_template_id, block_id, file_id, media_id, check_id, link_id, playbook_id, reply_template_id, macro_id, channel_template_id, problem_id, announcement_id, broadcast_id, policy_id, previous_id)
);
CREATE INDEX hdk_inventory_reviews_i1 ON hdk_inventory_reviews (term_id, created_on DESC, review_id DESC) WHERE term_id IS NOT NULL;
CREATE INDEX hdk_inventory_reviews_i2 ON hdk_inventory_reviews (article_template_id, created_on DESC, review_id DESC) WHERE article_template_id IS NOT NULL;
CREATE INDEX hdk_inventory_reviews_i3 ON hdk_inventory_reviews (block_id, created_on DESC, review_id DESC) WHERE block_id IS NOT NULL;
CREATE INDEX hdk_inventory_reviews_i4 ON hdk_inventory_reviews (file_id, created_on DESC, review_id DESC) WHERE file_id IS NOT NULL;
CREATE INDEX hdk_inventory_reviews_i5 ON hdk_inventory_reviews (media_id, created_on DESC, review_id DESC) WHERE media_id IS NOT NULL;
CREATE INDEX hdk_inventory_reviews_i6 ON hdk_inventory_reviews (check_id, created_on DESC, review_id DESC) WHERE check_id IS NOT NULL;
CREATE INDEX hdk_inventory_reviews_i7 ON hdk_inventory_reviews (link_id, created_on DESC, review_id DESC) WHERE link_id IS NOT NULL;
CREATE INDEX hdk_inventory_reviews_i8 ON hdk_inventory_reviews (playbook_id, created_on DESC, review_id DESC) WHERE playbook_id IS NOT NULL;
CREATE INDEX hdk_inventory_reviews_i9 ON hdk_inventory_reviews (reply_template_id, created_on DESC, review_id DESC) WHERE reply_template_id IS NOT NULL;
CREATE INDEX hdk_inventory_reviews_i10 ON hdk_inventory_reviews (macro_id, created_on DESC, review_id DESC) WHERE macro_id IS NOT NULL;
CREATE INDEX hdk_inventory_reviews_i11 ON hdk_inventory_reviews (channel_template_id, created_on DESC, review_id DESC) WHERE channel_template_id IS NOT NULL;
CREATE INDEX hdk_inventory_reviews_i12 ON hdk_inventory_reviews (problem_id, created_on DESC, review_id DESC) WHERE problem_id IS NOT NULL;
CREATE INDEX hdk_inventory_reviews_i13 ON hdk_inventory_reviews (announcement_id, created_on DESC, review_id DESC) WHERE announcement_id IS NOT NULL;
CREATE INDEX hdk_inventory_reviews_i14 ON hdk_inventory_reviews (broadcast_id, created_on DESC, review_id DESC) WHERE broadcast_id IS NOT NULL;
CREATE INDEX hdk_inventory_reviews_i15 ON hdk_inventory_reviews (policy_id, created_on DESC, review_id DESC) WHERE policy_id IS NOT NULL;
CREATE INDEX hdk_inventory_reviews_i16 ON hdk_inventory_reviews (reviewer_id);
CREATE INDEX hdk_inventory_reviews_i17 ON hdk_inventory_reviews (previous_id) WHERE previous_id IS NOT NULL;
COMMENT ON TABLE hdk_inventory_reviews IS 'История проверок вспомогательных материалов Hub';
COMMENT ON COLUMN hdk_inventory_reviews.review_id IS 'Идентификатор проверки';
COMMENT ON COLUMN hdk_inventory_reviews.term_id IS 'Термин';
COMMENT ON COLUMN hdk_inventory_reviews.article_template_id IS 'Шаблон статьи';
COMMENT ON COLUMN hdk_inventory_reviews.block_id IS 'Общий блок';
COMMENT ON COLUMN hdk_inventory_reviews.file_id IS 'Вложение';
COMMENT ON COLUMN hdk_inventory_reviews.media_id IS 'Медиафайл';
COMMENT ON COLUMN hdk_inventory_reviews.check_id IS 'Проверка ссылки';
COMMENT ON COLUMN hdk_inventory_reviews.link_id IS 'Связь с экраном';
COMMENT ON COLUMN hdk_inventory_reviews.playbook_id IS 'Памятка';
COMMENT ON COLUMN hdk_inventory_reviews.reply_template_id IS 'Шаблон ответа';
COMMENT ON COLUMN hdk_inventory_reviews.macro_id IS 'Макрос';
COMMENT ON COLUMN hdk_inventory_reviews.channel_template_id IS 'Шаблон канала';
COMMENT ON COLUMN hdk_inventory_reviews.problem_id IS 'Проблема';
COMMENT ON COLUMN hdk_inventory_reviews.announcement_id IS 'Объявление';
COMMENT ON COLUMN hdk_inventory_reviews.broadcast_id IS 'Рассылка';
COMMENT ON COLUMN hdk_inventory_reviews.policy_id IS 'Комплект политики портала';
COMMENT ON COLUMN hdk_inventory_reviews.previous_id IS 'Последняя проверка при открытии формы';
COMMENT ON COLUMN hdk_inventory_reviews.fingerprint IS 'Отпечаток проверенной редакции';
COMMENT ON COLUMN hdk_inventory_reviews.checks IS 'Три результата проверки по виду объекта';
COMMENT ON COLUMN hdk_inventory_reviews.verdict IS 'Итог проверки';
COMMENT ON COLUMN hdk_inventory_reviews.reviewer_id IS 'Проверяющий';
COMMENT ON COLUMN hdk_inventory_reviews.created_by IS 'Кем создано';
COMMENT ON COLUMN hdk_inventory_reviews.created_on IS 'Когда создано';
COMMENT ON COLUMN hdk_inventory_reviews.modified_by IS 'Кем изменено';
COMMENT ON COLUMN hdk_inventory_reviews.modified_on IS 'Когда изменено';
CREATE TRIGGER t_hdk_inventory_reviews_stamp BEFORE INSERT OR UPDATE ON hdk_inventory_reviews FOR EACH ROW EXECUTE FUNCTION app.stamp_row();
ALTER TABLE hdk_inventory_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_inventory_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_inventory_reviews_read ON hdk_inventory_reviews FOR SELECT TO hub_app
  USING (app.actor_type()='staff' AND (
    (term_id IS NOT NULL AND cardinality((SELECT app.kb_spaces(2))) > 0 AND EXISTS (SELECT FROM hdk_glossary_terms s WHERE s.term_id = hdk_inventory_reviews.term_id))
    OR (article_template_id IS NOT NULL AND cardinality((SELECT app.kb_spaces(2))) > 0 AND EXISTS (SELECT FROM hdk_templates s WHERE s.template_id = hdk_inventory_reviews.article_template_id))
    OR (block_id IS NOT NULL AND EXISTS (SELECT FROM hdk_reusable_blocks s WHERE s.block_id = hdk_inventory_reviews.block_id AND app.kb_level(s.space_id) >= 2))
    OR (file_id IS NOT NULL AND EXISTS (SELECT FROM hdk_article_files s JOIN hdk_articles a USING (article_id) WHERE s.file_id = hdk_inventory_reviews.file_id AND app.kb_level(a.space_id) >= 2))
    OR (media_id IS NOT NULL AND EXISTS (SELECT FROM hdk_media s WHERE s.media_id = hdk_inventory_reviews.media_id AND app.kb_level(s.space_id) >= 2))
    OR (check_id IS NOT NULL AND EXISTS (SELECT FROM hdk_link_checks s JOIN hdk_articles a USING (article_id) WHERE s.check_id = hdk_inventory_reviews.check_id AND app.kb_level(a.space_id) >= 2))
    OR (link_id IS NOT NULL AND EXISTS (SELECT FROM hdk_context_links s JOIN hdk_articles a USING (article_id) WHERE s.link_id = hdk_inventory_reviews.link_id AND app.kb_level(a.space_id) >= 2))
    OR (playbook_id IS NOT NULL AND app.staff_role() = 'admin')
    OR (reply_template_id IS NOT NULL AND app.staff_role() = 'admin')
    OR (macro_id IS NOT NULL AND app.staff_role() = 'admin')
    OR (channel_template_id IS NOT NULL AND app.staff_role() = 'admin')
    OR (problem_id IS NOT NULL AND app.staff_role() = 'admin')
    OR (announcement_id IS NOT NULL AND app.staff_role() = 'admin')
    OR (broadcast_id IS NOT NULL AND app.staff_role() = 'admin')
    OR (policy_id IS NOT NULL AND app.staff_role() = 'admin')));
COMMENT ON POLICY hdk_inventory_reviews_read ON hdk_inventory_reviews IS 'Проверки доступного объекта';
CREATE POLICY hdk_inventory_reviews_insert ON hdk_inventory_reviews FOR INSERT TO hub_app
  WITH CHECK (app.actor_type()='staff' AND reviewer_id=app.user_uuid() AND (
    (term_id IS NOT NULL AND cardinality((SELECT app.kb_spaces(5))) > 0 AND EXISTS (SELECT FROM hdk_glossary_terms s WHERE s.term_id = hdk_inventory_reviews.term_id))
    OR (article_template_id IS NOT NULL AND cardinality((SELECT app.kb_spaces(5))) > 0 AND EXISTS (SELECT FROM hdk_templates s WHERE s.template_id = hdk_inventory_reviews.article_template_id))
    OR (block_id IS NOT NULL AND EXISTS (SELECT FROM hdk_reusable_blocks s WHERE s.block_id = hdk_inventory_reviews.block_id AND app.kb_level(s.space_id) >= 4))
    OR (file_id IS NOT NULL AND EXISTS (SELECT FROM hdk_article_files s JOIN hdk_articles a USING (article_id) WHERE s.file_id = hdk_inventory_reviews.file_id AND app.kb_level(a.space_id) >= 2 AND (app.kb_level(a.space_id) >= 4 OR a.owner_id = app.user_uuid())))
    OR (media_id IS NOT NULL AND EXISTS (SELECT FROM hdk_media s WHERE s.media_id = hdk_inventory_reviews.media_id AND app.kb_level(s.space_id) >= 4))
    OR (check_id IS NOT NULL AND EXISTS (SELECT FROM hdk_link_checks s JOIN hdk_articles a USING (article_id) WHERE s.check_id = hdk_inventory_reviews.check_id AND app.kb_level(a.space_id) >= 2 AND (app.kb_level(a.space_id) >= 4 OR a.owner_id = app.user_uuid())))
    OR (link_id IS NOT NULL AND EXISTS (SELECT FROM hdk_context_links s JOIN hdk_articles a USING (article_id) WHERE s.link_id = hdk_inventory_reviews.link_id AND app.kb_level(a.space_id) >= 2 AND (app.kb_level(a.space_id) >= 4 OR a.owner_id = app.user_uuid())))
    OR (playbook_id IS NOT NULL AND app.staff_role() = 'admin')
    OR (reply_template_id IS NOT NULL AND app.staff_role() = 'admin')
    OR (macro_id IS NOT NULL AND app.staff_role() = 'admin')
    OR (channel_template_id IS NOT NULL AND app.staff_role() = 'admin')
    OR (problem_id IS NOT NULL AND app.staff_role() = 'admin')
    OR (announcement_id IS NOT NULL AND app.staff_role() = 'admin')
    OR (broadcast_id IS NOT NULL AND app.staff_role() = 'admin')
    OR (policy_id IS NOT NULL AND app.staff_role() = 'admin')));
COMMENT ON POLICY hdk_inventory_reviews_insert ON hdk_inventory_reviews IS 'Решение от имени проверяющего в его области';
CREATE POLICY hdk_inventory_reviews_system ON hdk_inventory_reviews FOR SELECT TO hub_app USING (app.actor_type()='system');
COMMENT ON POLICY hdk_inventory_reviews_system ON hdk_inventory_reviews IS 'Чтение для очистки';
CREATE POLICY hdk_inventory_reviews_cleanup ON hdk_inventory_reviews FOR DELETE TO hub_app USING (app.actor_type()='system');
COMMENT ON POLICY hdk_inventory_reviews_cleanup ON hdk_inventory_reviews IS 'Очистка завершённых проверок';
GRANT SELECT, INSERT, DELETE ON hdk_inventory_reviews TO hub_app;
