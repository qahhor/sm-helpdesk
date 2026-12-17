# Сверка ТЗ с кодом: ядро этапа 1 (часть A)

Ветка main, коммит c6b8f58, дата сверки 28.11.2026. Охват: раздел 7 ТЗ, семейства FR-ID, FR-TK, FR-AG, FR-SLA, FR-WG, FR-NT, FR-ADM, FR-I18N, FR-LINE, FR-EM (143 кода); сценарии S1-S4, S10; критерии вех M0-M4b и M6 из таблицы 16.2.

Как проверял. Взял за основу перечень `docs/plans/M9-requirements.md` и проверил его так: все тестовые файлы, на которые он ссылается, существуют (по моим 143 кодам ни один не пропал). Для каждого кода поискал его упоминание в `src` и `tests`. Выборочно сверил с кодом и названиями тестов подробности: пороги, сроки, пределы, экраны. Быстро прогнал три модульных файла: `tests/unit/sla.test.ts`, `tests/unit/widget-loader.test.ts`, `tests/unit/hdn-reply-address.test.ts` (38 тестов, все прошли). Интеграционные и браузерные тесты не запускал: им нужны база и долгий прогон.

Правило статусов. "Заглушка" ставлю, когда требование нельзя принять без внешнего сервиса: OIDC Smartup, Smartup Web и мобильное приложение, Telegram, приём почты через Resend и DNS, Claude API. Исходящие письма уведомлений (FR-NT-01..12) отмечены как "Сделано": логика очереди своя и проверена тестами, настоящая доставка через Resend - общий пункт 15.5 п. 7.

## 1. Сводка в цифрах

| Статус | Кодов |
|---|---|
| Сделано | 108 |
| Заглушка | 31 |
| Частично | 3 |
| Заблокировано владельцем | 1 |
| Не сделано | 0 |
| Изменено решением | 0 (уточнения решений 0012-0041 уже внесены в текст ТЗ 1.2; решение 0138 только добавляет простой сессии сотрудника к FR-ID-10, требование не меняет) |
| Всего | 143 |

Расхождения с `docs/plans/M9-requirements.md`. Там FR-ADM-08 и FR-AG-05 отмечены как "сделано", но в коде они сделаны частично (см. раздел 3). Ещё семь кодов перечень считает "сделано", а у меня это "заглушка", потому что их проверка упирается во внешний сервис: FR-SLA-07 (Telegram), FR-AG-11 (Claude), FR-WG-* для страницы хозяина (их перечень тоже ставит на заглушку). Сам перечень FR-I18N-08 указывает как частичное, это совпадает.

Сценарии и вехи: S2 и S3 сделаны; S4 сделан в ручном режиме; S1 и S10 на заглушке. M0-M3 сделаны, M4, M4b и M6 на заглушке.

## 2. Таблица требований

Пути кода даны относительно `src/modules/`, пути тестов относительно `tests/`.

### 7.1 Вход и организации (FR-ID)

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-ID-01 | Вход через Smartup OAuth/OIDC с PKCE | Заглушка | hdu/auth/smartup.ts, hdu/auth/sso-providers.ts; e2e/client-login.spec.ts. Ложный OIDC (`scripts/mock-oidc.mjs`), ждёт регистрации портала на серверах Smartup |
| FR-ID-02 | Реестр серверов Smartup, сервер по умолчанию | Сделано | hdu/core/servers.ts; integration/servers.test.ts |
| FR-ID-03 | Одна кнопка, адрес выделенного сервера в куке на год, список серверов не виден | Сделано | hdu/api/sso.ts (`SERVER_COOKIE_MAX_AGE` = 1 год); integration/sso-flow.test.ts |
| FR-ID-04 | Пользователь, организация и членство при первом входе | Заглушка | hdu/core/provision.ts; integration/sso-flow.test.ts, integration/provision.test.ts. Что Smartup передаёт как компанию, решает вопрос 43 |
| FR-ID-05 | Ссылка на email: 15 минут, один раз, вход по кнопке | Сделано | hdu/api/login-link.ts; integration/login-link.test.ts, e2e/login-link.spec.ts |
| FR-ID-06 | Одинаковый ответ формы входа | Сделано | hdu/api/login-link.ts; integration/login-link.test.ts |
| FR-ID-07 | Нет email: предложить адрес или Telegram | Сделано | hdu/core/email.ts; integration/email.test.ts |
| FR-ID-08 | Приглашения на 7 дней, выбор роли | Сделано | hdu/core/invitations.ts; integration/invitations.test.ts, e2e/invitations.spec.ts |
| FR-ID-09 | Сотрудник: пароль и TOTP, ссылка на 24 часа | Сделано | hdu/auth/options.ts, hdu/password-rules.ts, hdu/common-passwords.ts; e2e/staff-login.spec.ts |
| FR-ID-10 | Сессия клиента 30 дней, сотрудника 12 часов | Сделано | hdu/auth/options.ts; e2e/portal-access.spec.ts. Решение 0138 добавило закрытие сессии сотрудника при простое |
| FR-ID-11 | Список сессий, предел 20, "Завершить все другие" | Сделано | hdu/core/sessions.ts, hdu/api/sessions.ts (`SESSION_LIST_LIMIT = 20`); integration/sessions.test.ts |
| FR-ID-12 | Первый администратор портала создаётся командой консоли | Сделано | src/cli/commands.ts; integration/cli.test.ts |
| FR-ID-13 | Первого администратора клиента назначает care; соответствие ролей Smartup | Заглушка | hdu/api/servers.ts (`roleMap`), hdu/core/members.ts; integration/invitations.test.ts, integration/members.test.ts. Роли настоящего Smartup неизвестны |
| FR-ID-14 | Запасной вход по ссылке из бота Telegram, 10 минут | Заглушка | hdu/core/telegram.ts; integration/telegram-login.test.ts, e2e/telegram.spec.ts. Ложный Telegram, ждёт @SmartupSupportBot |

