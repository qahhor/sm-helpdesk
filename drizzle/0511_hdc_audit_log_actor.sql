-- hub:no-transaction
-- HDC1, шаг 4 (разбор модуля hdc 14.12.2026, пункты М1, М2; решение 0517). Файл выполняется вне транзакции
-- (решение 0039, пункт 1): журнал большой, запись в него на время построения не блокируется.
--
-- М2. Отбор по автору ("что делал сотрудник за год") шёл без индекса: перебор записей периода по индексу времени.
-- М1 индекса не требует: историю объекта без вида PostgreSQL 18 ищет по индексу i1 (object_type, object_id) с
-- пропуском первой колонки (tests/integration/hdc-audit-plans.test.ts).
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdc_audit_log_i5 ON hdc_audit_log (actor_id, created_on DESC, audit_id DESC) WHERE actor_id IS NOT NULL;
