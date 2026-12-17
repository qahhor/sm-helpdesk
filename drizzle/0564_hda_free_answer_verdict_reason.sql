-- HDA2, часть З (решение 0568, находка У11): "Неверно" у свободного ответа тени без причины не говорило, что именно
-- не так, и по отметкам нельзя было решить, можно ли показывать такие ответы клиентам. Причина из того же закрытого
-- списка, что у отметки ответа помощника (AI_FLAG_REASONS); у "Верно" причины нет. Сотрудник меняет её вместе с
-- отметкой: право на столбец добавляется к правам на столбцы отметки. Прежние строки без причины.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hda_free_answers ADD COLUMN verdict_reason text;
ALTER TABLE hda_free_answers ADD CONSTRAINT hda_free_answers_c9 CHECK (
  verdict_reason IS NULL
  OR (verdict = 'wrong' AND verdict_reason IN ('wrong_solution', 'outdated_solution', 'should_handoff', 'wrong_language', 'other'))
) NOT VALID;
COMMENT ON COLUMN hda_free_answers.verdict_reason IS 'Причина отметки "неверно" из закрытого списка (как у отметки ответа помощника); у "верно" пусто';
COMMENT ON CONSTRAINT hda_free_answers_c9 ON hda_free_answers IS 'Причина только у отметки "неверно" и только из списка';
GRANT UPDATE (verdict_reason) ON hda_free_answers TO hub_app;
