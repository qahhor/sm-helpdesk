-- Веха C2 (план C2, решения 2 и 4; решение 0263): группы Telegram.
-- Гость из группы проекта становится участником организации клиента со значением source = 'channel' (ТЗ 19.13):
-- такое членство входа в портал не даёт, как guest. Привязку группы к организации и её настройки меняют сотрудники
-- с ролью care или admin (ТЗ 19.13, CH-24, C-I9); остальные сотрудники только читают.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdu_memberships DROP CONSTRAINT hdu_memberships_c2;
ALTER TABLE hdu_memberships ADD CONSTRAINT hdu_memberships_c2 CHECK (source IN ('smartup', 'invite', 'staff', 'guest', 'channel')) NOT VALID;
COMMENT ON CONSTRAINT hdu_memberships_c2 ON hdu_memberships IS 'Источник членства из закрытого списка; channel: гость из группы проекта (C2)';
COMMENT ON COLUMN hdu_memberships.source IS 'Откуда членство: smartup (вход через Smartup), invite (приглашение администратора клиента), staff (приглашение сотрудника), guest (письмо с неизвестного адреса, входа не даёт), channel (участник группы проекта в Telegram, входа не даёт)';

CREATE POLICY hdh_threads_care_update ON hdh_threads FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND app.staff_role() IN ('care', 'admin') AND kind = 'group')
  WITH CHECK (app.actor_type() = 'staff' AND app.staff_role() IN ('care', 'admin') AND kind = 'group');
COMMENT ON POLICY hdh_threads_care_update ON hdh_threads IS 'Привязку группы к организации и её настройки меняют care и admin (ТЗ 19.13, CH-24, C-I9)';

-- AI-помощник отвечает в группе один раз (ТЗ 19.7.7; план C2, решение 7): отметка ответа в цепочке группы.
ALTER TABLE hdh_ticket_links ADD COLUMN ai_posted_on timestamptz;
COMMENT ON COLUMN hdh_ticket_links.ai_posted_on IS 'Когда ответ AI-помощника ушёл в этот диалог группы: второй ответ в группу не уходит (C2)';
