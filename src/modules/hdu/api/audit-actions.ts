import 'server-only';

// Действия журнала аудита модуля людей и организаций: те, что он пишет сам. Их собирает src/audit-registry.ts (решение 0672).
export const HDU_AUDIT_ACTIONS = [
  // Сотрудники
  'staff.invited',
  'staff.created',
  'staff.reset',
  // Сотрудник сам сменил пароль (план подготовки M9, задача 1): все его сессии завершены.
  'staff.password_changed',
  'staff.signed_in',
  'staff.sign_in_failed',
  'staff.role_changed',
  'staff.state_changed',
  // Реестр серверов Smartup
  'server.added',
  'server.disabled',
  'server.enabled',
  'server.updated',
  // Настройки виджета сервера и новый секрет токена контекста (план M6, задача 1). Секрета в журнале нет.
  'server.widget_updated',
  'server.context_secret_created',
  // Push в приложении Smartup через сервер Smartup (план MOB1): адрес событий и новый секрет. Секрета и адреса в журнале нет.
  'server.push_updated',
  'server.push_secret_created',
  // Организации и участники
  'org.provisioned',
  'org.updated',
  // Согласие на AI-обработку (план M9, задача 2, решение 10): отметка с датой и основанием и выключение обработки.
  'org.ai_consent_recorded',
  'org.ai_disabled',
  // Дата окончания договора в карточке организации (ТЗ 14.6; волна 7, T2).
  'org.contract_end_set',
  // Чат с поддержкой включён или выключен организации (решение 0304): было и стало.
  'org.chat_changed',
  // Опрос оценки организации выключен или снова включён (решение 0658).
  'org.survey_changed',
  // Привязка организации к установке биллинга Smartup поставлена или снята (план INT1, решение 0433). Денег нет.
  'org.billing_linked',
  'org.billing_unlinked',
  // Сотрудник привязан к HRM Verifix или отвязан; показатели месяца отправлены в Verifix (план INT1, решение 0436).
  'hrm.linked',
  'hrm.unlinked',
  'hrm.kpi_exported',
  'org.smartup_saved',
  'member.joined',
  'member.role_changed',
  'member.state_changed',
  // Номер телефона пользователя записан или снят: сотрудником, из мессенджера, самим клиентом (веха C1). Номера в
  // журнале нет.
  'member.phone_changed',
  // Приглашения
  'invitation.created',
  'invitation.revoked',
  'invitation.accepted',
  // Учётная запись и сессии
  'user.email_confirmed',
  // Обезличивание учётной записи по запросу (ТЗ 14.6; волна 7, T2).
  'user.anonymized',
  // Удаление файлов вложений по сроку хранения ночной задачей (ТЗ 14.6; волна 7, T2).
  'user.policy_acknowledged',
  'session.revoked',
  // Завершение сессий для инцидента командой hub sessions:revoke (план M9, задача 4, решение 9): охват и число.
  'session.revoked_bulk',
  // Каналы связи
  'telegram.linked',
  'telegram.unlinked',
  // Telegram отказал в доставке (человек заблокировал бота) и отметка снята (он снова написал боту).
  'telegram.bot_blocked',
  'telegram.bot_unblocked',
  // Привязка кодом аккаунта, который писал боту гостем: гость объединяется с пользователем (веха C1, решение 0262).
  'telegram.guest_linked',
  'whatsapp.linked',
  'whatsapp.unlinked',
  'whatsapp.guest_linked',
  // Аккаунт канала опознан по номеру телефона (веха C1, CH-15): привязка phone_match.
  'channel.phone_matched',
  // Записи и расшифровка (веха C7, решение 0273): запись и расшифровка включены или выключены (с основанием),
  // прослушивание записи, запрос расшифровки, открытие текста расшифровки. Ни ссылок, ни текста в журнале нет.
  'user.signed_in_telegram',
  // Вход клиента любым способом (волна 1, задача 8). Способ в описании: smartup, email_link, invitation, telegram.
  'user.signed_in',
  // Новая сессия виджета (план M6, решение 15): сервер и платформа. Продление по таймеру пишется только в журнал работы.
  'client.embed_session',
  // Письма из "Неопознанных" (план M4, задача 11)
  'guest.merge_recorded',
  'guest.merged',
  // Адрес снят из списка тех, что не принимают письма (план HDN1, часть Е).
  'org.domain_added',
  'org.domain_removed',
  // Повтор неуспешной доставки вручную (GAP1, А8, решение 0528).
  'staff.away_changed',
] as const;
