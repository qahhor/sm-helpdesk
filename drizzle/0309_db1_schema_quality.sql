-- Разбор структуры базы (план DB1, задача DB1-4; решение 0333). Очереди и журналы, где строка вставляется, отмечается
-- и удаляется, копят мёртвые строки быстрее, чем растёт таблица. По умолчанию автоочистка приходит, когда мёртвых строк
-- 20% таблицы, а пересчёт статистики при 10% изменений: в очереди это означает долгие хвосты мёртвых строк в индексах
-- выборки "следующие к отправке". Здесь порог 2% для очистки и 5% для статистики.
SET LOCAL lock_timeout = '5s';
ALTER TABLE hdn_outbox SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.05);
ALTER TABLE hdc_domain_events SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.05);
ALTER TABLE hdc_search_outbox SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.05);
ALTER TABLE hdh_inbound SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.05);
