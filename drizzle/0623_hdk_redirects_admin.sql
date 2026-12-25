-- План HDK3, Ж2 (docs/plans/HDK3-rls.md, решение 0676): прежние адреса справки на экране администратора портала.
--
-- Согласие владельца от 25.12.2026. Действующие политики hdk_redirects не меняются: рядом с ними появляются чтение,
-- добавление и удаление для администратора. Остальным сотрудникам, клиентам, посетителю и AI-сотруднику таблица закрыта, как
-- раньше: цель строки называет статью, которой читатель может не видеть (K-I14). Цель строки не меняется: ошибочную
-- удаляют и добавляют новую. Адреса статей и разделов (/kb/a/, /kb/s/) ведёт портал, вручную их добавить нельзя.

SET LOCAL lock_timeout = '5s';

CREATE POLICY hdk_redirects_admin_select ON hdk_redirects FOR SELECT TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() = 'admin');
CREATE POLICY hdk_redirects_admin_insert ON hdk_redirects FOR INSERT TO hub_app
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() = 'admin' AND hits = 0 AND from_path !~ '^/kb/[as]/');
CREATE POLICY hdk_redirects_admin_delete ON hdk_redirects FOR DELETE TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() = 'admin');
COMMENT ON POLICY hdk_redirects_admin_select ON hdk_redirects IS 'Администратор портала видит все прежние адреса';
COMMENT ON POLICY hdk_redirects_admin_insert ON hdk_redirects IS 'Администратор портала добавляет прежний адрес, кроме адресов статей и разделов: их ведёт портал';
COMMENT ON POLICY hdk_redirects_admin_delete ON hdk_redirects IS 'Администратор портала удаляет ошибочный или ненужный адрес';
GRANT DELETE ON hdk_redirects TO hub_app;
