SET LOCAL lock_timeout = '5s';
-- Задача Claude хранит выбор редактора. Worker передаёт модели только язык и названия категорий.
CREATE TABLE hdk_release_draft_jobs (
  job_id uuid PRIMARY KEY DEFAULT uuidv7(),
  requested_by uuid NOT NULL DEFAULT app.user_id()::uuid,
  locale text NOT NULL CHECK (locale IN ('ru','uz','en')),
  idea_numbers integer[] NOT NULL,
  task_ids uuid[] NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ready','failed')),
  wording jsonb,
  created_on timestamptz NOT NULL DEFAULT now(),
  CHECK (cardinality(idea_numbers) + cardinality(task_ids) BETWEEN 1 AND 25)
);
ALTER TABLE hdk_release_draft_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_release_draft_jobs FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON hdk_release_draft_jobs TO hub_app;
CREATE POLICY hdk_release_draft_jobs_read ON hdk_release_draft_jobs FOR SELECT TO hub_app USING (
  (app.can_edit_releases() AND requested_by = app.user_id()::uuid) OR app.actor_type() = 'system'
);
CREATE POLICY hdk_release_draft_jobs_create ON hdk_release_draft_jobs FOR INSERT TO hub_app
  WITH CHECK (app.can_edit_releases() AND requested_by = app.user_id()::uuid AND status='pending' AND wording IS NULL);
CREATE POLICY hdk_release_draft_jobs_finish ON hdk_release_draft_jobs FOR UPDATE TO hub_app
  USING (app.actor_type()='system' AND status='pending') WITH CHECK (app.actor_type()='system' AND status IN ('ready','failed'));
COMMENT ON TABLE hdk_release_draft_jobs IS 'Запросы редакторов к Claude на черновик пунктов релиза';
COMMENT ON COLUMN hdk_release_draft_jobs.job_id IS 'Идентификатор запроса';
COMMENT ON COLUMN hdk_release_draft_jobs.requested_by IS 'Редактор, выбравший материалы';
COMMENT ON COLUMN hdk_release_draft_jobs.locale IS 'Язык черновика';
COMMENT ON COLUMN hdk_release_draft_jobs.idea_numbers IS 'Выбранные номера идей, остаются в портале';
COMMENT ON COLUMN hdk_release_draft_jobs.task_ids IS 'Выбранные задачи, остаются в портале';
COMMENT ON COLUMN hdk_release_draft_jobs.status IS 'Ожидает, готов или не удался';
COMMENT ON COLUMN hdk_release_draft_jobs.wording IS 'Нейтральные формулировки с местом для названия источника';
COMMENT ON COLUMN hdk_release_draft_jobs.created_on IS 'Когда поступил запрос';

ALTER TABLE hda_runs DROP CONSTRAINT hda_runs_c1;
ALTER TABLE hda_runs ADD CONSTRAINT hda_runs_c1 CHECK (purpose IN (
  'solution_draft', 'translation', 'idea_translation', 'first_line', 'triage', 'message_translation', 'thanks',
  'problem_translation', 'announcement_translation', 'candidate', 'kb_answer', 'kb_answer_public', 'kb_quality',
  'kb_article_draft', 'kb_release_draft'
)) NOT VALID;
