-- Проверка уже записанных вызовов после добавления цели черновика пунктов релиза.
SET LOCAL lock_timeout = '5s';
ALTER TABLE hda_runs VALIDATE CONSTRAINT hda_runs_c1;
