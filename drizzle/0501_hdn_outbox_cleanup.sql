-- План MR8, пункт В (решение 0503): очередь исходящих хранится 30 суток (ТЗ 14.6, версия 1.2). Прежняя политика
-- удаления пускала только sent, delivered и skipped: строки read (канал сообщил о прочтении, CH-17) и failed (письмо
-- не ушло, в payload текст письма) оставались навсегда, а ночная очистка молча их пропускала. Теперь система удаляет
-- и их; ждущие (queued, waiting) не удаляются никогда. Срок проверяет код очистки, как и раньше.

DROP POLICY hdn_outbox_system_delete ON hdn_outbox;
CREATE POLICY hdn_outbox_system_delete ON hdn_outbox FOR DELETE TO hub_app
  USING (app.actor_type() = 'system' AND status IN ('sent', 'delivered', 'read', 'failed', 'skipped'));
COMMENT ON POLICY hdn_outbox_system_delete ON hdn_outbox IS 'Ночная очистка удаляет завершённые строки (отправленные, прочитанные, не отправленные, пропущенные); ждущие остаются';
