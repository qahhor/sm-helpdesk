-- Проверка уже записанных вызовов после добавления целей помощника агента (CMP1-1, решение 0350).
SET LOCAL lock_timeout = '5s';
ALTER TABLE hda_runs VALIDATE CONSTRAINT hda_runs_c1;