### 7.2 Обращения: сторона клиента (FR-TK)

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-TK-01 | Типы обращения, идея уходит в биржу идей | Сделано | hdt/core/tickets.ts; integration/tickets-create.test.ts |
| FR-TK-02 | Поля формы, тема из первых слов | Сделано | hdt/input.ts, hdt/core/tickets.ts; integration/tickets-create.test.ts |
| FR-TK-03 | Влияние на работу, предварительный P1-P4 | Сделано | hdt/core/sla.ts; integration/tickets-create.test.ts |
| FR-TK-04 | Видимость "Моя организация" / "Только я" | Сделано | hdt/core/tickets.ts; integration/tickets-create.test.ts |
| FR-TK-05 | Номер SUP-, начиная с 1001 | Сделано | drizzle, hdt/core/tickets.ts; integration/tickets-create.test.ts |
| FR-TK-06 | Список с фильтрами, правила поиска по номеру и тексту | Сделано | hdt/core/text-search.ts; integration/tickets-read.test.ts |
| FR-TK-07 | Страница обращения: окно 50 записей, предел 1000, заметки скрыты | Сделано | hdt/core/timeline.ts, hdt/pref.ts (`TIMELINE_PAGE`, `TIMELINE_MAX`); integration/tickets-read.test.ts |
| FR-TK-08 | Ответ на портале или письмом, файлы | Сделано | hdt/core/actions.ts; integration/tickets-actions.test.ts |
| FR-TK-09 | Подписка на обращение коллеги | Сделано | hdt/core/actions.ts; integration/tickets-actions.test.ts |
| FR-TK-10 | Подтверждение решения, автозакрытие через 5 рабочих дней | Сделано | hdt/core/housekeeping.ts; integration/housekeeping.test.ts |
| FR-TK-11 | Оценка 1-5, причина, оценка из письма | Сделано | hdt/csat-link.ts, hdt/api/csat-link.ts; integration/csat-link.test.ts, e2e/tickets.spec.ts |
| FR-TK-12 | Повторное открытие в течение 14 дней | Сделано | hdt/core/actions.ts; integration/tickets-actions.test.ts |
| FR-TK-13 | Вложения: пределы, антивирус, SVG/HTML запрещены | Сделано | hdc/filetype.ts, hdc/antivirus/clamav.ts, hdt/pref.ts (`MAX_VIDEO_BYTES`); integration/uploads.test.ts, e2e/tickets.spec.ts (EICAR) |
| FR-TK-14 | Благодарность не открывает решённое обращение | Сделано | hdt/core/thanks.ts; integration/housekeeping.test.ts, integration/hda-message-ai.test.ts. Уточнение через AI работает на заглушке Claude |
| FR-TK-15 | Напоминание через 3 рабочих дня, закрытие через 7 | Сделано | hdt/core/housekeeping.ts, hdt/api/timings.ts; integration/housekeeping.test.ts, integration/ticket-notify.test.ts |
| FR-TK-16 | Черновик сохраняется и восстанавливается | Сделано | unit/drafts.test.ts, e2e/tickets.spec.ts |
| FR-TK-17 | Линейка состояния, чей ход | Сделано | integration/tickets-read.test.ts, e2e/tickets.spec.ts |
| FR-TK-18 | Кнопки под ответом AI | Сделано | hdt/api/ai-feedback.ts; integration/hdt-ai-feedback.test.ts |

