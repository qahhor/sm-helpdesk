-- hub:no-transaction
-- HDA2, часть Д (разбор hda2-improve.md, М12; решение 0568): показатели AI за период считают ответы и отметки "неверно"
-- по hda_runs_i10 (created_on) и за каждой строкой читали таблицу: за год 300-600 тысяч чтений. Покрывающий индекс с
-- decision и flagged_by даёт счёт по одному индексу; i10 он заменяет. Вне транзакции (решение 0039, пункт 1).
CREATE INDEX CONCURRENTLY IF NOT EXISTS hda_runs_i12 ON hda_runs (created_on) INCLUDE (decision, flagged_by) WHERE decision IS NOT NULL;
DROP INDEX CONCURRENTLY IF EXISTS hda_runs_i10;
