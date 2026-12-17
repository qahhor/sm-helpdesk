-- HDK2 часть Г, М20 (решение 0567): показатели списка решений и страницы статьи раскрывали unnest всех исходов
-- подсказки и всех ответов справки за период (до 13 месяцев) на каждый показ. Индекс по массивам под RLS не помогает:
-- оператор пересечения массивов не помечен leakproof. Теперь ночная задача kb.metrics_daily сводит события по статье и
-- дню, а показ складывает свод и живые события последних двух суток.
--
-- Строка на статью и день по UTC: показы в подсказке, "помогло", обращение после чтения, ответы справки AI. Ни
-- пользователя, ни организации, ни текста: только числа (ТЗ 14.3). Пишет, читает и удаляет (13 месяцев, как события)
-- только система; клиент, посетитель, сотрудник и AI-сотрудник не видят ни одной строки: показатели сотруднику
-- считает код от имени системы после проверки его уровня в пространстве статьи.

SET LOCAL lock_timeout = '5s';

CREATE TABLE hdk_article_metrics_daily (
  article_id  uuid        NOT NULL,
  day         date        NOT NULL,
  shown       integer     NOT NULL DEFAULT 0,
  helped      integer     NOT NULL DEFAULT 0,
  tickets_after integer   NOT NULL DEFAULT 0,
  answers     integer     NOT NULL DEFAULT 0,
  created_by  text,
  created_on  timestamptz NOT NULL DEFAULT now(),
  modified_by text,
  modified_on timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hdk_article_metrics_daily_pk PRIMARY KEY (article_id, day),
  CONSTRAINT hdk_article_metrics_daily_f1 FOREIGN KEY (article_id) REFERENCES hdk_articles (article_id) ON DELETE CASCADE,
  CONSTRAINT hdk_article_metrics_daily_c1 CHECK (shown >= 0 AND helped >= 0 AND tickets_after >= 0 AND answers >= 0)
);

CREATE INDEX hdk_article_metrics_daily_i1 ON hdk_article_metrics_daily (day);

COMMENT ON TABLE hdk_article_metrics_daily IS 'Свод показателей статьи по дням (М20 HDK2): показы в подсказке, помогло, обращение после чтения, ответы справки AI. Только числа. Пишет ночная задача kb.metrics_daily, читает и удаляет только система; хранится 13 месяцев';
COMMENT ON COLUMN hdk_article_metrics_daily.article_id IS 'Статья';
COMMENT ON COLUMN hdk_article_metrics_daily.day IS 'День события по UTC';
COMMENT ON COLUMN hdk_article_metrics_daily.shown IS 'Сколько раз статью показала подсказка при создании обращения';
COMMENT ON COLUMN hdk_article_metrics_daily.helped IS 'Сколько раз клиент отметил, что статья из подсказки помогла';
COMMENT ON COLUMN hdk_article_metrics_daily.tickets_after IS 'Сколько обращений создано после чтения статьи из подсказки';
COMMENT ON COLUMN hdk_article_metrics_daily.answers IS 'Сколько ответов справки AI опирались на статью';
COMMENT ON COLUMN hdk_article_metrics_daily.created_by IS 'Кто создал строку. У системы пусто. Заполняет база';
COMMENT ON COLUMN hdk_article_metrics_daily.created_on IS 'Когда строка создана. Заполняет база';
COMMENT ON COLUMN hdk_article_metrics_daily.modified_by IS 'Кто изменил строку последним. У системы пусто. Заполняет база';
COMMENT ON COLUMN hdk_article_metrics_daily.modified_on IS 'Когда свод дня пересчитан последним. Заполняет база';
COMMENT ON CONSTRAINT hdk_article_metrics_daily_c1 ON hdk_article_metrics_daily IS 'Числа не отрицательные';
COMMENT ON INDEX hdk_article_metrics_daily_i1 IS 'Пересчёт дня и очистка по сроку хранения';

CREATE TRIGGER t_hdk_article_metrics_daily_stamp
  BEFORE INSERT OR UPDATE ON hdk_article_metrics_daily
  FOR EACH ROW EXECUTE FUNCTION app.stamp_row();

ALTER TABLE hdk_article_metrics_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE hdk_article_metrics_daily FORCE ROW LEVEL SECURITY;
CREATE POLICY hdk_article_metrics_daily_system_all ON hdk_article_metrics_daily FOR ALL TO hub_app
  USING (app.actor_type() = 'system') WITH CHECK (app.actor_type() = 'system');
COMMENT ON POLICY hdk_article_metrics_daily_system_all ON hdk_article_metrics_daily IS 'Свод пишет, читает и удаляет только система (задача kb.metrics_daily и показ показателей после проверки уровня сотрудника)';
GRANT SELECT, INSERT, UPDATE, DELETE ON hdk_article_metrics_daily TO hub_app;