### 7.3 Рабочее место агента (FR-AG)

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-AG-01 | Очереди, счётчики, листание по ключу | Сделано | hdt/core/agent-queues.ts, hdt/core/agent-queue-keys.ts; integration/agent-queues.test.ts |
| FR-AG-02 | Взять, передать коллеге или на другую линию | Сделано | hdt/core/agent-actions.ts; integration/agent-actions.test.ts |
| FR-AG-03 | Ответ и заметка разного цвета | Сделано | hdt/core/agent-messages.ts, app/.../Composer.tsx; integration/agent-messages.test.ts, e2e/agent.spec.ts |
| FR-AG-04 | Смена полей пишется в историю | Сделано | hdt/core/agent-actions.ts; integration/agent-ticket.test.ts |
| FR-AG-05 | Боковая карточка: клиент, контекст, SLA, похожие обращения, решения | Частично | hdt/core/agent-ticket.ts, RelatedSolutions.tsx; integration/agent-ticket.test.ts, integration/hdk-suggest.test.ts. Блока "Похожие обращения" на странице обращения нет; похожие обращения есть только в инструменте MCP `similar_tickets` (hda/agent/tools/tickets.ts) |
| FR-AG-06 | Шаблоны, вызов "/код" | Сделано | hdr/core/templates.ts; integration/templates.test.ts, unit/template-picker.test.ts |
| FR-AG-07 | Объединение дублей | Сделано | hdt/core/merge.ts; integration/merge.test.ts |
| FR-AG-08 | Обращение от имени клиента | Сделано | hdt/api/staff-create.ts; integration/staff-create.test.ts |
| FR-AG-09 | Итог при закрытии | Сделано | hdt/core/agent-actions.ts; integration/agent-actions.test.ts |
| FR-AG-10 | Поиск по всем обращениям | Сделано | hdt/core/text-search.ts; integration/search-staff.test.ts |
| FR-AG-11 | Кнопка "Перевести" (только для агента) | Заглушка | hda/api/translate.ts; integration/hda-message-ai.test.ts. Перевод делает Claude, работает на заглушке |
| FR-AG-12 | Присутствие, печатает, что изменилось | Сделано | hdt/schema.ts (`hdt_ticket_presence`), hdt/core/changes.ts; integration/stale-actions.test.ts, e2e/agent.spec.ts |
| FR-AG-13 | Отложить до даты, пометка при возврате | Сделано | hdt/core/housekeeping.ts; integration/snooze-returned.test.ts, e2e/agent.spec.ts |
| FR-AG-14 | Именованные списки фильтров | Сделано | hdt/schema.ts (`hdt_saved_filters`); integration/agent-queues.test.ts |
| FR-AG-15 | Макросы | Сделано | hdw/core/macros.ts; integration/macros.test.ts, e2e/macros.spec.ts |
| FR-AG-16 | Упоминание "@" в заметке | Сделано | hdt/schema.ts (`hdt_mentions`); integration/staff-notify.test.ts |
| FR-AG-17 | "Отправить и к следующему" | Сделано | integration/agent-queues.test.ts, e2e/agent.spec.ts |
| FR-AG-18 | Сортировка "клиент ждёт дольше всего" | Сделано | hdt/core/agent-queues.ts; integration/agent-queues.test.ts |
| FR-AG-19 | Очередь "После AI", "AI ответил, клиент молчит" | Сделано | hdt/core/agent-queues.ts; integration/hda-review.test.ts |
| FR-AG-20 | Массовые действия до 100 | Сделано | hdt/api/bulk.ts, hdp/api/links.ts (`BULK_MAX = 100`); integration/merge.test.ts, integration/hdp-links.test.ts |
| FR-AG-21 | Черновик агента на сервере | Сделано | unit/drafts.test.ts, integration/agent-messages.test.ts |
| FR-AG-22 | Теги только для сотрудников | Сделано | hdt/core/tags.ts; integration/tags.test.ts, e2e/tags.spec.ts |
| FR-AG-23 | Очередь "Неопознанные" | Сделано | hdt/core/unidentified.ts; integration/unidentified.test.ts |

