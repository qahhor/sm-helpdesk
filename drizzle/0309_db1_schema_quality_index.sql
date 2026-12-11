-- hub:no-transaction
-- Разбор структуры базы (план DB1, задачи DB1-1; решение 0333). Файл выполняется вне транзакции (решение 0039, пункт 1):
-- таблицы большие, запись в них на время построения и удаления индекса не блокируется. Описание индексов здесь.
--
-- 1. Точные дубли. Миграция 0052 создала индексы поиска по тексту под новыми именами, а прежние из 0005 и 0011 остались:
-- те же колонки, тот же класс операторов. Остаются индексы из 0052 (на hdt_tickets_i21 ссылается решение 0068).
-- Замер разбора: вставка 100 тысяч обращений 18,3 с с дублями и 10,8 с без них.
DROP INDEX CONCURRENTLY IF EXISTS hdt_tickets_i3;
DROP INDEX CONCURRENTLY IF EXISTS hdt_tickets_i4;
DROP INDEX CONCURRENTLY IF EXISTS hdu_organizations_i1;
-- 2. Индексы-префиксы: их колонки целиком повторяют начало другого индекса той же таблицы, и запросы по ним обслуживает
-- длинный индекс. hdk_published_i2 (space_id) покрыт i5 (space_id, section_key, locale); hdk_articles_i5
-- (space_id, section_id) покрыт i11 (space_id, section_id, section_position); hda_runs_i1 (org_id) покрыт i8
-- (org_id, created_on); hda_code_error_templates_i1 (entry_id) покрыт уникальным u1 (entry_id, locale).
DROP INDEX CONCURRENTLY IF EXISTS hdk_published_i2;
DROP INDEX CONCURRENTLY IF EXISTS hdk_articles_i5;
DROP INDEX CONCURRENTLY IF EXISTS hda_runs_i1;
DROP INDEX CONCURRENTLY IF EXISTS hda_code_error_templates_i1;
-- 3. Индексы на внешние ключи. Без индекса удаление или изменение родительской строки (обращение, сообщение,
-- пользователь, организация, релиз) просматривает дочернюю таблицу целиком, а с каскадом ещё и держит блокировку всё
-- это время. Нужны для удаления обращений по сроку (решение 0162), удаления сообщений и объединения организаций.
-- Частичные там, где ключ обычно пуст: пустые строки в индекс не входят.
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdh_message_refs_i2 ON hdh_message_refs (ticket_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdh_message_refs_i3 ON hdh_message_refs (message_id) WHERE message_id IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdh_inbound_i3 ON hdh_inbound (ticket_id) WHERE ticket_id IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdh_threads_i2 ON hdh_threads (org_id) WHERE org_id IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdn_notifications_i4 ON hdn_notifications (ticket_id) WHERE ticket_id IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdn_email_inbound_i6 ON hdn_email_inbound (ticket_id) WHERE ticket_id IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdt_ticket_presence_i2 ON hdt_ticket_presence (user_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdk_release_reads_i1 ON hdk_release_reads (release_id);
