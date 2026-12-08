-- Веха CA, поток А (ТЗ 14.6; решение 0296, ответ 7; решение 0311): удаление вложений через год после закрытия
-- обращения включается. Ночная задача retention.client_data больше не идёт пробным прогоном: файл удаляется из
-- хранилища, строка вложения получает отметку expired (src/modules/hdt/api/retention.ts). Удаление обращений через
-- 3 года после окончания договора этой миграцией не включается: оно требует отдельного согласования политик RLS
-- (ответ 7, решение 0162).
--
-- Настройка одна и та же в начальной настройке, на стенде и в production. Вернуть пробный прогон может администратор
-- без кода (настройка retention.client_data_enabled = false). Первые файлы удалятся не раньше чем через год после
-- закрытия обращения.
--
-- hdc_settings и hdc_audit_log под FORCE ROW LEVEL SECURITY, политик записи для владельца базы нет. Запись дают
-- временные политики hdc_settings_owner_migrate (только эта настройка) и hdc_audit_log_owner_migrate (только эта строка
-- журнала от системы); они создаются и снимаются в этой транзакции (как в 0163 и 0170, решение 0221).

SET LOCAL lock_timeout = '5s';

CREATE POLICY hdc_settings_owner_migrate ON hdc_settings FOR ALL TO hub_owner
  USING (code = 'retention.client_data_enabled')
  WITH CHECK (code = 'retention.client_data_enabled');

CREATE POLICY hdc_audit_log_owner_migrate ON hdc_audit_log FOR INSERT TO hub_owner
  WITH CHECK (actor_type = 'system' AND actor_id IS NULL AND action = 'settings.changed' AND object_id = 'retention.client_data_enabled');

-- Прежнее значение (нет строки: null; администратор мог заранее поставить false) читается до записи и попадает в diff
-- строки журнала (from): все части одного оператора видят один снимок, поэтому prev видит значение до вставки.
WITH prev AS (
  SELECT value FROM hdc_settings WHERE code = 'retention.client_data_enabled'
), upsert AS (
  INSERT INTO hdc_settings (code, value) VALUES ('retention.client_data_enabled', 'true'::jsonb)
    ON CONFLICT (code) DO UPDATE SET value = excluded.value
  RETURNING code
)
INSERT INTO hdc_audit_log (actor_type, actor_id, action, object_type, object_id, diff)
SELECT 'system', NULL, 'settings.changed', 'setting', upsert.code,
       jsonb_build_object('on', true, 'from', (SELECT value FROM prev), 'migration', '0292', 'reason', 'решение 0296, ответ 7')
FROM upsert;

DROP POLICY hdc_audit_log_owner_migrate ON hdc_audit_log;
DROP POLICY hdc_settings_owner_migrate ON hdc_settings;