### 7.4 SLA (FR-SLA)

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-SLA-01 | Настройки без кода, значения по умолчанию | Сделано | hdr/core/sla-config.ts; integration/sla-config.test.ts |
| FR-SLA-02 | Влияние даёт P1-P4 | Сделано | hdt/core/sla.ts; integration/ticket-sla.test.ts |
| FR-SLA-03 | Смена приоритета пересчитывает сроки от создания | Сделано | integration/ticket-sla.test.ts ("агент сменил P3 на P1") |
| FR-SLA-04 | Что останавливает срок первого ответа | Сделано | integration/agent-messages.test.ts, integration/hdt-ai-state.test.ts |
| FR-SLA-05 | Пауза срока решения | Сделано | hdt/sla.ts; integration/ticket-sla.test.ts, unit/sla.test.ts |
| FR-SLA-06 | Подсветка за 20%, нарушение отмечается один раз | Сделано | hdt/core/housekeeping.ts; integration/housekeeping.test.ts, unit/sla-badge.test.tsx |
| FR-SLA-07 | Дежурным о P1: письмо и служебный Telegram | Заглушка | hdn/core/oncall.ts, hdt/core/automation.ts; unit/hdn-oncall.test.ts, integration/mail-settings.test.ts. Telegram и почта на ложных сервисах; служебного чата нет (M4-report, "Что нужно от владельца", п. 3) |
| FR-SLA-08 | Какой срок видит клиент, пояс календаря | Сделано | integration/ticket-sla.test.ts, e2e/tickets.spec.ts |
| FR-SLA-09 | Регулярное обновление "В разработке" | Сделано | hdt/core/housekeeping.ts, hdt/core/notify.ts; integration/housekeeping.test.ts |
| FR-SLA-10 | Срок после передачи от AI | Сделано | integration/hda-review.test.ts |
| FR-SLA-11 | Пауза, пока клиент реагирует на ответ AI | Сделано | integration/hdt-ai-state.test.ts |
| FR-SLA-12 | Праздники списком, напоминание 1 декабря | Сделано | hdr/util.ts (`parseHolidays`), hdt/core/housekeeping.ts (`holidaysReminderTx`); integration/sla-config.test.ts. Список праздников на 2027 год вносит владелец |

Таблица 11.7 покрыта полностью: 11 случаев в `tests/unit/sla.test.ts`, случай "P3 на P1" в `tests/integration/ticket-sla.test.ts`.

### 7.6 Виджет (FR-WG)

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-WG-01 | Один тег script и `SmartupHub.init` | Заглушка | src/widget/loader.js; unit/widget-loader.test.ts, e2e/widget-report.spec.ts. Проверено на демонстрационной странице хозяина, ждёт сборки Smartup Web |
| FR-WG-02 | Интерфейс в iframe с домена портала | Сделано | src/ui/widget/WidgetFrame.tsx; e2e/widget-host.spec.ts |
| FR-WG-03 | Контекст от Smartup | Заглушка | integration/embed-widget.test.ts. Поля задаёт ложный хозяин |
| FR-WG-04 | Подписанный токен контекста (режим A), режим B | Заглушка | hdu/core/context-token.ts, hdu/core/embed-token.ts; integration/embed-session.test.ts, integration/widget-mode-b.test.ts. Выпуск токена сервером Smartup не сделан |
| FR-WG-05 | Режим A без логина | Заглушка | integration/embed-session.test.ts |
| FR-WG-06 | Режимы "Сообщить об ошибке" и "Мои обращения" | Сделано | src/ui/widget/ReportView.tsx, TicketsView.tsx; e2e/widget-tickets.spec.ts |
| FR-WG-07 | `reportError` показывает уведомление | Заглушка | src/widget/loader.js; e2e/widget-report.spec.ts. Нужен вызов из обработчика ошибок Smartup |
| FR-WG-08 | Страница для мобильного приложения | Заглушка | src/ui/widget/MobileApp.tsx; e2e/widget-mobile.spec.ts. Нужно приложение Smartup |
| FR-WG-09 | Встраивание только для серверов из реестра | Сделано | integration/widget-registry.test.ts, e2e/security-headers.spec.ts (`frame-ancestors 'none'` на остальных страницах) |
| FR-WG-10 | Загрузчик не больше 15 КБ в сжатом виде | Сделано | unit/widget-loader.test.ts (gzip не больше 15 * 1024) |

### 7.8 Уведомления и почта (FR-NT)

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-NT-01 | Виды писем клиенту | Сделано | hdn/mail/render.ts, hdt/core/notify.ts; integration/ticket-notify.test.ts, integration/hdi-notices.test.ts |
| FR-NT-02 | Письма на языке пользователя | Сделано | unit/hdn-mail-render.test.ts, integration/notifications.test.ts |
| FR-NT-03 | Колокольчик, очистка через 90 дней | Сделано | hdn/core/notifications.ts (`READ_NOTIFICATION_DAYS = 90`); integration/notifications.test.ts, e2e/notifications.spec.ts |
| FR-NT-04 | Настройка писем, почту о своих выключить только при Telegram | Сделано | integration/notification-channels.test.ts |
| FR-NT-05 | Ответ письмом, цитата отрезается | Сделано | hdn/inbound/email-text.ts; integration/email-reply.test.ts, unit/hdn-email-text.test.ts |
| FR-NT-06 | Подписанный адрес ответа | Сделано | hdn/inbound/reply-address.ts; unit/hdn-reply-address.test.ts (прогнан) |
| FR-NT-07 | Чужой адрес отправителя: заметка на проверку | Сделано | integration/email-reply.test.ts |
| FR-NT-08 | Проверка вложений письма | Сделано | integration/email-files.test.ts, integration/email-reply.test.ts |
| FR-NT-09 | Письмо в той же транзакции, повторы | Сделано | hdn/core/outbox.ts; integration/outbox.test.ts |
| FR-NT-10 | Без заметок и чужих обращений | Сделано | integration/ticket-notify.test.ts |
| FR-NT-11 | Письмо с ответом AI и кнопками | Сделано | hdt/ai-link.ts; integration/hdt-ai-link.test.ts |
| FR-NT-12 | Отдельный вид письма по известной проблеме | Сделано | integration/hdp-broadcasts.test.ts |
| FR-NT-13 | Привязка Telegram кодом | Заглушка | hdu/core/telegram.ts; integration/telegram-link.test.ts, e2e/telegram.spec.ts. Ждёт @SmartupSupportBot |
| FR-NT-14 | Уведомления в Telegram, выбор каналов | Заглушка | hdn/telegram.ts; integration/notification-channels.test.ts, e2e/telegram-notify.spec.ts |
| FR-NT-15 | Короткое сообщение бота | Заглушка | hdn/core/telegram-text.ts; unit/hdn-telegram-text.test.ts, integration/telegram-notify.test.ts |
| FR-NT-16 | Бот принимает только привязку, отвязку и язык | Заглушка | hdn/core/telegram-updates.ts; integration/telegram-webhook.test.ts |

### 7.10 Администрирование (FR-ADM)

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-ADM-01 | Реестр серверов: добавление, отключение, проверка связи | Сделано | settings/servers; integration/servers.test.ts |
| FR-ADM-02 | Организации, роли, категория, отключение AI | Сделано | hdu/schema.ts (`is_ai_enabled`); integration/members.test.ts, e2e/organizations.spec.ts |
| FR-ADM-03 | Сотрудники: приглашение, блокировка, сброс 2FA | Сделано | hdu/api/staff-admin.ts; integration/staff-admin.test.ts, e2e/settings-staff.spec.ts |
| FR-ADM-04 | Справочник модулей, `hub modules:import` | Сделано | hdr/api/import.ts; integration/catalog-settings.test.ts. Файл выгрузки модулей даёт владелец (15.5 п. 9) |
| FR-ADM-05 | Настройки SLA, рабочего времени и праздников | Сделано | settings/sla; integration/sla-config.test.ts |
| FR-ADM-06 | Шаблоны ответов | Сделано | settings/templates; integration/templates.test.ts |
| FR-ADM-07 | Журнал аудита только на чтение | Сделано | settings/audit; integration/audit.test.ts, e2e/settings-audit.spec.ts |
| FR-ADM-08 | Очередь писем: отправленные, ошибки доставки, входящие на проверке | Частично | В `src/app/[locale]/(agent)/agent/settings/mail/page.tsx` есть адреса поддержки, дежурные, сроки и список отклонённых как спам. Экрана очереди исходящих и входящих писем нет: в `src/app` нет ни одного обращения к `outbox`. По M4-report экран переносили на M8, но ни в плане, ни в отчёте M8 его нет. Сейчас видна только отметка "Письмо не доставлено" у ответа сотрудника (integration/unidentified.test.ts) |
| FR-ADM-09 | Настройки AI-помощника | Сделано | settings/ai; integration/hda-limits.test.ts, e2e/ai-settings.spec.ts |
| FR-ADM-10 | Правила и макросы: порядок, пробный прогон, журнал | Сделано | settings/rules, settings/macros; integration/rules-admin.test.ts, integration/macros.test.ts |
| FR-ADM-11 | Разрешённые адреса вебхуков | Сделано | settings/webhooks; integration/webhooks.test.ts, e2e/webhooks.spec.ts |
| FR-ADM-12 | Объявления и известные проблемы | Сделано | agent/announcements, agent/problems; integration/hdp-announcements.test.ts, integration/hdp-problems.test.ts |
| FR-ADM-13 | Токены AI-сотрудников | Сделано | settings/agents; integration/hda-agent-tokens.test.ts, e2e/agent-tokens.spec.ts |
| FR-ADM-14 | Почта: адрес приёма, домены, спам | Сделано | settings/mail; integration/mail-settings.test.ts |
| FR-ADM-15 | Очередь "Знания из кода" | Сделано | agent/code-knowledge; integration/hda-code-queue.test.ts, e2e/code-knowledge.spec.ts |

### 7.11 Языки (FR-I18N)

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-I18N-01 | ru, uz (латиница), en | Сделано | messages/{ru,uz,en}.json, src/i18n/locales.ts; e2e/locales.spec.ts |
| FR-I18N-02 | Строк в компонентах нет | Сделано | scripts/checks; unit/checks/ui-rules.test.ts |
| FR-I18N-03 | Новый язык одной записью, CI ищет недостающие ключи | Сделано | src/i18n/locales.ts (три строки в одном файле); unit/checks/messages.test.ts |
| FR-I18N-04 | ICU MessageFormat | Сделано | src/i18n/icu.ts; unit/checks/messages.test.ts |
| FR-I18N-05 | Цепочки запасных языков | Сделано | src/i18n/locales.ts (`FALLBACKS`), src/i18n/messages.ts; unit/i18n/messages.test.ts |
| FR-I18N-06 | Порядок выбора языка | Сделано | src/i18n/resolve-locale.ts; unit/i18n/resolve-locale.test.ts. Решение 0160 добавило язык профиля после входа |
| FR-I18N-07 | Обращения не переводятся, решения и идеи переводятся | Сделано | integration/hdk-translations.test.ts |
| FR-I18N-08 | Даты по языку и часовому поясу пользователя | Частично | src/i18n/format.ts: все даты по Asia/Tashkent, пояса пользователя нет. Решение 0160 п. 4; в решении 0181 (строка 9) ждёт выбора владельца |
| FR-I18N-09 | Логические свойства CSS | Сделано | unit/checks/ui-rules.test.ts |
| FR-I18N-10 | Скрипт предварительного перевода через Claude | Заглушка | hda/api/ui-translate.ts, `hub i18n:pretranslate`; unit/hda-ui-translate.test.ts. Решение 0161, нужен ключ Anthropic |

### 7.19 Линии (FR-LINE)

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-LINE-01 | У обращения всегда есть линия, исполнитель или очередь, сроки | Сделано | hdt/core/lines.ts; integration/lines.test.ts |
| FR-LINE-02 | SLA для любого канала, у идей сроков нет | Сделано | integration/ticket-sla.test.ts, integration/email-new-ticket.test.ts |
| FR-LINE-03 | Передача на L2 с обязательной запиской | Сделано | hdt/api/lines.ts; integration/lines.test.ts, e2e/agent.spec.ts |
| FR-LINE-04 | Возврат на L1 с пояснением | Сделано | integration/lines.test.ts |
| FR-LINE-05 | Срок перед клиентом не меняется | Сделано | integration/lines.test.ts |
| FR-LINE-06 | Внутренний срок "взять в работу" | Сделано | integration/lines.test.ts, integration/pickup-setting.test.ts |
| FR-LINE-07 | Клиент не видит слов "линия" и "эскалация" | Сделано | integration/lines.test.ts, integration/agent-messages.test.ts |
| FR-LINE-08 | Показатели по линиям | Сделано | hdt/core/metrics.ts (`lineEventsTx`); integration/metrics.test.ts, integration/ai-metrics.test.ts |
| FR-LINE-09 | Один вопрос - одно обращение, номер в теме | Сделано | integration/email-reply.test.ts, integration/merge.test.ts |
| FR-LINE-10 | Памятки "что проверить до передачи" | Сделано | hdr/core/playbooks.ts; integration/lines.test.ts |

### 7.20 Обращения по почте (FR-EM)

Логика сделана и проверена тестами. Приём писем идёт через вебхук ложного Resend, поэтому статус "Заглушка" (15.5 пп. 7, 16).

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-EM-01 | Письмо создаёт обращение, подтверждение с номером | Заглушка | hdt/core/email-intake.ts, hdn/core/inbound.ts; integration/email-new-ticket.test.ts, e2e/email.spec.ts |
| FR-EM-02 | Привязка к обращению: адрес, заголовки, номер в теме | Заглушка | integration/email-reply.test.ts |
| FR-EM-03 | Опознание отправителя | Заглушка | hdn/inbound/auth-results.ts; integration/email-new-ticket.test.ts, unit/hdn-auth-results.test.ts. Перед production нужна проверка подделки DMARC на staging (M4-report) |
| FR-EM-04 | Неизвестный адрес: "Неопознанные" | Заглушка | integration/unidentified.test.ts |
| FR-EM-05 | Неопознанному только номер | Заглушка | integration/email-new-ticket.test.ts |
| FR-EM-06 | Домены организаций, гость | Заглушка | hdu/core/domains.ts; integration/mail-settings.test.ts |
| FR-EM-07 | SPF/DKIM/DMARC, автоответы, петли | Заглушка | hdn/inbound/classify.ts; unit/hdn-classify.test.ts, integration/email-reply.test.ts |
| FR-EM-08 | Вложения письма | Заглушка | integration/email-reply.test.ts, integration/email-files.test.ts |
| FR-EM-09 | Копия на коллег становится наблюдателями | Заглушка | integration/email-new-ticket.test.ts |
| FR-EM-10 | По умолчанию P3, AI предлагает тип и модуль | Заглушка | integration/email-new-ticket.test.ts. AI-разбор на заглушке Claude |
| FR-EM-11 | Обращение из почты видно в портале | Заглушка | e2e/email.spec.ts (S10) |
| FR-EM-12 | AI отвечает на почтовые обращения, ссылки в письме | Заглушка | hdt/ai-link.ts; integration/hdt-ai-link.test.ts. Claude и Resend на заглушке |
| FR-EM-13 | Переадресация действующего адреса поддержки | Заблокировано владельцем | Кода не требует. Нужна переадресация support@greenwhite.uz и support@smartup24.com (M4-report, "Что нужно от владельца", п. 2; 15.5 п. 16) |
| FR-EM-14 | Адрес приёма, подсказка DNS, тестовое письмо | Заглушка | settings/mail/SupportAddresses.tsx; integration/mail-settings.test.ts. Настоящая проверка ждёт DNS и Resend |
| FR-EM-15 | Письмо в текст без скрытого HTML и цитат | Заглушка | hdn/inbound/email-text.ts; unit/hdn-email-hidden.test.ts, unit/hdn-email-text.test.ts |

### Сценарии раздела 6

| Сценарий | Статус | Где |
|---|---|---|
| S1. Ошибка в Smartup, подсказка, обращение | Заглушка | e2e/widget-host.spec.ts (S1 в режимах A и B), e2e/widget-report.spec.ts. Демонстрационная страница вместо Smartup Web; векторы и Claude на заглушке |
| S2. Обращение с портала | Сделано | e2e/tickets.spec.ts ("S2: вход, ..."); похожие решения при наборе: hdk/api/suggest.ts, tickets/new/NewTicketForm.tsx |
| S3. Агент обрабатывает обращение | Сделано | e2e/agent.spec.ts ("приёмка M3, сценарий S3", "цикл S3 с клавиатуры") |
| S4. Передача в разработку | Сделано в ручном режиме | integration/dev-tasks.test.ts (передача, "В разработке", напоминание при закрытии задачи), e2e/dev-tasks.spec.ts. Адаптер API таск-менеджера hdw/dev-tracker/smartup.ts проверен только на ложном сервере, API Smartup нет |
| S10. Обращение по почте | Заглушка | e2e/email.spec.ts ("сценарий S10 и 16"). Ложный Resend, ответ AI на заглушке Claude |

### Вехи 16.2

| Веха | Критерий готовности | Статус | Где |
|---|---|---|---|
| M0 | Подъём одной командой, CI, главная на трёх языках, `/api/ready` | Сделано | `pnpm dev:up` (scripts/dev-up.mjs), compose.yaml, .github/workflows/ci.yml, src/app/api/ready/route.ts, e2e/locales.spec.ts. Зелёный CI на GitHub не проверял |
| M1 | Вход через ложный OIDC с созданием организации, без 2FA сотрудник не входит, без актора пусто | Сделано | e2e/client-login.spec.ts, e2e/staff-login.spec.ts, integration/isolation/ |
| M2 | S2, строки изоляции, EICAR не скачивается | Сделано | e2e/tickets.spec.ts (S2, EICAR), integration/isolation/, integration/attachment-scan.test.ts |
| M3 | S3, таблица 11.7, запрещённый переход, передача без записки | Сделано | e2e/agent.spec.ts, unit/sla.test.ts, integration/agent-actions.test.ts, integration/lines.test.ts |
| M4 | Письмо после фиксации, S10, ответ в то же обращение, неверная подпись, автоответ | Заглушка | integration/outbox.test.ts, e2e/email.spec.ts, integration/email-reply.test.ts. Всё на ложном Resend |
| M4b | Пользователь без email привязывает Telegram, уведомление, вход из бота, нет дубля | Заглушка | e2e/telegram-notify.spec.ts ("сценарий M4b"), e2e/telegram.spec.ts, integration/telegram-webhook.test.ts. Ложный Telegram |
| M6 | S1 в режимах A и B на демонстрационной странице, повторный токен отклонён, чужой сайт не встраивает | Заглушка | e2e/widget-host.spec.ts, integration/embed-session.test.ts ("повторный токен отклоняется"). По 16.2 достаточно демонстрационной страницы; со Smartup Web не проверено (15.5 п. 11) |

## 3. Не сделано и частично

| Код | Что не так | Важность для пилота | Что нужно, чтобы закрыть |
|---|---|---|---|
| FR-ADM-08 | Нет экрана очереди писем: отправленные, ошибки доставки, входящие на проверке. Экран отложили в M4 на M8 и потеряли. Перечень M9 ошибочно отмечает его как "сделано" | средняя: на пилоте с настоящей почтой сотрудник не увидит застрявшие и недоставленные письма; сигнал `outbox.state` идёт только в журнал | Страница в settings/mail или отдельная: список строк очереди исходящих по статусу с причиной и повтором, входящие на проверке и отклонённые. Исправить строку в `docs/plans/M9-requirements.md` |
| FR-AG-05 | На странице обращения нет блока "Похожие обращения": есть только связанные решения, известная проблема и знания из кода | средняя: дубли и массовые ошибки сотрудник ищет вручную; отчасти помогает блок известной проблемы по сигнатуре | Блок похожих обращений по сигнатуре и тексту на странице обращения (запрос можно взять у инструмента MCP `similar_tickets`) либо запись в docs/decisions о сокращении требования |
| FR-I18N-08 | Даты у клиента всегда по Ташкенту, часового пояса пользователя нет | низкая: все клиенты пилота в Узбекистане | Владелец выбирает вариант из решения 0160 п. 4 (кука пояса браузера, пояс в профиле или Ташкент с подписью пояса) |
| FR-EM-13 | Переадресация действующих адресов поддержки на адрес приёма (блокирует владелец) | высокая для приёма почты на пилоте | Владелец делает переадресацию после DNS и Resend, затем проверка на экране "Уведомления и почта" |

Требования на заглушке (31) закрываются внешними шагами, кода они не требуют:
- OIDC Smartup (FR-ID-01, 04, 13): регистрация портала на серверах Smartup и ответ на вопрос 43;
- Telegram (FR-ID-14, FR-NT-13..16, FR-SLA-07): токен @SmartupSupportBot и служебный чат дежурных;
- Smartup Web и мобильное приложение (FR-WG-01, 03, 04, 05, 07, 08): выпуск токена контекста и встраивание в тестовую сборку;
- Resend и DNS (FR-EM-01..12, 14, 15): записи DNS, вебхук, проверка подделки DMARC на staging;
- ключ Anthropic (FR-AG-11, FR-I18N-10, AI-часть FR-TK-14 и FR-EM-10/12).
Важность высокая у всех, кроме FR-I18N-10 (низкая) и FR-AG-11 (средняя).

## 4. Что не удалось проверить

- Интеграционные (205 файлов) и браузерные (84 файла) тесты не запускал: им нужны база и долгий прогон. Что они проходят, принято по отчётам вех и существованию файлов. Прогнаны только три модульных файла.
- Зелёный CI на GitHub для c6b8f58 не проверял, внешний доступ к GitHub не использовал.
- Каждую подробность длинных требований (FR-TK-13, FR-AG-01, FR-AG-12, FR-ID-09 и подобных) не сверял построчно. Проверены ключевые числа и наличие тестов с нужными названиями.
- Работу настоящих реализаций внешних сервисов (hdn/resend.ts, hdn/telegram.ts, hda/client/anthropic.ts, hdu/auth/smartup.ts, hdw/dev-tracker/smartup.ts) с живыми сервисами проверить нельзя: нет ключей и серверов.
- Вёрстку и цвета (например, различимость режимов ответа в FR-AG-03) глазами не смотрел.
