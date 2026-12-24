# Smartup Hub. Экраны, формы и диалоги

[Факт] По коду найдено 168 страниц, 420 мест с формами и 69 мест с диалогами, подтверждениями и панелями.

Пересборка из корня проекта командой `node scripts/docs/hub-screens.mjs`. Источник названий задач и кодов страниц - [UX9](../plans/UX9-report.md). [Порядок проработки](smartup-hub.md).

В адресах указан русский язык. Параметры в скобках заменяются тестовыми значениями. Переадресации и служебные страницы включены. Роль обозначает сценарий просмотра, права проверяет сервер.

Форма считается один раз на место в JSX, даже если повторяется в каждой строке. Диалог с формой попадает в оба раздела. Привязка к страницам идёт по импортам, включая отложенные. Условные ветки могут быть скрыты. Общие оболочки разбираются отдельно от страниц. Виджеты без элемента form, конечные точки API и состояния одной страницы не считаются отдельными формами.

| Раздел | Страницы | Формы в файлах раздела |
| --- | ---: | ---: |
| Кабинет клиента | 23 | 33 |
| Рабочее место сотрудника и руководителя | 110 | 350 |
| Вход и доступ | 9 | 14 |
| Открытая часть | 11 | 0 |
| Встроенный интерфейс | 7 | 0 |
| Подготовка кабинета | 3 | 3 |
| Разработка | 4 | 0 |
| Служебные страницы | 1 | 0 |
| Общие компоненты вне групп маршрутов | 0 | 20 |

## Кабинет клиента

| Код | Адрес | Задача | Роль | Формы по импортам |
| --- | --- | --- | --- | ---: |
| [p131](<../../src/app/[locale]/(portal)/(home)/page.tsx>) | `/ru` | Описать проблему и выбрать канал | Клиент | 4 |
| [p145](<../../src/app/[locale]/(portal)/announcements/page.tsx>) | `/ru/announcements` | Прочитать объявления | Клиент | 1 |
| [p148](<../../src/app/[locale]/(portal)/chat/page.tsx>) | `/ru/chat` | Начать чат с поддержкой | Клиент | 1 |
| [p132](<../../src/app/[locale]/(portal)/help/(home)/page.tsx>) | `/ru/help` | Найти решение в кабинете | Клиент | 1 |
| [p134](<../../src/app/[locale]/(portal)/help/a/[ref]/page.tsx>) | `/ru/help/a/[ref]` | Прочитать инструкцию | Клиент | 4 |
| [p135](<../../src/app/[locale]/(portal)/help/a/[ref]/print/page.tsx>) | `/ru/help/a/[ref]/print` | Открыть печатную версию | Клиент | 0 |
| [p004](<../../src/app/[locale]/(portal)/help/releases/[version]/page.tsx>) | `/ru/help/releases/[version]` | Посмотреть изменения версии | Клиент | 0 |
| [p003](<../../src/app/[locale]/(portal)/help/releases/page.tsx>) | `/ru/help/releases` | Найти обновления в кабинете | Клиент | 2 |
| [p133](<../../src/app/[locale]/(portal)/help/s/[ref]/page.tsx>) | `/ru/help/s/[ref]` | Выбрать статью раздела | Клиент | 2 |
| [p136](<../../src/app/[locale]/(portal)/help/search/page.tsx>) | `/ru/help/search` | Найти ответ по тексту | Клиент | 1 |
| [p139](<../../src/app/[locale]/(portal)/ideas/[number]/edit/page.tsx>) | `/ru/ideas/[number]/edit` | Изменить свою идею | Клиент | 2 |
| [p138](<../../src/app/[locale]/(portal)/ideas/[number]/page.tsx>) | `/ru/ideas/[number]` | Открыть идею | Клиент | 3 |
| [p140](<../../src/app/[locale]/(portal)/ideas/cycles/page.tsx>) | `/ru/ideas/cycles` | Проверить отбор месяца | Клиент | 0 |
| [p141](<../../src/app/[locale]/(portal)/ideas/new/page.tsx>) | `/ru/ideas/new` | Предложить улучшение | Клиент | 2 |
| [p137](<../../src/app/[locale]/(portal)/ideas/page.tsx>) | `/ru/ideas` | Найти идею | Клиент | 2 |
| [p143](<../../src/app/[locale]/(portal)/notifications/[id]/page.tsx>) | `/ru/notifications/[id]` | Перейти из уведомления | Клиент | 0 |
| [p142](<../../src/app/[locale]/(portal)/notifications/page.tsx>) | `/ru/notifications` | Прочитать уведомления | Клиент | 2 |
| [p144](<../../src/app/[locale]/(portal)/org/page.tsx>) | `/ru/org` | Проверить участников организации | Клиент | 6 |
| [p146](<../../src/app/[locale]/(portal)/problems/page.tsx>) | `/ru/problems` | Проверить известные проблемы | Клиент | 2 |
| [p147](<../../src/app/[locale]/(portal)/settings/page.tsx>) | `/ru/settings` | Настроить профиль и каналы | Клиент | 11 |
| [p149](<../../src/app/[locale]/(portal)/tickets/(list)/page.tsx>) | `/ru/tickets` | Найти обращение и статус | Клиент | 2 |
| [p150](<../../src/app/[locale]/(portal)/tickets/[number]/page.tsx>) | `/ru/tickets/[number]` | Проверить, чей ход, и ответить | Клиент | 10 |
| [p151](<../../src/app/[locale]/(portal)/tickets/new/page.tsx>) | `/ru/tickets/new` | Описать новое обращение | Клиент | 2 |

## Рабочее место сотрудника и руководителя

| Код | Адрес | Задача | Роль | Формы по импортам |
| --- | --- | --- | --- | ---: |
| [p008](<../../src/app/[locale]/(agent)/agent/[...rest]/page.tsx>) | `/ru/agent/[...rest]` | Вернуться с неверного адреса | Админ | 0 |
| [p007](<../../src/app/[locale]/(agent)/agent/account/page.tsx>) | `/ru/agent/account` | Проверить профиль сотрудника | Админ | 7 |
| [p043](<../../src/app/[locale]/(agent)/agent/ai-review/page.tsx>) | `/ru/agent/ai-review` | Разобрать ответ AI | Админ | 3 |
| [p026](<../../src/app/[locale]/(agent)/agent/announcements/page.tsx>) | `/ru/agent/announcements` | Управлять объявлениями | Админ | 3 |
| [p030](<../../src/app/[locale]/(agent)/agent/calls/[callId]/page.tsx>) | `/ru/agent/calls/[callId]` | Проверить итог звонка | Админ | 12 |
| [p029](<../../src/app/[locale]/(agent)/agent/calls/page.tsx>) | `/ru/agent/calls` | Найти звонок | Админ | 6 |
| [p031](<../../src/app/[locale]/(agent)/agent/calls/voice/[attachmentId]/page.tsx>) | `/ru/agent/calls/voice/[attachmentId]` | Прочитать расшифровку | Админ | 2 |
| [p032](<../../src/app/[locale]/(agent)/agent/candidates/[id]/page.tsx>) | `/ru/agent/candidates/[id]` | Подготовить решение из кандидата | Админ | 3 |
| [p027](<../../src/app/[locale]/(agent)/agent/candidates/page.tsx>) | `/ru/agent/candidates` | Найти кандидата в решения | Админ | 2 |
| [p028](<../../src/app/[locale]/(agent)/agent/chats/page.tsx>) | `/ru/agent/chats` | Открыть ожидающий чат | Админ | 2 |
| [p023](<../../src/app/[locale]/(agent)/agent/client-care/[caseId]/page.tsx>) | `/ru/agent/client-care/[caseId]` | Записать контакт и назначить проверку | Админ | 3 |
| [p022](<../../src/app/[locale]/(agent)/agent/client-care/page.tsx>) | `/ru/agent/client-care` | Найти дело с риском ухода | Админ | 3 |
| [p160](<../../src/app/[locale]/(agent)/agent/client-care/prevention/page.tsx>) | `/ru/agent/client-care/prevention` | Настроить предупреждения об оттоке | Руководитель | 4 |
| [p161](<../../src/app/[locale]/(agent)/agent/client-care/preview/page.tsx>) | `/ru/agent/client-care/preview` | Проверить результаты пробного расчёта | Руководитель | 1 |
| [p162](<../../src/app/[locale]/(agent)/agent/client-care/report/page.tsx>) | `/ru/agent/client-care/report` | Разобрать уходы и продления за месяц | Руководитель | 3 |
| [p036](<../../src/app/[locale]/(agent)/agent/code-knowledge/[key]/page.tsx>) | `/ru/agent/code-knowledge/[key]` | Принять решение по записи | Админ | 4 |
| [p038](<../../src/app/[locale]/(agent)/agent/code-knowledge/modules/page.tsx>) | `/ru/agent/code-knowledge/modules` | Проверить карту модулей | Админ | 2 |
| [p035](<../../src/app/[locale]/(agent)/agent/code-knowledge/page.tsx>) | `/ru/agent/code-knowledge` | Проверить список знаний из кода | Админ | 2 |
| [p037](<../../src/app/[locale]/(agent)/agent/code-knowledge/scans/page.tsx>) | `/ru/agent/code-knowledge/scans` | Посмотреть историю сканирования | Админ | 1 |
| [p163](<../../src/app/[locale]/(agent)/agent/contacts/page.tsx>) | `/ru/agent/contacts` | Найти контакт и выполнить обзвон | Сотрудник | 42 |
| [p040](<../../src/app/[locale]/(agent)/agent/dev-tasks/page.tsx>) | `/ru/agent/dev-tasks` | Найти связанную задачу | Админ | 6 |
| [p034](<../../src/app/[locale]/(agent)/agent/digests/[id]/page.tsx>) | `/ru/agent/digests/[id]` | Открыть сводку | Админ | 1 |
| [p033](<../../src/app/[locale]/(agent)/agent/digests/page.tsx>) | `/ru/agent/digests` | Отобрать сводки | Админ | 2 |
| [p010](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx>) | `/ru/agent/ideas/[number]` | Проверить и обработать идею | Админ | 9 |
| [p011](<../../src/app/[locale]/(agent)/agent/ideas/cycles/page.tsx>) | `/ru/agent/ideas/cycles` | Посмотреть отбор месяца | Админ | 1 |
| [p009](<../../src/app/[locale]/(agent)/agent/ideas/page.tsx>) | `/ru/agent/ideas` | Отобрать идеи | Админ | 2 |
| [p103](<../../src/app/[locale]/(agent)/agent/kb/attention/page.tsx>) | `/ru/agent/kb/attention` | Отобрать устаревшие материалы | Админ | 2 |
| [p092](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/page.tsx>) | `/ru/agent/kb/blocks/[id]` | Проверить версию блока | Админ | 7 |
| [p091](<../../src/app/[locale]/(agent)/agent/kb/blocks/page.tsx>) | `/ru/agent/kb/blocks` | Найти общий блок | Админ | 2 |
| [p097](<../../src/app/[locale]/(agent)/agent/kb/comments/page.tsx>) | `/ru/agent/kb/comments` | Прочитать отзыв клиента | Админ | 4 |
| [p099](<../../src/app/[locale]/(agent)/agent/kb/gaps/page.tsx>) | `/ru/agent/kb/gaps` | Найти вопросы без ответа | Админ | 5 |
| [p101](<../../src/app/[locale]/(agent)/agent/kb/glossary/page.tsx>) | `/ru/agent/kb/glossary` | Проверить термин | Админ | 3 |
| [p104](<../../src/app/[locale]/(agent)/agent/kb/imports/page.tsx>) | `/ru/agent/kb/imports` | Проверить импорт | Админ | 4 |
| [p102](<../../src/app/[locale]/(agent)/agent/kb/links/page.tsx>) | `/ru/agent/kb/links` | Найти ссылку статьи | Админ | 2 |
| [p093](<../../src/app/[locale]/(agent)/agent/kb/media/page.tsx>) | `/ru/agent/kb/media` | Найти медиафайл | Админ | 5 |
| [p090](<../../src/app/[locale]/(agent)/agent/kb/new/page.tsx>) | `/ru/agent/kb/new` | Создать статью | Админ | 2 |
| [p089](<../../src/app/[locale]/(agent)/agent/kb/page.tsx>) | `/ru/agent/kb` | Отобрать статьи | Админ | 3 |
| [p098](<../../src/app/[locale]/(agent)/agent/kb/review/[number]/page.tsx>) | `/ru/agent/kb/review/[number]` | Согласовать статью | Админ | 8 |
| [p087](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/page.tsx>) | `/ru/agent/kb/spaces/[code]` | Проверить доступ пространства | Админ | 13 |
| [p088](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/sections/[number]/page.tsx>) | `/ru/agent/kb/spaces/[code]/sections/[number]` | Упорядочить раздел | Админ | 2 |
| [p086](<../../src/app/[locale]/(agent)/agent/kb/spaces/page.tsx>) | `/ru/agent/kb/spaces` | Найти пространство | Админ | 2 |
| [p096](<../../src/app/[locale]/(agent)/agent/kb/tasks/page.tsx>) | `/ru/agent/kb/tasks` | Проверить задачи автора | Админ | 3 |
| [p095](<../../src/app/[locale]/(agent)/agent/kb/templates/[id]/page.tsx>) | `/ru/agent/kb/templates/[id]` | Изменить шаблон статьи | Админ | 1 |
| [p094](<../../src/app/[locale]/(agent)/agent/kb/templates/page.tsx>) | `/ru/agent/kb/templates` | Выбрать шаблон статьи | Админ | 2 |
| [p100](<../../src/app/[locale]/(agent)/agent/kb/translations/page.tsx>) | `/ru/agent/kb/translations` | Проверить переводы | Админ | 2 |
| [p018](<../../src/app/[locale]/(agent)/agent/metrics/ai/page.tsx>) | `/ru/agent/metrics/ai` | Оценить работу Теза | Админ | 4 |
| [p164](<../../src/app/[locale]/(agent)/agent/metrics/api/page.tsx>) | `/ru/agent/metrics/api` | Проверить показатели документации API | Руководитель | 7 |
| [p017](<../../src/app/[locale]/(agent)/agent/metrics/channels/page.tsx>) | `/ru/agent/metrics/channels` | Сопоставить каналы связи | Админ | 3 |
| [p024](<../../src/app/[locale]/(agent)/agent/metrics/clients/page.tsx>) | `/ru/agent/metrics/clients` | Найти клиента с сигналом риска | Админ | 4 |
| [p165](<../../src/app/[locale]/(agent)/agent/metrics/documents/page.tsx>) | `/ru/agent/metrics/documents` | Оценить работу справки | Руководитель | 7 |
| [p025](<../../src/app/[locale]/(agent)/agent/metrics/knowledge/page.tsx>) | `/ru/agent/metrics/knowledge` | Найти пробелы справки | Админ | 4 |
| [p014](<../../src/app/[locale]/(agent)/agent/metrics/lines/page.tsx>) | `/ru/agent/metrics/lines` | Увидеть сроки по линиям | Админ | 4 |
| [p019](<../../src/app/[locale]/(agent)/agent/metrics/nps/page.tsx>) | `/ru/agent/metrics/nps` | Посмотреть NPS | Админ | 5 |
| [p012](<../../src/app/[locale]/(agent)/agent/metrics/page.tsx>) | `/ru/agent/metrics` | Сравнить показатели за период | Админ | 4 |
| [p013](<../../src/app/[locale]/(agent)/agent/metrics/pilot/page.tsx>) | `/ru/agent/metrics/pilot` | Сверить показатели пилота | Админ | 5 |
| [p020](<../../src/app/[locale]/(agent)/agent/metrics/quality/page.tsx>) | `/ru/agent/metrics/quality` | Отобрать ответы на проверку | Админ | 3 |
| [p021](<../../src/app/[locale]/(agent)/agent/metrics/quality/review/page.tsx>) | `/ru/agent/metrics/quality/review` | Оценить ответ сотрудника | Админ | 4 |
| [p166](<../../src/app/[locale]/(agent)/agent/metrics/releases/page.tsx>) | `/ru/agent/metrics/releases` | Оценить публикации релизов | Руководитель | 7 |
| [p015](<../../src/app/[locale]/(agent)/agent/metrics/staff/page.tsx>) | `/ru/agent/metrics/staff` | Сравнить загрузку сотрудников | Админ | 3 |
| [p016](<../../src/app/[locale]/(agent)/agent/metrics/trend/page.tsx>) | `/ru/agent/metrics/trend` | Проверить динамику | Админ | 3 |
| [p045](<../../src/app/[locale]/(agent)/agent/notifications/[id]/page.tsx>) | `/ru/agent/notifications/[id]` | Перейти к источнику уведомления | Админ | 0 |
| [p044](<../../src/app/[locale]/(agent)/agent/notifications/page.tsx>) | `/ru/agent/notifications` | Открыть уведомления сотрудника | Админ | 2 |
| [p048](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/members/[userId]/page.tsx>) | `/ru/agent/organizations/[orgId]/members/[userId]` | Проверить контакты клиента | Админ | 17 |
| [p047](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/page.tsx>) | `/ru/agent/organizations/[orgId]` | Проверить контекст организации | Админ | 36 |
| [p046](<../../src/app/[locale]/(agent)/agent/organizations/page.tsx>) | `/ru/agent/organizations` | Найти организацию | Админ | 2 |
| [p006](<../../src/app/[locale]/(agent)/agent/page.tsx>) | `/ru/agent` | Открыть ближайшую задачу | Админ | 0 |
| [p049](<../../src/app/[locale]/(agent)/agent/playbooks/page.tsx>) | `/ru/agent/playbooks` | Открыть памятку | Админ | 2 |
| [p042](<../../src/app/[locale]/(agent)/agent/problems/[number]/broadcast/[id]/page.tsx>) | `/ru/agent/problems/[number]/broadcast/[id]` | Проверить рассылку по проблеме | Админ | 1 |
| [p041](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx>) | `/ru/agent/problems/[number]` | Проверить проблему | Админ | 16 |
| [p039](<../../src/app/[locale]/(agent)/agent/problems/page.tsx>) | `/ru/agent/problems` | Найти известную проблему | Админ | 4 |
| [p050](<../../src/app/[locale]/(agent)/agent/queues/page.tsx>) | `/ru/agent/queues` | Отобрать и открыть обращение | Админ | 7 |
| [p167](<../../src/app/[locale]/(agent)/agent/queues/shift/page.tsx>) | `/ru/agent/queues/shift` | Проверить очередь смены | Сотрудник | 5 |
| [p051](<../../src/app/[locale]/(agent)/agent/queues/thanks/page.tsx>) | `/ru/agent/queues/thanks` | Посмотреть сообщения без обращения | Админ | 1 |
| [p052](<../../src/app/[locale]/(agent)/agent/queues/unidentified/page.tsx>) | `/ru/agent/queues/unidentified` | Определить отправителя | Админ | 5 |
| [p105](<../../src/app/[locale]/(agent)/agent/releases/page.tsx>) | `/ru/agent/releases` | Подготовить выпуск | Админ | 6 |
| [p060](<../../src/app/[locale]/(agent)/agent/settings/agents/[id]/page.tsx>) | `/ru/agent/settings/agents/[id]` | Проверить доступ AI-сотрудника | Админ | 3 |
| [p059](<../../src/app/[locale]/(agent)/agent/settings/agents/page.tsx>) | `/ru/agent/settings/agents` | Проверить список AI-сотрудников | Админ | 4 |
| [p058](<../../src/app/[locale]/(agent)/agent/settings/ai/page.tsx>) | `/ru/agent/settings/ai` | Настроить AI-помощника | Админ | 3 |
| [p054](<../../src/app/[locale]/(agent)/agent/settings/audit/page.tsx>) | `/ru/agent/settings/audit` | Проверить историю изменений | Админ | 2 |
| [p065](<../../src/app/[locale]/(agent)/agent/settings/channels/page.tsx>) | `/ru/agent/settings/channels` | Проверить подключённые каналы | Админ | 30 |
| [p057](<../../src/app/[locale]/(agent)/agent/settings/hrm/page.tsx>) | `/ru/agent/settings/hrm` | Проверить интеграцию Verifix | Админ | 4 |
| [p055](<../../src/app/[locale]/(agent)/agent/settings/knowledge/page.tsx>) | `/ru/agent/settings/knowledge` | Настроить базу решений | Админ | 3 |
| [p062](<../../src/app/[locale]/(agent)/agent/settings/macros/[macroId]/page.tsx>) | `/ru/agent/settings/macros/[macroId]` | Изменить макрос | Админ | 3 |
| [p063](<../../src/app/[locale]/(agent)/agent/settings/macros/new/page.tsx>) | `/ru/agent/settings/macros/new` | Создать макрос | Админ | 2 |
| [p061](<../../src/app/[locale]/(agent)/agent/settings/macros/page.tsx>) | `/ru/agent/settings/macros` | Найти макрос | Админ | 3 |
| [p064](<../../src/app/[locale]/(agent)/agent/settings/mail/page.tsx>) | `/ru/agent/settings/mail` | Настроить почту и уведомления | Админ | 5 |
| [p066](<../../src/app/[locale]/(agent)/agent/settings/mail/queue/page.tsx>) | `/ru/agent/settings/mail/queue` | Найти письмо в очереди | Админ | 3 |
| [p053](<../../src/app/[locale]/(agent)/agent/settings/page.tsx>) | `/ru/agent/settings` | Найти настройку | Админ | 2 |
| [p068](<../../src/app/[locale]/(agent)/agent/settings/rules/[ruleId]/page.tsx>) | `/ru/agent/settings/rules/[ruleId]` | Изменить правило | Админ | 4 |
| [p069](<../../src/app/[locale]/(agent)/agent/settings/rules/new/page.tsx>) | `/ru/agent/settings/rules/new` | Создать правило | Админ | 2 |
| [p067](<../../src/app/[locale]/(agent)/agent/settings/rules/page.tsx>) | `/ru/agent/settings/rules` | Отобрать правила | Админ | 4 |
| [p056](<../../src/app/[locale]/(agent)/agent/settings/search/page.tsx>) | `/ru/agent/settings/search` | Настроить поиск | Админ | 4 |
| [p071](<../../src/app/[locale]/(agent)/agent/settings/servers/[code]/page.tsx>) | `/ru/agent/settings/servers/[code]` | Проверить настройки сервера | Админ | 9 |
| [p072](<../../src/app/[locale]/(agent)/agent/settings/servers/new/page.tsx>) | `/ru/agent/settings/servers/new` | Добавить сервер | Админ | 1 |
| [p070](<../../src/app/[locale]/(agent)/agent/settings/servers/page.tsx>) | `/ru/agent/settings/servers` | Найти сервер Smartup | Админ | 2 |
| [p073](<../../src/app/[locale]/(agent)/agent/settings/sla/page.tsx>) | `/ru/agent/settings/sla` | Проверить сроки и график | Админ | 9 |
| [p074](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx>) | `/ru/agent/settings/staff` | Проверить роли сотрудников | Админ | 17 |
| [p075](<../../src/app/[locale]/(agent)/agent/settings/tags/page.tsx>) | `/ru/agent/settings/tags` | Найти тег | Админ | 4 |
| [p077](<../../src/app/[locale]/(agent)/agent/settings/templates/[templateId]/page.tsx>) | `/ru/agent/settings/templates/[templateId]` | Изменить шаблон ответа | Админ | 2 |
| [p078](<../../src/app/[locale]/(agent)/agent/settings/templates/new/page.tsx>) | `/ru/agent/settings/templates/new` | Создать шаблон ответа | Админ | 2 |
| [p076](<../../src/app/[locale]/(agent)/agent/settings/templates/page.tsx>) | `/ru/agent/settings/templates` | Найти шаблон ответа | Админ | 2 |
| [p080](<../../src/app/[locale]/(agent)/agent/settings/webhooks/[endpointId]/page.tsx>) | `/ru/agent/settings/webhooks/[endpointId]` | Проверить состояние вебхука | Админ | 5 |
| [p081](<../../src/app/[locale]/(agent)/agent/settings/webhooks/new/page.tsx>) | `/ru/agent/settings/webhooks/new` | Добавить адрес вебхука | Админ | 1 |
| [p079](<../../src/app/[locale]/(agent)/agent/settings/webhooks/page.tsx>) | `/ru/agent/settings/webhooks` | Найти вебхук | Админ | 2 |
| [p083](<../../src/app/[locale]/(agent)/agent/solutions/[number]/page.tsx>) | `/ru/agent/solutions/[number]` | Открыть редактор решения | Админ | 20 |
| [p084](<../../src/app/[locale]/(agent)/agent/solutions/[number]/preview/page.tsx>) | `/ru/agent/solutions/[number]/preview` | Проверить предпросмотр | Админ | 0 |
| [p085](<../../src/app/[locale]/(agent)/agent/solutions/new/page.tsx>) | `/ru/agent/solutions/new` | Перейти к новой статье | Админ | 0 |
| [p082](<../../src/app/[locale]/(agent)/agent/solutions/page.tsx>) | `/ru/agent/solutions` | Найти готовое решение | Админ | 2 |
| [p106](<../../src/app/[locale]/(agent)/agent/tickets/[number]/page.tsx>) | `/ru/agent/tickets/[number]` | Ответить или сохранить заметку | Админ | 46 |
| [p107](<../../src/app/[locale]/(agent)/agent/tickets/new/page.tsx>) | `/ru/agent/tickets/new` | Создать обращение за клиента | Админ | 3 |

## Вход и доступ

| Код | Адрес | Задача | Роль | Формы по импортам |
| --- | --- | --- | --- | ---: |
| [p114](<../../src/app/[locale]/(auth)/ai-answer/page.tsx>) | `/ru/ai-answer` | Открыть ответ AI по ссылке | Гость | 1 |
| [p108](<../../src/app/[locale]/(auth)/confirm-email/page.tsx>) | `/ru/confirm-email` | Подтвердить адрес | Гость | 1 |
| [p109](<../../src/app/[locale]/(auth)/invite/page.tsx>) | `/ru/invite` | Открыть приглашение | Гость | 2 |
| [p111](<../../src/app/[locale]/(auth)/login/link/page.tsx>) | `/ru/login/link` | Войти по ссылке | Гость | 1 |
| [p110](<../../src/app/[locale]/(auth)/login/page.tsx>) | `/ru/login` | Выбрать способ входа | Гость | 4 |
| [p112](<../../src/app/[locale]/(auth)/login/tg/page.tsx>) | `/ru/login/tg` | Войти из Telegram | Гость | 1 |
| [p113](<../../src/app/[locale]/(auth)/rate/page.tsx>) | `/ru/rate` | Оценить помощь по ссылке | Гость | 2 |
| [p115](<../../src/app/[locale]/(auth)/staff/login/page.tsx>) | `/ru/staff/login` | Войти сотруднику | Гость | 3 |
| [p116](<../../src/app/[locale]/(auth)/staff/setup/page.tsx>) | `/ru/staff/setup` | Задать пароль сотрудника | Гость | 1 |

## Открытая часть

| Код | Адрес | Задача | Роль | Формы по импортам |
| --- | --- | --- | --- | ---: |
| [p123](<../../src/app/[locale]/(public)/embed/site-chat/page.tsx>) | `/ru/embed/site-chat` | Связаться без входа | Гость | 3 |
| [p122](<../../src/app/[locale]/(public)/embed/site-search/page.tsx>) | `/ru/embed/site-search` | Искать на сайте | Гость | 1 |
| [p158](<../../src/app/[locale]/(public)/kb/[...rest]/page.tsx>) | `/ru/kb/[...rest]` | Восстановить путь в справке | Гость | 1 |
| [p155](<../../src/app/[locale]/(public)/kb/a/[ref]/page.tsx>) | `/ru/kb/a/[ref]` | Прочитать публичную статью | Гость | 2 |
| [p156](<../../src/app/[locale]/(public)/kb/a/[ref]/print/page.tsx>) | `/ru/kb/a/[ref]/print` | Открыть версию для печати | Гость | 0 |
| [p153](<../../src/app/[locale]/(public)/kb/page.tsx>) | `/ru/kb` | Найти ответ без входа | Гость | 1 |
| [p154](<../../src/app/[locale]/(public)/kb/s/[ref]/page.tsx>) | `/ru/kb/s/[ref]` | Выбрать публичную статью | Гость | 1 |
| [p157](<../../src/app/[locale]/(public)/kb/search/page.tsx>) | `/ru/kb/search` | Выполнить публичный поиск | Гость | 0 |
| [p152](<../../src/app/[locale]/(public)/legal/privacy/page.tsx>) | `/ru/legal/privacy` | Прочитать условия обработки данных | Гость | 0 |
| [p002](<../../src/app/[locale]/(public)/releases/[version]/page.tsx>) | `/ru/releases/[version]` | Прочитать выпуск | Гость | 0 |
| [p001](<../../src/app/[locale]/(public)/releases/page.tsx>) | `/ru/releases` | Найти выпуск Smartup | Гость | 1 |

## Встроенный интерфейс

| Код | Адрес | Задача | Роль | Формы по импортам |
| --- | --- | --- | --- | ---: |
| [p124](<../../src/app/[locale]/(embed)/embed/chat/page.tsx>) | `/ru/embed/chat` | Написать в чате виджета | Гость | 3 |
| [p121](<../../src/app/[locale]/(embed)/embed/help/page.tsx>) | `/ru/embed/help` | Получить помощь в виджете | Гость | 0 |
| [p120](<../../src/app/[locale]/(embed)/embed/report/page.tsx>) | `/ru/embed/report` | Сообщить об ошибке из Smartup | Гость | 2 |
| [p126](<../../src/app/[locale]/(embed)/embed/tickets/[number]/page.tsx>) | `/ru/embed/tickets/[number]` | Прочитать диалог в виджете | Гость | 2 |
| [p125](<../../src/app/[locale]/(embed)/embed/tickets/page.tsx>) | `/ru/embed/tickets` | Найти обращение в виджете | Гость | 0 |
| [p005](<../../src/app/[locale]/(embed)/embed/whats-new/page.tsx>) | `/ru/embed/whats-new` | Открыть обновления в виджете | Гость | 0 |
| [p127](<../../src/app/[locale]/(embed)/m/report/page.tsx>) | `/ru/m/report` | Отправить вопрос с телефона | Гость | 4 |

## Подготовка кабинета

| Код | Адрес | Задача | Роль | Формы по импортам |
| --- | --- | --- | --- | ---: |
| [p128](<../../src/app/[locale]/(gate)/no-organization/page.tsx>) | `/ru/no-organization` | Проверить доступ без организации | Клиент | 1 |
| [p129](<../../src/app/[locale]/(gate)/select-organization/page.tsx>) | `/ru/select-organization` | Выбрать организацию | Клиент | 2 |
| [p130](<../../src/app/[locale]/(gate)/welcome/page.tsx>) | `/ru/welcome` | Пройти первый вход | Клиент | 3 |

## Разработка

| Код | Адрес | Задача | Роль | Формы по импортам |
| --- | --- | --- | --- | ---: |
| [p117](<../../src/app/[locale]/(dev)/dev/editor/page.tsx>) | `/ru/dev/editor` | Проверить редактор | Админ | 0 |
| [p119](<../../src/app/[locale]/(dev)/dev/error/page.tsx>) | `/ru/dev/error` | Воспроизвести экран ошибки | Админ | 0 |
| [p118](<../../src/app/[locale]/(dev)/dev/ui/page.tsx>) | `/ru/dev/ui` | Сравнить состояния компонентов | Админ | 3 |
| [p168](<../../src/app/[locale]/(dev)/games/page.tsx>) | `/ru/games` | Открыть игры | Разработка | 0 |

## Служебные страницы

| Код | Адрес | Задача | Роль | Формы по импортам |
| --- | --- | --- | --- | ---: |
| [p159](<../../src/app/[locale]/[...rest]/page.tsx>) | `/ru/[...rest]` | Вернуться в Hub с неверного адреса | Гость | 0 |

## Формы

| № | Вид | Компонент и строка | Действие или ключ | Страницы |
| ---: | --- | --- | --- | --- |
| 1 | Форма | [PasswordForm L18](<../../src/app/[locale]/(agent)/agent/account/PasswordForm.tsx#L18>) | `action` | p007 |
| 2 | Форма | [AccountPage L82](<../../src/app/[locale]/(agent)/agent/account/page.tsx#L82>) | `unlinkStaffTelegramAction` | p007 |
| 3 | Форма | [ReviewRowForm L35](<../../src/app/[locale]/(agent)/agent/ai-review/ReviewRowForm.tsx#L35>) | `action` | p043 |
| 4 | Форма | [AiReviewPage L69](<../../src/app/[locale]/(agent)/agent/ai-review/page.tsx#L69>) | `get` | p043 |
| 5 | Форма | [CardBody L158](<../../src/app/[locale]/(agent)/agent/calls/CallCard.tsx#L158>) | `action` | Оболочка или отдельный вызов |
| 6 | Форма | [CardBody L168](<../../src/app/[locale]/(agent)/agent/calls/CallCard.tsx#L168>) | `action` | Оболочка или отдельный вызов |
| 7 | Форма | [form L45](<../../src/app/[locale]/(agent)/agent/calls/CallReview.tsx#L45>) | `submit` | p029 |
| 8 | Форма | [CallReview L81](<../../src/app/[locale]/(agent)/agent/calls/CallReview.tsx#L81>) | `submit` | p029 |
| 9 | Форма | [CallReview L99](<../../src/app/[locale]/(agent)/agent/calls/CallReview.tsx#L99>) | `submit` | p029 |
| 10 | Форма | [CallReview L108](<../../src/app/[locale]/(agent)/agent/calls/CallReview.tsx#L108>) |  | p029 |
| 11 | Форма | [TranscriptBlock L50](<../../src/app/[locale]/(agent)/agent/calls/TranscriptBlock.tsx#L50>) | `transcribeAction` | p030, p031 |
| 12 | Форма | [TranscriptBlock L82](<../../src/app/[locale]/(agent)/agent/calls/TranscriptBlock.tsx#L82>) | `rateTranscriptAction` | p030, p031 |
| 13 | Форма | [CallsPage L84](<../../src/app/[locale]/(agent)/agent/calls/page.tsx#L84>) | `get` | p029 |
| 14 | Форма | [CandidateFilters L36](<../../src/app/[locale]/(agent)/agent/candidates/CandidateFilters.tsx#L36>) | `get` | p027 |
| 15 | Форма | [AgentCandidatePage L234](<../../src/app/[locale]/(agent)/agent/candidates/[id]/page.tsx#L234>) | `candidateToDraftAction` | p032 |
| 16 | Форма | [AvailabilityForm L34](<../../src/app/[locale]/(agent)/agent/chats/AvailabilityForm.tsx#L34>) | `setAvailabilityAction` | p028, p106 |
| 17 | Форма | [CareForm L30](<../../src/app/[locale]/(agent)/agent/client-care/CareForm.tsx#L30>) |  | p023, p022 |
| 18 | Форма | [CarePage L125](<../../src/app/[locale]/(agent)/agent/client-care/page.tsx#L125>) | `get` | p022 |
| 19 | Форма | [FeedForm L52](<../../src/app/[locale]/(agent)/agent/client-care/prevention/FeedForm.tsx#L52>) | `send` | p160 |
| 20 | Форма | [Trends L26](<../../src/app/[locale]/(agent)/agent/client-care/prevention/Trends.tsx#L26>) |  | p160 |
| 21 | Форма | [Prevention L83](<../../src/app/[locale]/(agent)/agent/client-care/prevention/page.tsx#L83>) | `saveRules` | p160 |
| 22 | Форма | [MonthImport L116](<../../src/app/[locale]/(agent)/agent/client-care/report/MonthImport.tsx#L116>) | `submit` | p162 |
| 23 | Форма | [ReportPage L125](<../../src/app/[locale]/(agent)/agent/client-care/report/page.tsx#L125>) |  | p162 |
| 24 | Форма | [CodeFilters L29](<../../src/app/[locale]/(agent)/agent/code-knowledge/CodeFilters.tsx#L29>) | `get` | p035 |
| 25 | Форма | [DirectorySearch L14](<../../src/app/[locale]/(agent)/agent/code-knowledge/DirectorySearch.tsx#L14>) | `get` | p038, p037 |
| 26 | Форма | [ApproveEntryForm L26](<../../src/app/[locale]/(agent)/agent/code-knowledge/[key]/EntryDraft.tsx#L26>) | `action` | p036 |
| 27 | Форма | [EntryEditForm L30](<../../src/app/[locale]/(agent)/agent/code-knowledge/[key]/EntryEditForm.tsx#L30>) | `action` | p036 |
| 28 | Форма | [CampaignBuilder L24](<../../src/app/[locale]/(agent)/agent/contacts/CampaignBuilder.tsx#L24>) |  | p163 |
| 29 | Форма | [button L79](<../../src/app/[locale]/(agent)/agent/contacts/CampaignDetail.tsx#L79>) |  | p163 |
| 30 | Форма | [ContactLab L39](<../../src/app/[locale]/(agent)/agent/contacts/ContactLab.tsx#L39>) |  | p163, p048, p047 |
| 31 | Форма | [ContactLab L63](<../../src/app/[locale]/(agent)/agent/contacts/ContactLab.tsx#L63>) |  | p163, p048, p047 |
| 32 | Форма | [ContactLab L72](<../../src/app/[locale]/(agent)/agent/contacts/ContactLab.tsx#L72>) |  | p163, p048, p047 |
| 33 | Форма | [ContactLab L96](<../../src/app/[locale]/(agent)/agent/contacts/ContactLab.tsx#L96>) |  | p163, p048, p047 |
| 34 | Форма | [ContactLab L115](<../../src/app/[locale]/(agent)/agent/contacts/ContactLab.tsx#L115>) |  | p163, p048, p047 |
| 35 | Форма | [Conversation L181](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L181>) |  | p030, p163, p048, p047, p106 |
| 36 | Форма | [Conversation L224](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L224>) |  | p030, p163, p048, p047, p106 |
| 37 | Форма | [Conversation L237](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L237>) |  | p030, p163, p048, p047, p106 |
| 38 | Форма | [Conversation L397](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L397>) |  | p030, p163, p048, p047, p106 |
| 39 | Форма | [Conversation L402](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L402>) |  | p030, p163, p048, p047, p106 |
| 40 | Форма | [Conversation L454](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L454>) |  | p030, p163, p048, p047, p106 |
| 41 | Форма | [Conversation L462](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L462>) |  | p030, p163, p048, p047, p106 |
| 42 | Форма | [Conversation L472](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L472>) |  | p030, p163, p048, p047, p106 |
| 43 | Форма | [ReportToolbar L72](<../../src/app/[locale]/(agent)/agent/contacts/ExportReport.tsx#L72>) | `id` | p163 |
| 44 | Форма | [Filters L49](<../../src/app/[locale]/(agent)/agent/contacts/Filters.tsx#L49>) |  | p163 |
| 45 | Форма | [Form L154](<../../src/app/[locale]/(agent)/agent/contacts/Form.tsx#L154>) |  | p030, p163, p048, p047, p106 |
| 46 | Форма | [ClientActions L26](<../../src/app/[locale]/(agent)/agent/contacts/History.tsx#L26>) |  | p163 |
| 47 | Форма | [Campaigns L74](<../../src/app/[locale]/(agent)/agent/contacts/Management.tsx#L74>) |  | p163 |
| 48 | Форма | [Campaigns L119](<../../src/app/[locale]/(agent)/agent/contacts/Management.tsx#L119>) |  | p163 |
| 49 | Форма | [Campaigns L122](<../../src/app/[locale]/(agent)/agent/contacts/Management.tsx#L122>) |  | p163 |
| 50 | Форма | [Quality L265](<../../src/app/[locale]/(agent)/agent/contacts/Quality.tsx#L265>) |  | p163 |
| 51 | Форма | [QualityDraft L68](<../../src/app/[locale]/(agent)/agent/contacts/QualityDraft.tsx#L68>) |  | p163 |
| 52 | Форма | [QualityQueue L48](<../../src/app/[locale]/(agent)/agent/contacts/QualityQueue.tsx#L48>) |  | p163 |
| 53 | Форма | [ScriptDirectory L60](<../../src/app/[locale]/(agent)/agent/contacts/ScriptDirectory.tsx#L60>) |  | p163 |
| 54 | Форма | [ScriptForm L78](<../../src/app/[locale]/(agent)/agent/contacts/ScriptEditor.tsx#L78>) |  | p163 |
| 55 | Форма | [CreateTask L35](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L35>) |  | p163 |
| 56 | Форма | [Tasks L111](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L111>) |  | p163 |
| 57 | Форма | [Tasks L128](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L128>) |  | p163 |
| 58 | Форма | [Tasks L142](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L142>) |  | p163 |
| 59 | Форма | [Tasks L218](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L218>) |  | p163 |
| 60 | Форма | [Tasks L224](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L224>) |  | p163 |
| 61 | Форма | [Tasks L231](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L231>) |  | p163 |
| 62 | Форма | [Tasks L236](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L236>) |  | p163 |
| 63 | Форма | [Tasks L240](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L240>) |  | p163 |
| 64 | Форма | [Tasks L251](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L251>) |  | p163 |
| 65 | Форма | [Tasks L257](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L257>) |  | p163 |
| 66 | Форма | [Tasks L266](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L266>) |  | p163 |
| 67 | Форма | [Tasks L280](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L280>) |  | p163 |
| 68 | Форма | [Tasks L290](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L290>) |  | p163 |
| 69 | Форма | [StatusEditor L23](<../../src/app/[locale]/(agent)/agent/dev-tasks/StatusEditor.tsx#L23>) | `devTaskListStatusAction` | p040, p041, p106 |
| 70 | Форма | [TaskFilters L31](<../../src/app/[locale]/(agent)/agent/dev-tasks/TaskFilters.tsx#L31>) | `get` | p040 |
| 71 | Форма | [TaskForm L15](<../../src/app/[locale]/(agent)/agent/dev-tasks/TaskForm.tsx#L15>) | `run` | p040 |
| 72 | Форма | [TaskPanel L143](<../../src/app/[locale]/(agent)/agent/dev-tasks/TaskPanel.tsx#L143>) | `get` | p040 |
| 73 | Форма | [DigestPage L114](<../../src/app/[locale]/(agent)/agent/digests/[id]/page.tsx#L114>) | `markReviewedAction` | p034 |
| 74 | Форма | [DigestsPage L52](<../../src/app/[locale]/(agent)/agent/digests/page.tsx#L52>) | `get` | p033 |
| 75 | Форма | [StaffComments L51](<../../src/app/[locale]/(agent)/agent/ideas/[number]/StaffComments.tsx#L51>) | `moderateCommentAction` | p010 |
| 76 | Форма | [StaffComments L85](<../../src/app/[locale]/(agent)/agent/ideas/[number]/StaffComments.tsx#L85>) | `staffReplyAction` | p010 |
| 77 | Форма | [AgentIdeaPage L140](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx#L140>) | `publishIdeaAction` | p010 |
| 78 | Форма | [AgentIdeaPage L267](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx#L267>) | `reviewTranslationAction` | p010 |
| 79 | Форма | [AgentIdeaPage L325](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx#L325>) | `editIdeaAction` | p010 |
| 80 | Форма | [AgentIdeaPage L445](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx#L445>) | `sendIdeaToDevelopmentAction` | p010 |
| 81 | Форма | [AgentIdeaPage L470](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx#L470>) | `releaseIdeaAction` | p010 |
| 82 | Форма | [DecisionForm L73](<../../src/app/[locale]/(agent)/agent/ideas/cycles/DecisionForm.tsx#L73>) | `action` | p011 |
| 83 | Форма | [AgentIdeasPage L98](<../../src/app/[locale]/(agent)/agent/ideas/page.tsx#L98>) | `get` | p009 |
| 84 | Форма | [KbFilters L64](<../../src/app/[locale]/(agent)/agent/kb/KbFilters.tsx#L64>) | `get` | p089 |
| 85 | Форма | [BulkBar L82](<../../src/app/[locale]/(agent)/agent/kb/_flow/BulkBar.tsx#L82>) | `formAction` | p089 |
| 86 | Форма | [FlowBar L51](<../../src/app/[locale]/(agent)/agent/kb/_flow/FlowBar.tsx#L51>) | `submitForReviewAction` | p098, p083 |
| 87 | Форма | [FlowBar L86](<../../src/app/[locale]/(agent)/agent/kb/_flow/FlowBar.tsx#L86>) | `publishApprovedAction` | p098, p083 |
| 88 | Форма | [FlowBar L110](<../../src/app/[locale]/(agent)/agent/kb/_flow/FlowBar.tsx#L110>) | `withdrawApprovalAction` | p098, p083 |
| 89 | Форма | [InlineForm L45](<../../src/app/[locale]/(agent)/agent/kb/_flow/InlineForm.tsx#L45>) | `action` | p098, p083 |
| 90 | Форма | [RejectForm L27](<../../src/app/[locale]/(agent)/agent/kb/_flow/RejectForm.tsx#L27>) | `rejectVersionAction` | p098, p083 |
| 91 | Форма | [KbAttentionPage L72](<../../src/app/[locale]/(agent)/agent/kb/attention/page.tsx#L72>) | `get` | p103 |
| 92 | Форма | [BlockReviewPanel L87](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/BlockReviewPanel.tsx#L87>) | `decideBlockReviewAction` | p092 |
| 93 | Форма | [BlockReviewPanel L115](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/BlockReviewPanel.tsx#L115>) | `decideBlockReviewAction` | p092 |
| 94 | Форма | [BlockReviewPanel L130](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/BlockReviewPanel.tsx#L130>) | `requestBlockReviewAction` | p092 |
| 95 | Форма | [KbBlockPage L135](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/page.tsx#L135>) | `saveBlockMetaAction` | p092 |
| 96 | Форма | [KbBlockPage L207](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/page.tsx#L207>) | `publishBlockAction` | p092 |
| 97 | Форма | [KbBlockPage L244](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/page.tsx#L244>) | `archiveBlockAction` | p092 |
| 98 | Форма | [KbBlocksPage L121](<../../src/app/[locale]/(agent)/agent/kb/blocks/page.tsx#L121>) | `createBlockAction` | p091 |
| 99 | Форма | [KbCommentsPage L73](<../../src/app/[locale]/(agent)/agent/kb/comments/page.tsx#L73>) | `moderateCommentAction` | p097 |
| 100 | Форма | [KbCommentsPage L78](<../../src/app/[locale]/(agent)/agent/kb/comments/page.tsx#L78>) | `moderateCommentAction` | p097 |
| 101 | Форма | [KbGapsPage L81](<../../src/app/[locale]/(agent)/agent/kb/gaps/page.tsx#L81>) | `get` | p099 |
| 102 | Форма | [KbGapsPage L190](<../../src/app/[locale]/(agent)/agent/kb/gaps/page.tsx#L190>) | `draftFromGapAction` | p099 |
| 103 | Форма | [KbGapsPage L197](<../../src/app/[locale]/(agent)/agent/kb/gaps/page.tsx#L197>) | `setGapStatusAction` | p099 |
| 104 | Форма | [KbGapsPage L205](<../../src/app/[locale]/(agent)/agent/kb/gaps/page.tsx#L205>) | `setGapStatusAction` | p099 |
| 105 | Форма | [GlossaryForm L40](<../../src/app/[locale]/(agent)/agent/kb/glossary/GlossaryForm.tsx#L40>) | `saveGlossaryAction` | p101 |
| 106 | Форма | [KbGlossaryPage L103](<../../src/app/[locale]/(agent)/agent/kb/glossary/page.tsx#L103>) |  | p101 |
| 107 | Форма | [KbGlossaryPage L181](<../../src/app/[locale]/(agent)/agent/kb/glossary/page.tsx#L181>) | `deleteGlossaryAction` | p101 |
| 108 | Форма | [ImportForm L23](<../../src/app/[locale]/(agent)/agent/kb/imports/ImportForm.tsx#L23>) |  | p104 |
| 109 | Форма | [KbImportsPage L77](<../../src/app/[locale]/(agent)/agent/kb/imports/page.tsx#L77>) |  | p104 |
| 110 | Форма | [KbImportsPage L83](<../../src/app/[locale]/(agent)/agent/kb/imports/page.tsx#L83>) | `get` | p104 |
| 111 | Форма | [KbLinksPage L55](<../../src/app/[locale]/(agent)/agent/kb/links/page.tsx#L55>) | `get` | p102 |
| 112 | Форма | [MediaMetaForm L31](<../../src/app/[locale]/(agent)/agent/kb/media/MediaMetaForm.tsx#L31>) | `saveMediaMetaAction` | p093 |
| 113 | Форма | [MediaMetaForm L55](<../../src/app/[locale]/(agent)/agent/kb/media/MediaMetaForm.tsx#L55>) | `deleteMediaAction` | p093 |
| 114 | Форма | [MediaUpload L42](<../../src/app/[locale]/(agent)/agent/kb/media/MediaUpload.tsx#L42>) | `submit` | p093 |
| 115 | Форма | [KbMediaPage L71](<../../src/app/[locale]/(agent)/agent/kb/media/page.tsx#L71>) | `get` | p093 |
| 116 | Форма | [NewArticleForm L98](<../../src/app/[locale]/(agent)/agent/kb/new/NewArticleForm.tsx#L98>) | `createKbArticleAction` | p090 |
| 117 | Форма | [CommentThread L78](<../../src/app/[locale]/(agent)/agent/kb/review/[number]/CommentThread.tsx#L78>) | `resolveCommentAction` | p098, p083 |
| 118 | Форма | [KbReviewPage L95](<../../src/app/[locale]/(agent)/agent/kb/review/[number]/page.tsx#L95>) | `decideReviewAction` | p098 |
| 119 | Форма | [HelpSiteForm L54](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/HelpSiteForm.tsx#L54>) | `saveHelpSiteAction` | p087 |
| 120 | Форма | [LevelsTable L77](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/LevelsTable.tsx#L77>) | `setRoleLevelAction` | p087 |
| 121 | Форма | [LevelsTable L111](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/LevelsTable.tsx#L111>) | `setMemberLevelAction` | p087 |
| 122 | Форма | [LevelsTable L131](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/LevelsTable.tsx#L131>) | `setMemberLevelAction` | p087 |
| 123 | Форма | [PolicyForm L52](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/PolicyForm.tsx#L52>) | `savePolicyAction` | p087 |
| 124 | Форма | [SectionEditPanel L70](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/SectionEditPanel.tsx#L70>) | `saveSectionAction` | p087 |
| 125 | Форма | [SectionEditPanel L109](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/SectionEditPanel.tsx#L109>) | `moveSectionAction` | p087 |
| 126 | Форма | [renderLevel L78](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/SectionsTree.tsx#L78>) | `moveSectionAction` | p087 |
| 127 | Форма | [renderLevel L85](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/SectionsTree.tsx#L85>) | `moveSectionAction` | p087 |
| 128 | Форма | [renderLevel L92](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/SectionsTree.tsx#L92>) | `deleteSectionAction` | p087 |
| 129 | Форма | [SectionsTree L133](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/SectionsTree.tsx#L133>) | `saveSectionAction` | p087 |
| 130 | Форма | [KbSpacePage L101](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/page.tsx#L101>) | `saveSpaceAction` | p087 |
| 131 | Форма | [KbSectionOrderPage L94](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/sections/[number]/page.tsx#L94>) | `moveArticleAction` | p088 |
| 132 | Форма | [KbSectionOrderPage L101](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/sections/[number]/page.tsx#L101>) | `moveArticleAction` | p088 |
| 133 | Форма | [KbSpacesPage L108](<../../src/app/[locale]/(agent)/agent/kb/spaces/page.tsx#L108>) | `createSpaceAction` | p086 |
| 134 | Форма | [TaskFilters L33](<../../src/app/[locale]/(agent)/agent/kb/tasks/TaskFilters.tsx#L33>) | `get` | p096 |
| 135 | Форма | [taskLine L116](<../../src/app/[locale]/(agent)/agent/kb/tasks/page.tsx#L116>) | `confirmVerifiedAction` | p096 |
| 136 | Форма | [KbTemplatePage L126](<../../src/app/[locale]/(agent)/agent/kb/templates/[id]/page.tsx#L126>) | `deleteTemplateAction` | p095 |
| 137 | Форма | [KbTemplatesPage L116](<../../src/app/[locale]/(agent)/agent/kb/templates/page.tsx#L116>) | `createTemplateAction` | p094 |
| 138 | Форма | [KbTranslationsPage L76](<../../src/app/[locale]/(agent)/agent/kb/translations/page.tsx#L76>) | `get` | p100 |
| 139 | Форма | [ReportBody L121](<../../src/app/[locale]/(agent)/agent/metrics/_view/ContentReport.tsx#L121>) | `get` | p164, p165, p166 |
| 140 | Форма | [KnowledgeDashboard L98](<../../src/app/[locale]/(agent)/agent/metrics/_view/KnowledgeDashboard.tsx#L98>) | `get` | p025 |
| 141 | Форма | [controls L144](<../../src/app/[locale]/(agent)/agent/metrics/_view/MetricsShell.tsx#L144>) | `get` | p018, p164, p017, p024, p165, p025, p014, p019, p012, p013, p020, p021, p166, p015, p016 |
| 142 | Форма | [PeriodForm L6](<../../src/app/[locale]/(agent)/agent/metrics/_view/PeriodForm.tsx#L6>) |  | p018, p164, p017, p024, p165, p025, p014, p019, p012, p013, p020, p021, p166, p015, p016 |
| 143 | Форма | [PublishedExamples L22](<../../src/app/[locale]/(agent)/agent/metrics/_view/PublishedExamples.tsx#L22>) | `action` | p164, p165, p166 |
| 144 | Форма | [ReviewForm L12](<../../src/app/[locale]/(agent)/agent/metrics/_view/ReviewForm.tsx#L12>) | `action` | p164, p165, p012, p166, p105 |
| 145 | Форма | [TezDashboard L94](<../../src/app/[locale]/(agent)/agent/metrics/_view/TezDashboard.tsx#L94>) | `get` | p018 |
| 146 | Форма | [VersionPicker L22](<../../src/app/[locale]/(agent)/agent/metrics/_view/VersionPicker.tsx#L22>) | `get` | p164, p165, p166, p105 |
| 147 | Форма | [ClientsContent L121](<../../src/app/[locale]/(agent)/agent/metrics/clients/page.tsx#L121>) | `saveCompetitorWordsAction` | p024 |
| 148 | Форма | [LinesContent L354](<../../src/app/[locale]/(agent)/agent/metrics/lines/page.tsx#L354>) | `saveCsatReviewAction` | p014 |
| 149 | Форма | [NpsContent L66](<../../src/app/[locale]/(agent)/agent/metrics/nps/page.tsx#L66>) | `saveNpsSurveyAction` | p019 |
| 150 | Форма | [NpsContent L191](<../../src/app/[locale]/(agent)/agent/metrics/nps/page.tsx#L191>) | `saveNpsReviewAction` | p019 |
| 151 | Форма | [PilotMetricsPage L68](<../../src/app/[locale]/(agent)/agent/metrics/pilot/page.tsx#L68>) | `get` | p013 |
| 152 | Форма | [PilotMetricsPage L152](<../../src/app/[locale]/(agent)/agent/metrics/pilot/page.tsx#L152>) | `saveResolutionTargetAction` | p013 |
| 153 | Форма | [QaReviewPage L71](<../../src/app/[locale]/(agent)/agent/metrics/quality/review/page.tsx#L71>) | `saveQaReviewAction` | p021 |
| 154 | Форма | [OrgFilters L37](<../../src/app/[locale]/(agent)/agent/organizations/OrgFilters.tsx#L37>) | `get` | p046 |
| 155 | Форма | [EmailDomains L29](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/EmailDomains.tsx#L29>) | `removeDomainAction` | p047 |
| 156 | Форма | [EmailDomains L49](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/EmailDomains.tsx#L49>) | `addDomainAction` | p047 |
| 157 | Форма | [OrgBilling L90](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgBilling.tsx#L90>) | `refreshBillingAction` | p047 |
| 158 | Форма | [OrgBilling L95](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgBilling.tsx#L95>) | `unlinkBillingAction` | p047 |
| 159 | Форма | [OrgBilling L120](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgBilling.tsx#L120>) | `get` | p047 |
| 160 | Форма | [OrgBilling L148](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgBilling.tsx#L148>) | `linkBillingAction` | p047 |
| 161 | Форма | [Timeline L59](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgChannels.tsx#L59>) |  | p048, p047 |
| 162 | Форма | [Timeline L153](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgChannels.tsx#L153>) | `confirmCallPersonAction` | p048, p047 |
| 163 | Форма | [OrgPeople L76](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx#L76>) | `inviteStaffAction` | p047 |
| 164 | Форма | [OrgPeople L99](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx#L99>) | `get` | p047 |
| 165 | Форма | [OrgPeople L151](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx#L151>) | `setMemberPhoneAction` | p047 |
| 166 | Форма | [OrgPeople L207](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx#L207>) | `setMemberStateStaffAction` | p047 |
| 167 | Форма | [OrgPeople L289](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx#L289>) | `revokeStaffAction` | p047 |
| 168 | Форма | [OrgSettings L62](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSettings.tsx#L62>) | `updateOrgSettingsAction` | p047 |
| 169 | Форма | [OrgSettings L86](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSettings.tsx#L86>) | `setOrgAiAction` | p047 |
| 170 | Форма | [OrgSettings L97](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSettings.tsx#L97>) | `setOrgAiAction` | p047 |
| 171 | Форма | [OrgSettings L127](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSettings.tsx#L127>) | `setOrgChatAction` | p047 |
| 172 | Форма | [OrgSettings L150](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSettings.tsx#L150>) | `setPilotAction` | p047 |
| 173 | Форма | [OrgSettings L169](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSettings.tsx#L169>) | `setContractEndAction` | p047 |
| 174 | Форма | [OrgSmartup L205](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSettings.tsx#L205>) | `setOrgSmartupAction` | p047 |
| 175 | Форма | [PlaybooksPage L112](<../../src/app/[locale]/(agent)/agent/playbooks/page.tsx#L112>) | `bindRegulationAction` | p049 |
| 176 | Форма | [KeptForm L38](<../../src/app/[locale]/(agent)/agent/problems/KeptForm.tsx#L38>) | `run` | p026, p042, p041, p039 |
| 177 | Форма | [ProblemFilters L35](<../../src/app/[locale]/(agent)/agent/problems/ProblemFilters.tsx#L35>) | `get` | p039 |
| 178 | Форма | [SpikesBlock L41](<../../src/app/[locale]/(agent)/agent/problems/SpikesBlock.tsx#L41>) | `createFromSpikeAction` | p039 |
| 179 | Форма | [AgentDraftBlock L77](<../../src/app/[locale]/(agent)/agent/problems/[number]/AgentDraftBlock.tsx#L77>) | `acceptDraftAction` | p041 |
| 180 | Форма | [AgentDraftBlock L81](<../../src/app/[locale]/(agent)/agent/problems/[number]/AgentDraftBlock.tsx#L81>) | `rejectDraftAction` | p041 |
| 181 | Форма | [AgentDraftBlock L94](<../../src/app/[locale]/(agent)/agent/problems/[number]/AgentDraftBlock.tsx#L94>) | `linkProposedAction` | p041 |
| 182 | Форма | [rows L65](<../../src/app/[locale]/(agent)/agent/problems/[number]/TicketDesk.tsx#L65>) | `setTicketLinkAction` | p041 |
| 183 | Форма | [TicketDesk L85](<../../src/app/[locale]/(agent)/agent/problems/[number]/TicketDesk.tsx#L85>) | `get` | p041 |
| 184 | Форма | [headerActions L119](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx#L119>) | `problemStatusAction` | p041 |
| 185 | Форма | [headerActions L134](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx#L134>) | `problemShownAction` | p041 |
| 186 | Форма | [signaturesCard L206](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx#L206>) | `addSignatureAction` | p041 |
| 187 | Форма | [AgentProblemPage L418](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx#L418>) | `requestTranslationAction` | p041 |
| 188 | Форма | [BulkBar L113](<../../src/app/[locale]/(agent)/agent/queues/BulkBar.tsx#L113>) | `action` | p050 |
| 189 | Форма | [QueueNav L107](<../../src/app/[locale]/(agent)/agent/queues/QueueNav.tsx#L107>) | `renameFilterAction` | p050 |
| 190 | Форма | [toolbar L193](<../../src/app/[locale]/(agent)/agent/queues/page.tsx#L193>) | `get` | p050 |
| 191 | Форма | [QueuesPage L392](<../../src/app/[locale]/(agent)/agent/queues/page.tsx#L392>) | `saveQueueViewAction` | p050 |
| 192 | Форма | [QueuesPage L425](<../../src/app/[locale]/(agent)/agent/queues/page.tsx#L425>) | `saveFilterAction` | p050 |
| 193 | Форма | [Shift L41](<../../src/app/[locale]/(agent)/agent/queues/shift/page.tsx#L41>) | `shiftAction` | p167 |
| 194 | Форма | [Shift L52](<../../src/app/[locale]/(agent)/agent/queues/shift/page.tsx#L52>) | `shiftAction` | p167 |
| 195 | Форма | [Shift L76](<../../src/app/[locale]/(agent)/agent/queues/shift/page.tsx#L76>) | `shiftAction` | p167 |
| 196 | Форма | [Shift L88](<../../src/app/[locale]/(agent)/agent/queues/shift/page.tsx#L88>) | `shiftAction` | p167 |
| 197 | Форма | [BindButton L28](<../../src/app/[locale]/(agent)/agent/queues/unidentified/BindPanel.tsx#L28>) | `bindAction` | p052 |
| 198 | Форма | [BindPanel L74](<../../src/app/[locale]/(agent)/agent/queues/unidentified/BindPanel.tsx#L74>) | `get` | p052 |
| 199 | Форма | [BindPanel L102](<../../src/app/[locale]/(agent)/agent/queues/unidentified/BindPanel.tsx#L102>) | `notClientAction` | p052 |
| 200 | Форма | [BindPanel L107](<../../src/app/[locale]/(agent)/agent/queues/unidentified/BindPanel.tsx#L107>) | `spamAction` | p052 |
| 201 | Форма | [PublishButton L14](<../../src/app/[locale]/(agent)/agent/releases/PublishButton.tsx#L14>) | `submit` | p105 |
| 202 | Форма | [ReleaseForm L111](<../../src/app/[locale]/(agent)/agent/releases/ReleaseForm.tsx#L111>) | `save` | p105 |
| 203 | Форма | [ReleaseTable L41](<../../src/app/[locale]/(agent)/agent/releases/ReleaseTable.tsx#L41>) | `get` | p105 |
| 204 | Форма | [Editor L70](<../../src/app/[locale]/(agent)/agent/settings/agents/TokenForm.tsx#L70>) | `action` | p060, p059 |
| 205 | Форма | [AgentsSettingsPage L94](<../../src/app/[locale]/(agent)/agent/settings/agents/page.tsx#L94>) | `get` | p059 |
| 206 | Форма | [AgentsSettingsPage L127](<../../src/app/[locale]/(agent)/agent/settings/agents/page.tsx#L127>) | `saveTeamChatAction` | p059 |
| 207 | Форма | [AiTabForm L132](<../../src/app/[locale]/(agent)/agent/settings/ai/AiTabForm.tsx#L132>) | `run` | p058 |
| 208 | Форма | [AuditToolbar L48](<../../src/app/[locale]/(agent)/agent/settings/audit/AuditToolbar.tsx#L48>) | `get` | p054 |
| 209 | Форма | [ChannelDirectory L67](<../../src/app/[locale]/(agent)/agent/settings/channels/ChannelDirectory.tsx#L67>) | `get` | p065 |
| 210 | Форма | [ChannelDirectory L149](<../../src/app/[locale]/(agent)/agent/settings/channels/ChannelDirectory.tsx#L149>) | `get` | p065 |
| 211 | Форма | [ChannelDirectory L155](<../../src/app/[locale]/(agent)/agent/settings/channels/ChannelDirectory.tsx#L155>) | `get` | p065 |
| 212 | Форма | [ChannelDirectory L163](<../../src/app/[locale]/(agent)/agent/settings/channels/ChannelDirectory.tsx#L163>) | `get` | p065 |
| 213 | Форма | [ChannelDirectory L172](<../../src/app/[locale]/(agent)/agent/settings/channels/ChannelDirectory.tsx#L172>) | `get` | p065 |
| 214 | Форма | [ChannelDirectory L178](<../../src/app/[locale]/(agent)/agent/settings/channels/ChannelDirectory.tsx#L178>) | `setChannelStatusAction` | p065 |
| 215 | Форма | [ChannelDirectory L186](<../../src/app/[locale]/(agent)/agent/settings/channels/ChannelDirectory.tsx#L186>) | `setPrimaryChannelAction` | p065 |
| 216 | Форма | [ConnectPbx L42](<../../src/app/[locale]/(agent)/agent/settings/channels/ConnectPbx.tsx#L42>) | `action` | p065 |
| 217 | Форма | [ConnectWhatsApp L45](<../../src/app/[locale]/(agent)/agent/settings/channels/ConnectWhatsApp.tsx#L45>) | `action` | p065 |
| 218 | Форма | [CreateTestChannel L20](<../../src/app/[locale]/(agent)/agent/settings/channels/CreateTestChannel.tsx#L20>) | `action` | p065 |
| 219 | Форма | [ExtensionDirectory L32](<../../src/app/[locale]/(agent)/agent/settings/channels/ExtensionDirectory.tsx#L32>) | `setExtensionAction` | p065 |
| 220 | Форма | [GroupsSection L71](<../../src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx#L71>) | `get` | p065 |
| 221 | Форма | [GroupsSection L116](<../../src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx#L116>) | `setGroupLangAction` | p065 |
| 222 | Форма | [GroupsSection L135](<../../src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx#L135>) | `unbindGroupAction` | p065 |
| 223 | Форма | [GroupsSection L155](<../../src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx#L155>) | `get` | p065 |
| 224 | Форма | [GroupsSection L172](<../../src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx#L172>) | `bindGroupAction` | p065 |
| 225 | Форма | [ProfileForm L25](<../../src/app/[locale]/(agent)/agent/settings/channels/ProfileForm.tsx#L25>) | `saveChannelProfileAction` | p065 |
| 226 | Форма | [RecordingForm L54](<../../src/app/[locale]/(agent)/agent/settings/channels/RecordingForm.tsx#L54>) | `action` | p065 |
| 227 | Форма | [SiteWidgetsSection L44](<../../src/app/[locale]/(agent)/agent/settings/channels/SiteWidgetsSection.tsx#L44>) | `saveWidgetOriginsAction` | p065 |
| 228 | Форма | [TelephonySection L91](<../../src/app/[locale]/(agent)/agent/settings/channels/TelephonySection.tsx#L91>) | `savePbxSettingsAction` | p065 |
| 229 | Форма | [WhatsAppSection L77](<../../src/app/[locale]/(agent)/agent/settings/channels/WhatsAppSection.tsx#L77>) | `syncWhatsAppTemplatesAction` | p065 |
| 230 | Форма | [WhatsAppSection L136](<../../src/app/[locale]/(agent)/agent/settings/channels/WhatsAppSection.tsx#L136>) | `saveWhatsAppBillingAction` | p065 |
| 231 | Форма | [ChannelsSettingsPage L131](<../../src/app/[locale]/(agent)/agent/settings/channels/page.tsx#L131>) | `setChannelStatusAction` | p065 |
| 232 | Форма | [ChannelsSettingsPage L149](<../../src/app/[locale]/(agent)/agent/settings/channels/page.tsx#L149>) | `renameChannelAction` | p065 |
| 233 | Форма | [ChannelsSettingsPage L176](<../../src/app/[locale]/(agent)/agent/settings/channels/page.tsx#L176>) | `deleteChannelAction` | p065 |
| 234 | Форма | [ChannelsSettingsPage L215](<../../src/app/[locale]/(agent)/agent/settings/channels/page.tsx#L215>) | `connectTelegramAction` | p065 |
| 235 | Форма | [ChannelsSettingsPage L226](<../../src/app/[locale]/(agent)/agent/settings/channels/page.tsx#L226>) | `get` | p065 |
| 236 | Форма | [ChannelsSettingsPage L237](<../../src/app/[locale]/(agent)/agent/settings/channels/page.tsx#L237>) | `connectTelegramTokenAction` | p065 |
| 237 | Форма | [ChannelsSettingsPage L263](<../../src/app/[locale]/(agent)/agent/settings/channels/page.tsx#L263>) | `connectSiteChatAction` | p065 |
| 238 | Форма | [ConnectionCheck L14](<../../src/app/[locale]/(agent)/agent/settings/hrm/ConnectionCheck.tsx#L14>) | `action` | p057 |
| 239 | Форма | [People L55](<../../src/app/[locale]/(agent)/agent/settings/hrm/People.tsx#L55>) |  | p057 |
| 240 | Форма | [HrmSettingsPage L103](<../../src/app/[locale]/(agent)/agent/settings/hrm/page.tsx#L103>) | `setHrmKpiExportAction` | p057 |
| 241 | Форма | [HrmSettingsPage L119](<../../src/app/[locale]/(agent)/agent/settings/hrm/page.tsx#L119>) |  | p057 |
| 242 | Форма | [Preference L86](<../../src/app/[locale]/(agent)/agent/settings/knowledge/Preference.tsx#L86>) | `submit` | p055 |
| 243 | Форма | [KnowledgeSettingsPage L85](<../../src/app/[locale]/(agent)/agent/settings/knowledge/page.tsx#L85>) |  | p055 |
| 244 | Форма | [MacroEditor L76](<../../src/app/[locale]/(agent)/agent/settings/macros/MacroEditor.tsx#L76>) |  | p062, p063 |
| 245 | Форма | [MacrosSettingsPage L89](<../../src/app/[locale]/(agent)/agent/settings/macros/page.tsx#L89>) | `get` | p061 |
| 246 | Форма | [MacrosSettingsPage L155](<../../src/app/[locale]/(agent)/agent/settings/macros/page.tsx#L155>) | `moveMacroAction` | p061 |
| 247 | Форма | [AddressLimits L46](<../../src/app/[locale]/(agent)/agent/settings/mail/AddressLimits.tsx#L46>) |  | p064 |
| 248 | Форма | [OncallForm L36](<../../src/app/[locale]/(agent)/agent/settings/mail/OncallForm.tsx#L36>) | `save` | p064 |
| 249 | Форма | [OncallForm L84](<../../src/app/[locale]/(agent)/agent/settings/mail/OncallForm.tsx#L84>) | `oncallTestAction` | p064 |
| 250 | Форма | [SupportAddresses L70](<../../src/app/[locale]/(agent)/agent/settings/mail/SupportAddresses.tsx#L70>) | `inboundTestAction` | p064 |
| 251 | Форма | [SupportAddresses L94](<../../src/app/[locale]/(agent)/agent/settings/mail/SupportAddresses.tsx#L94>) | `save` | p064 |
| 252 | Форма | [MailQueuePage L162](<../../src/app/[locale]/(agent)/agent/settings/mail/queue/page.tsx#L162>) | `get` | p066 |
| 253 | Форма | [SettingsPage L79](<../../src/app/[locale]/(agent)/agent/settings/page.tsx#L79>) |  | p053 |
| 254 | Форма | [RuleEditor L321](<../../src/app/[locale]/(agent)/agent/settings/rules/RuleEditor.tsx#L321>) |  | p068, p069 |
| 255 | Форма | [RulePage L106](<../../src/app/[locale]/(agent)/agent/settings/rules/[ruleId]/page.tsx#L106>) | `setRuleEnabledAction` | p068 |
| 256 | Форма | [RulesSettingsPage L172](<../../src/app/[locale]/(agent)/agent/settings/rules/page.tsx#L172>) | `get` | p067 |
| 257 | Форма | [RulesSettingsPage L233](<../../src/app/[locale]/(agent)/agent/settings/rules/page.tsx#L233>) | `setRuleEnabledAction` | p067 |
| 258 | Форма | [RulesSettingsPage L248](<../../src/app/[locale]/(agent)/agent/settings/rules/page.tsx#L248>) | `moveRuleAction` | p067 |
| 259 | Форма | [RuleEditor L81](<../../src/app/[locale]/(agent)/agent/settings/search/RuleEditor.tsx#L81>) | `submit` | p056 |
| 260 | Форма | [SearchSettings L122](<../../src/app/[locale]/(agent)/agent/settings/search/SearchSettings.tsx#L122>) | `submit` | p056 |
| 261 | Форма | [PushForm L95](<../../src/app/[locale]/(agent)/agent/settings/servers/PushForm.tsx#L95>) | `action` | p071 |
| 262 | Форма | [PushForm L117](<../../src/app/[locale]/(agent)/agent/settings/servers/PushForm.tsx#L117>) |  | p071 |
| 263 | Форма | [PushForm L137](<../../src/app/[locale]/(agent)/agent/settings/servers/PushForm.tsx#L137>) | `action` | p071 |
| 264 | Форма | [ServerForm L63](<../../src/app/[locale]/(agent)/agent/settings/servers/ServerForm.tsx#L63>) | `action` | p071, p072 |
| 265 | Форма | [WidgetForm L112](<../../src/app/[locale]/(agent)/agent/settings/servers/WidgetForm.tsx#L112>) | `action` | p071 |
| 266 | Форма | [WidgetForm L175](<../../src/app/[locale]/(agent)/agent/settings/servers/WidgetForm.tsx#L175>) |  | p071 |
| 267 | Форма | [ServerPage L111](<../../src/app/[locale]/(agent)/agent/settings/servers/[code]/page.tsx#L111>) | `checkServerAction` | p071 |
| 268 | Форма | [ServerPage L199](<../../src/app/[locale]/(agent)/agent/settings/servers/[code]/page.tsx#L199>) | `enableServerAction` | p071 |
| 269 | Форма | [ServersPage L56](<../../src/app/[locale]/(agent)/agent/settings/servers/page.tsx#L56>) | `get` | p070 |
| 270 | Форма | [ServersPage L108](<../../src/app/[locale]/(agent)/agent/settings/servers/page.tsx#L108>) | `checkServerAction` | p070 |
| 271 | Форма | [HolidaysForm L96](<../../src/app/[locale]/(agent)/agent/settings/sla/HolidaysForm.tsx#L96>) | `action` | p073 |
| 272 | Форма | [SlaPoliciesForm L151](<../../src/app/[locale]/(agent)/agent/settings/sla/SlaPoliciesForm.tsx#L151>) |  | p073 |
| 273 | Форма | [TimingsForm L26](<../../src/app/[locale]/(agent)/agent/settings/sla/TimingsForm.tsx#L26>) | `saveTimingsAction` | p073 |
| 274 | Форма | [WaitGameForm L23](<../../src/app/[locale]/(agent)/agent/settings/sla/WaitGameForm.tsx#L23>) | `saveWaitGameAction` | p073 |
| 275 | Форма | [WeekEditor L30](<../../src/app/[locale]/(agent)/agent/settings/sla/WeekEditor.tsx#L30>) | `saveCalendarAction` | p073 |
| 276 | Форма | [SlaSettingsPage L294](<../../src/app/[locale]/(agent)/agent/settings/sla/page.tsx#L294>) | `saveSlaCategoryAction` | p073 |
| 277 | Форма | [SlaSettingsPage L350](<../../src/app/[locale]/(agent)/agent/settings/sla/page.tsx#L350>) | `savePickupAction` | p073 |
| 278 | Форма | [SlaSettingsPage L384](<../../src/app/[locale]/(agent)/agent/settings/sla/page.tsx#L384>) | `saveSalesSlaAction` | p073 |
| 279 | Форма | [DirectoryToolbar L52](<../../src/app/[locale]/(agent)/agent/settings/staff/DirectoryToolbar.tsx#L52>) | `action` | p074 |
| 280 | Форма | [InviteStaffForm L15](<../../src/app/[locale]/(agent)/agent/settings/staff/InviteStaffForm.tsx#L15>) | `inviteStaffAction` | p074 |
| 281 | Форма | [StaffRecords L129](<../../src/app/[locale]/(agent)/agent/settings/staff/StaffRecords.tsx#L129>) | `get` | p074 |
| 282 | Форма | [StaffRecords L172](<../../src/app/[locale]/(agent)/agent/settings/staff/StaffRecords.tsx#L172>) |  | p074 |
| 283 | Форма | [StaffRecords L176](<../../src/app/[locale]/(agent)/agent/settings/staff/StaffRecords.tsx#L176>) | `get` | p074 |
| 284 | Форма | [openWith L108](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L108>) | `get` | p074 |
| 285 | Форма | [policy L137](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L137>) |  | p074 |
| 286 | Форма | [policy L147](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L147>) | `get` | p074 |
| 287 | Форма | [StaffSettingsPage L230](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L230>) |  | p074 |
| 288 | Форма | [StaffSettingsPage L251](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L251>) |  | p074 |
| 289 | Форма | [StaffSettingsPage L289](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L289>) |  | p074 |
| 290 | Форма | [StaffSettingsPage L327](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L327>) |  | p074 |
| 291 | Форма | [StaffSettingsPage L337](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L337>) |  | p074 |
| 292 | Форма | [StaffSettingsPage L385](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L385>) |  | p074 |
| 293 | Форма | [TagEditor L45](<../../src/app/[locale]/(agent)/agent/settings/tags/TagEditor.tsx#L45>) | `action` | p075 |
| 294 | Форма | [TagFilters L21](<../../src/app/[locale]/(agent)/agent/settings/tags/TagFilters.tsx#L21>) |  | p075 |
| 295 | Форма | [Editor L63](<../../src/app/[locale]/(agent)/agent/settings/templates/TemplateFields.tsx#L63>) | `action` | p077, p078 |
| 296 | Форма | [TemplatesSettingsPage L91](<../../src/app/[locale]/(agent)/agent/settings/templates/page.tsx#L91>) | `get` | p076 |
| 297 | Форма | [Deliveries L45](<../../src/app/[locale]/(agent)/agent/settings/webhooks/Deliveries.tsx#L45>) | `sendTestAction` | p080 |
| 298 | Форма | [Deliveries L113](<../../src/app/[locale]/(agent)/agent/settings/webhooks/Deliveries.tsx#L113>) | `retryDeliveryAction` | p080 |
| 299 | Форма | [RotateSecret L48](<../../src/app/[locale]/(agent)/agent/settings/webhooks/RotateSecret.tsx#L48>) |  | p080 |
| 300 | Форма | [WebhookForm L77](<../../src/app/[locale]/(agent)/agent/settings/webhooks/WebhookForm.tsx#L77>) | `action` | p080, p081 |
| 301 | Форма | [WebhooksSettingsPage L68](<../../src/app/[locale]/(agent)/agent/settings/webhooks/page.tsx#L68>) | `get` | p079 |
| 302 | Форма | [ContextBindingsForm L72](<../../src/app/[locale]/(agent)/agent/solutions/[number]/ContextBindingsForm.tsx#L72>) | `submit` | p083 |
| 303 | Форма | [TranslationControls L61](<../../src/app/[locale]/(agent)/agent/solutions/[number]/Languages.tsx#L61>) | `translationAction` | p083 |
| 304 | Форма | [TranslationControls L75](<../../src/app/[locale]/(agent)/agent/solutions/[number]/Languages.tsx#L75>) | `translationAction` | p083 |
| 305 | Форма | [TagsPicker L159](<../../src/app/[locale]/(agent)/agent/solutions/[number]/TagsPicker.tsx#L159>) |  | p083 |
| 306 | Форма | [TranslationSideBySide L102](<../../src/app/[locale]/(agent)/agent/solutions/[number]/TranslationSideBySide.tsx#L102>) | `confirmAndPublishTranslationAction` | p083 |
| 307 | Форма | [SolutionEditorPage L911](<../../src/app/[locale]/(agent)/agent/solutions/[number]/page.tsx#L911>) | `archiveAction` | p083 |
| 308 | Форма | [SolutionEditorPage L1006](<../../src/app/[locale]/(agent)/agent/solutions/[number]/page.tsx#L1006>) | `unbindSignatureAction` | p083 |
| 309 | Форма | [SolutionEditorPage L1024](<../../src/app/[locale]/(agent)/agent/solutions/[number]/page.tsx#L1024>) | `bindSignatureAction` | p083 |
| 310 | Форма | [History L177](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/History.tsx#L177>) | `restoreVersionAction` | p083 |
| 311 | Форма | [History L215](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/History.tsx#L215>) | `restoreVersionAction` | p083 |
| 312 | Форма | [StaffNotes L76](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/StaffNotes.tsx#L76>) |  | p083 |
| 313 | Форма | [StaffNotes L133](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/StaffNotes.tsx#L133>) |  | p083 |
| 314 | Форма | [SolutionsPage L230](<../../src/app/[locale]/(agent)/agent/solutions/page.tsx#L230>) | `get` | p082 |
| 315 | Форма | [AiBlock L126](<../../src/app/[locale]/(agent)/agent/tickets/[number]/AiBlock.tsx#L126>) | `acceptTriageAction` | p106 |
| 316 | Форма | [AiBlock L140](<../../src/app/[locale]/(agent)/agent/tickets/[number]/AiBlock.tsx#L140>) | `acceptTriageAction` | p106 |
| 317 | Форма | [ArticleFlagForm L31](<../../src/app/[locale]/(agent)/agent/tickets/[number]/ArticleFlagForm.tsx#L31>) | `action` | p106 |
| 318 | Форма | [AutoSaveSelect L84](<../../src/app/[locale]/(agent)/agent/tickets/[number]/AutoSaveSelect.tsx#L84>) | `fallbackAction` | p106 |
| 319 | Форма | [CodeKnowledgeBlock L75](<../../src/app/[locale]/(agent)/agent/tickets/[number]/CodeKnowledgeBlock.tsx#L75>) | `createSolutionFromEntryAction` | p106 |
| 320 | Форма | [CodeKnowledgeBlock L93](<../../src/app/[locale]/(agent)/agent/tickets/[number]/CodeKnowledgeBlock.tsx#L93>) | `requestAnalysisAction` | p106 |
| 321 | Форма | [Composer L457](<../../src/app/[locale]/(agent)/agent/tickets/[number]/Composer.tsx#L457>) | `action` | p106 |
| 322 | Форма | [body L78](<../../src/app/[locale]/(agent)/agent/tickets/[number]/DevTaskBlock.tsx#L78>) | `actions.status` | p041, p106 |
| 323 | Форма | [body L113](<../../src/app/[locale]/(agent)/agent/tickets/[number]/DevTaskBlock.tsx#L113>) | `actions.unlink` | p041, p106 |
| 324 | Форма | [DevTaskDialog L52](<../../src/app/[locale]/(agent)/agent/tickets/[number]/DevTaskDialog.tsx#L52>) | `action` | p041, p106 |
| 325 | Форма | [FlagAiAnswer L33](<../../src/app/[locale]/(agent)/agent/tickets/[number]/FlagAiAnswer.tsx#L33>) | `flagAiAnswerAction` | p106 |
| 326 | Форма | [FreeAnswerBlock L86](<../../src/app/[locale]/(agent)/agent/tickets/[number]/FreeAnswerBlock.tsx#L86>) | `markFreeAnswerAction` | p106 |
| 327 | Форма | [FreeAnswerBlock L95](<../../src/app/[locale]/(agent)/agent/tickets/[number]/FreeAnswerBlock.tsx#L95>) | `markFreeAnswerAction` | p106 |
| 328 | Форма | [KnowledgeMarkForm L37](<../../src/app/[locale]/(agent)/agent/tickets/[number]/KnowledgeMarkForm.tsx#L37>) | `unmark` | p106 |
| 329 | Форма | [KnowledgeMarkForm L44](<../../src/app/[locale]/(agent)/agent/tickets/[number]/KnowledgeMarkForm.tsx#L44>) | `mark` | p106 |
| 330 | Форма | [KnownProblemBlock L50](<../../src/app/[locale]/(agent)/agent/tickets/[number]/KnownProblemBlock.tsx#L50>) | `unlinkTicketAction` | p106 |
| 331 | Форма | [KnownProblemBlock L58](<../../src/app/[locale]/(agent)/agent/tickets/[number]/KnownProblemBlock.tsx#L58>) | `linkTicketAction` | p106 |
| 332 | Форма | [KnownProblemBlock L80](<../../src/app/[locale]/(agent)/agent/tickets/[number]/KnownProblemBlock.tsx#L80>) | `createFromTicketAction` | p106 |
| 333 | Форма | [PriorityField L77](<../../src/app/[locale]/(agent)/agent/tickets/[number]/PriorityField.tsx#L77>) | `fallbackAction` | p106 |
| 334 | Форма | [SnoozeControl L36](<../../src/app/[locale]/(agent)/agent/tickets/[number]/SnoozeControl.tsx#L36>) | `action` | p106 |
| 335 | Форма | [SnoozeControl L55](<../../src/app/[locale]/(agent)/agent/tickets/[number]/SnoozeControl.tsx#L55>) | `action` | p106 |
| 336 | Форма | [SolutionBlock L25](<../../src/app/[locale]/(agent)/agent/tickets/[number]/SolutionBlock.tsx#L25>) | `createSolutionAction` | p106 |
| 337 | Форма | [button L21](<../../src/app/[locale]/(agent)/agent/tickets/[number]/SummaryBlock.tsx#L21>) | `summarizeAction` | p023, p106 |
| 338 | Форма | [TeamBody L108](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TeamBody.tsx#L108>) |  | p106 |
| 339 | Форма | [TicketActionForm L215](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketActionForm.tsx#L215>) |  | p106 |
| 340 | Форма | [DialogActionForm L285](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketActionForm.tsx#L285>) |  | p106 |
| 341 | Форма | [TicketHeaderActions L176](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketHeaderActions.tsx#L176>) | `callFromTicketAction` | p106 |
| 342 | Форма | [TicketHeaderActions L190](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketHeaderActions.tsx#L190>) | `inviteSenderAction` | p106 |
| 343 | Форма | [TicketNotices L55](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketNotices.tsx#L55>) | `closeOnRequestAction` | p106 |
| 344 | Форма | [TicketTags L36](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketTags.tsx#L36>) | `removeTagAction` | p106 |
| 345 | Форма | [TicketTags L55](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketTags.tsx#L55>) | `addTagAction` | p106 |
| 346 | Форма | [rows L283](<../../src/app/[locale]/(agent)/agent/tickets/[number]/Timeline.tsx#L283>) | `translateMessageAction` | p106 |
| 347 | Форма | [TriageStrip L52](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TriageStrip.tsx#L52>) | `acceptTriageAction` | p106 |
| 348 | Форма | [TriageStrip L59](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TriageStrip.tsx#L59>) | `acceptTriageAction` | p106 |
| 349 | Форма | [StaffTicketForm L301](<../../src/app/[locale]/(agent)/agent/tickets/new/StaffTicketForm.tsx#L301>) | `action` | p107 |
| 350 | Форма | [NewTicketForClientPage L113](<../../src/app/[locale]/(agent)/agent/tickets/new/page.tsx#L113>) |  | p107 |
| 351 | Форма | [AiAnswerPage L57](<../../src/app/[locale]/(auth)/ai-answer/page.tsx#L57>) | `aiAnswerAction` | p114 |
| 352 | Форма | [ConfirmEmailPage L67](<../../src/app/[locale]/(auth)/confirm-email/page.tsx#L67>) | `confirmEmailAction` | p108 |
| 353 | Форма | [InvitePage L64](<../../src/app/[locale]/(auth)/invite/page.tsx#L64>) | `signOutForInvitationAction` | p109 |
| 354 | Форма | [InvitePage L72](<../../src/app/[locale]/(auth)/invite/page.tsx#L72>) | `acceptInvitationAction` | p109 |
| 355 | Форма | [LoginLinkForm L32](<../../src/app/[locale]/(auth)/login/LoginLinkForm.tsx#L32>) | `action` | p110, p115 |
| 356 | Форма | [ServerAddressForm L39](<../../src/app/[locale]/(auth)/login/ServerAddressForm.tsx#L39>) | `action` | p110 |
| 357 | Форма | [LoginLinkPage L40](<../../src/app/[locale]/(auth)/login/link/page.tsx#L40>) | `completeLoginLinkAction` | p111 |
| 358 | Форма | [LoginPage L135](<../../src/app/[locale]/(auth)/login/page.tsx#L135>) | `get` | p110 |
| 359 | Форма | [LoginPage L149](<../../src/app/[locale]/(auth)/login/page.tsx#L149>) | `forgetServerAction` | p110 |
| 360 | Форма | [TelegramLoginPage L33](<../../src/app/[locale]/(auth)/login/tg/page.tsx#L33>) | `completeTelegramLoginAction` | p112 |
| 361 | Форма | [RatePage L63](<../../src/app/[locale]/(auth)/rate/page.tsx#L63>) | `rateByLinkAction` | p113 |
| 362 | Форма | [StaffLoginForm L58](<../../src/app/[locale]/(auth)/staff/login/StaffLoginForm.tsx#L58>) | `action` | p115 |
| 363 | Форма | [StaffLoginPage L83](<../../src/app/[locale]/(auth)/staff/login/page.tsx#L83>) | `get` | p115 |
| 364 | Форма | [StaffSetupForm L34](<../../src/app/[locale]/(auth)/staff/setup/StaffSetupForm.tsx#L34>) | `action` | p116 |
| 365 | Форма | [SelectOrganizationPage L39](<../../src/app/[locale]/(gate)/select-organization/page.tsx#L39>) | `selectOrganizationAction` | p129 |
| 366 | Форма | [WelcomePage L61](<../../src/app/[locale]/(gate)/welcome/page.tsx#L61>) | `acknowledgePolicyAction` | p130 |
| 367 | Форма | [WelcomePage L92](<../../src/app/[locale]/(gate)/welcome/page.tsx#L92>) |  | p130 |
| 368 | Форма | [ClientHomePage L199](<../../src/app/[locale]/(portal)/(home)/page.tsx#L199>) | `dismissHintsAction` | p131 |
| 369 | Форма | [DescribeBox L65](<../../src/app/[locale]/(portal)/DescribeBox.tsx#L65>) |  | p131 |
| 370 | Форма | [AnnouncementBanners L31](<../../src/app/[locale]/(portal)/announcements-view.tsx#L31>) | `dismissAnnouncementAction` | p131 |
| 371 | Форма | [ChatStart L84](<../../src/app/[locale]/(portal)/chat/ChatStart.tsx#L84>) |  | p148 |
| 372 | Форма | [ClientReleasesPage L20](<../../src/app/[locale]/(portal)/help/releases/page.tsx#L20>) |  | p003 |
| 373 | Форма | [IdeaCommentForm L37](<../../src/app/[locale]/(portal)/ideas/[number]/IdeaCommentForm.tsx#L37>) | `action` | p138 |
| 374 | Форма | [EditIdeaForm L59](<../../src/app/[locale]/(portal)/ideas/[number]/edit/EditIdeaForm.tsx#L59>) | `action` | p139 |
| 375 | Форма | [ClientIdeaPage L166](<../../src/app/[locale]/(portal)/ideas/[number]/page.tsx#L166>) | `followAction` | p138 |
| 376 | Форма | [ClientIdeaPage L182](<../../src/app/[locale]/(portal)/ideas/[number]/page.tsx#L182>) | `showOrgAction` | p138 |
| 377 | Форма | [Fields L147](<../../src/app/[locale]/(portal)/ideas/new/NewIdeaForm.tsx#L147>) | `action` | p141 |
| 378 | Форма | [ClientIdeasPage L96](<../../src/app/[locale]/(portal)/ideas/page.tsx#L96>) | `get` | p137 |
| 379 | Форма | [InviteForm L44](<../../src/app/[locale]/(portal)/org/InviteForm.tsx#L44>) | `action` | p144 |
| 380 | Форма | [OrgPage L122](<../../src/app/[locale]/(portal)/org/page.tsx#L122>) | `setMemberStateAction` | p144 |
| 381 | Форма | [OrgPage L142](<../../src/app/[locale]/(portal)/org/page.tsx#L142>) | `get` | p144 |
| 382 | Форма | [OrgPage L184](<../../src/app/[locale]/(portal)/org/page.tsx#L184>) | `get` | p144 |
| 383 | Форма | [OrgPage L192](<../../src/app/[locale]/(portal)/org/page.tsx#L192>) | `setMemberStateAction` | p144 |
| 384 | Форма | [ProblemsPage L61](<../../src/app/[locale]/(portal)/problems/page.tsx#L61>) | `reportAffectedFromListAction` | p146 |
| 385 | Форма | [ChannelsSection L46](<../../src/app/[locale]/(portal)/settings/ChannelsSection.tsx#L46>) | `unlinkTelegramAction` | p147 |
| 386 | Форма | [ChannelsSection L63](<../../src/app/[locale]/(portal)/settings/ChannelsSection.tsx#L63>) | `removePhoneAction` | p147 |
| 387 | Форма | [EmailSection L30](<../../src/app/[locale]/(portal)/settings/EmailSection.tsx#L30>) | `requestEmailConfirmationAction` | p147 |
| 388 | Форма | [WhatsAppSection L39](<../../src/app/[locale]/(portal)/settings/WhatsAppSection.tsx#L39>) | `startWhatsAppLinkAction` | p147 |
| 389 | Форма | [WhatsAppSection L49](<../../src/app/[locale]/(portal)/settings/WhatsAppSection.tsx#L49>) | `unlinkWhatsAppAction` | p147 |
| 390 | Форма | [WhatsAppSection L56](<../../src/app/[locale]/(portal)/settings/WhatsAppSection.tsx#L56>) | `saveWhatsAppConsentAction` | p147 |
| 391 | Форма | [ClientSettingsPage L105](<../../src/app/[locale]/(portal)/settings/page.tsx#L105>) | `signOutAction` | p147 |
| 392 | Форма | [ClientTicketsPage L95](<../../src/app/[locale]/(portal)/tickets/(list)/page.tsx#L95>) | `get` | p149 |
| 393 | Форма | [ChoiceForm L52](<../../src/app/[locale]/(portal)/tickets/[number]/AiMessage.tsx#L52>) | `aiFeedbackAction` | p150 |
| 394 | Форма | [form L28](<../../src/app/[locale]/(portal)/tickets/[number]/CloseRequestDialog.tsx#L28>) | `requestCloseAction` | p150 |
| 395 | Форма | [Fields L159](<../../src/app/[locale]/(portal)/tickets/[number]/ReplyForm.tsx#L159>) | `action` | p150 |
| 396 | Форма | [visibilityForm L86](<../../src/app/[locale]/(portal)/tickets/[number]/TicketActions.tsx#L86>) | `visibilityAction` | p150 |
| 397 | Форма | [watchForm L95](<../../src/app/[locale]/(portal)/tickets/[number]/TicketActions.tsx#L95>) | `watchAction` | p150 |
| 398 | Форма | [TicketActions L122](<../../src/app/[locale]/(portal)/tickets/[number]/TicketActions.tsx#L122>) | `confirmAction` | p150 |
| 399 | Форма | [TicketPage L118](<../../src/app/[locale]/(portal)/tickets/[number]/page.tsx#L118>) | `switchToTicketAction` | p150 |
| 400 | Форма | [Fields L233](<../../src/app/[locale]/(portal)/tickets/new/NewTicketForm.tsx#L233>) | `action` | p151 |
| 401 | Форма | [ClientChannelsForm L66](<../../src/ui/components/ClientChannelsForm.tsx#L66>) | `save` | p147 |
| 402 | Форма | [form L83](<../../src/ui/components/ConfirmDialog.tsx#L83>) | `action` | p007, p026, p032, p036, p038, p040, p010, p047, p041, p050, p060, p058, p062, p066, p068, p056, p071, p075, p080, p083, p118, p144, p147, p150 |
| 403 | Форма | [NotificationPrefsForm L35](<../../src/ui/components/NotificationPrefsForm.tsx#L35>) | `save` | p007 |
| 404 | Форма | [NotificationsList L52](<../../src/ui/components/NotificationsList.tsx#L52>) | `markAll` | p044, p142 |
| 405 | Форма | [ReauthNotice L11](<../../src/ui/components/ReauthNotice.tsx#L11>) | `action` | p130, p147 |
| 406 | Форма | [SearchField L91](<../../src/ui/components/SearchField.tsx#L91>) | `get` | p043, p026, p030, p029, p032, p027, p028, p023, p022, p160, p161, p162, p036, p035, p163, p040, p033, p010, p009, p103, p092, p091, p097, p099, p104, p102, p093, p090, p089, p098, p087, p086, p096, p094, p100, p018, p164, p017, p024, p165, p025, p014, p019, p012, p013, p020, p021, p166, p015, p016, p044, p048, p047, p046, p049, p041, p039, p050, p167, p051, p052, p105, p060, p059, p058, p054, p065, p055, p062, p063, p061, p066, p053, p068, p069, p067, p056, p073, p074, p075, p077, p078, p076, p079, p083, p082, p106, p107, p113, p118, p124, p120, p126, p127, p145, p134, p003, p133, p139, p141, p137, p142, p146, p149, p150, p151, p123, p001 |
| 407 | Форма | [SessionsList L76](<../../src/ui/components/SessionsList.tsx#L76>) | `revoke` | p007, p147 |
| 408 | Форма | [StaffAwayForm L37](<../../src/ui/components/StaffAwayForm.tsx#L37>) | `action` | p007, p074 |
| 409 | Форма | [StaffAwayForm L48](<../../src/ui/components/StaffAwayForm.tsx#L48>) | `action` | p007, p074 |
| 410 | Форма | [SearchBox L168](<../../src/ui/kb/SearchBox.tsx#L168>) | `searchPath` | p132, p134, p133, p136, p122, p158, p155, p153, p154 |
| 411 | Форма | [NpsFields L46](<../../src/ui/nps/NpsFields.tsx#L46>) | `action` | p131 |
| 412 | Форма | [Comments L136](<../../src/ui/reader/Comments.tsx#L136>) |  | p097, p134 |
| 413 | Форма | [FeedbackForm L158](<../../src/ui/reader/FeedbackForm.tsx#L158>) |  | p118, p134, p155 |
| 414 | Форма | [SignOutForm L12](<../../src/ui/shell/SignOutForm.tsx#L12>) | `action` | p128, p129 |
| 415 | Форма | [SiteChat L403](<../../src/ui/site-chat/SiteChat.tsx#L403>) | `start` | p123 |
| 416 | Форма | [SiteChat L586](<../../src/ui/site-chat/SiteChat.tsx#L586>) | `send` | p123 |
| 417 | Форма | [RateFields L39](<../../src/ui/ticket/RateFields.tsx#L39>) | `action` | p150 |
| 418 | Форма | [ChatTab L95](<../../src/ui/widget/ChatTab.tsx#L95>) | `send` | p124, p127 |
| 419 | Форма | [ReportView L319](<../../src/ui/widget/ReportView.tsx#L319>) |  | p120, p127 |
| 420 | Форма | [TicketView L413](<../../src/ui/widget/TicketView.tsx#L413>) |  | p124, p126, p127 |

## Диалоги, подтверждения и панели

| № | Вид | Компонент и строка | Действие или ключ | Страницы |
| ---: | --- | --- | --- | --- |
| 1 | Подтверждение | [AgentAnnouncementsPage L250](<../../src/app/[locale]/(agent)/agent/announcements/page.tsx#L250>) | `endAnnouncementAction` | p026 |
| 2 | Диалог | [CallReview L94](<../../src/app/[locale]/(agent)/agent/calls/CallReview.tsx#L94>) |  | p029 |
| 3 | Подтверждение | [AgentCandidatePage L222](<../../src/app/[locale]/(agent)/agent/candidates/[id]/page.tsx#L222>) | `mergeCandidateAction` | p032 |
| 4 | Подтверждение | [AgentCandidatePage L241](<../../src/app/[locale]/(agent)/agent/candidates/[id]/page.tsx#L241>) | `mergeCandidateAction` | p032 |
| 5 | Подтверждение | [AgentCandidatePage L256](<../../src/app/[locale]/(agent)/agent/candidates/[id]/page.tsx#L256>) | `rejectCandidateAction` | p032 |
| 6 | Подтверждение | [CodeEntryPage L220](<../../src/app/[locale]/(agent)/agent/code-knowledge/[key]/page.tsx#L220>) | `rejectEntryAction` | p036 |
| 7 | Подтверждение | [CodeModulesPage L86](<../../src/app/[locale]/(agent)/agent/code-knowledge/modules/page.tsx#L86>) | `approveModuleAction` | p038 |
| 8 | Подтверждение | [CodeModulesPage L97](<../../src/app/[locale]/(agent)/agent/code-knowledge/modules/page.tsx#L97>) | `rejectModuleAction` | p038 |
| 9 | Диалог | [CampaignConfirm L18](<../../src/app/[locale]/(agent)/agent/contacts/CampaignControls.tsx#L18>) |  | p163 |
| 10 | Диалог | [NewScript L16](<../../src/app/[locale]/(agent)/agent/contacts/ScriptDialogs.tsx#L16>) |  | p163 |
| 11 | Диалог | [ConfirmScript L33](<../../src/app/[locale]/(agent)/agent/contacts/ScriptDialogs.tsx#L33>) |  | p163 |
| 12 | Подтверждение | [confirm L63](<../../src/app/[locale]/(agent)/agent/dev-tasks/TaskPanel.tsx#L63>) | `devLinkAction` | p040 |
| 13 | Подтверждение | [StaffComments L60](<../../src/app/[locale]/(agent)/agent/ideas/[number]/StaffComments.tsx#L60>) | `moderateCommentAction` | p010 |
| 14 | Подтверждение | [AgentIdeaPage L146](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx#L146>) | `mergeIdeaAction` | p010 |
| 15 | Подтверждение | [AgentIdeaPage L168](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx#L168>) | `declineIdeaAction` | p010 |
| 16 | Подтверждение | [AgentIdeaPage L366](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx#L366>) | `mergeIdeaAction` | p010 |
| 17 | Подтверждение | [OrgPeople L177](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx#L177>) | `changeRoleAction` | p047 |
| 18 | Подтверждение | [OrgPeople L192](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx#L192>) | `setMemberStateStaffAction` | p047 |
| 19 | Подтверждение | [OrgPeople L219](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx#L219>) | `anonymizeMemberAction` | p047 |
| 20 | Подтверждение | [rows L60](<../../src/app/[locale]/(agent)/agent/problems/[number]/TicketDesk.tsx#L60>) | `setTicketLinkAction` | p041 |
| 21 | Подтверждение | [headerActions L140](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx#L140>) | `problemShownAction` | p041 |
| 22 | Подтверждение | [signaturesCard L186](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx#L186>) | `removeSignatureAction` | p041 |
| 23 | Подтверждение | [BulkControls L259](<../../src/app/[locale]/(agent)/agent/queues/BulkBar.tsx#L259>) | `confirmBulk` | p050 |
| 24 | Диалог | [PeekDialog L15](<../../src/app/[locale]/(agent)/agent/queues/PeekDialog.tsx#L15>) |  | p050 |
| 25 | Подтверждение | [QueueNav L116](<../../src/app/[locale]/(agent)/agent/queues/QueueNav.tsx#L116>) | `deleteFilterAction` | p050 |
| 26 | Диалог | [WorkSwitcher L39](<../../src/app/[locale]/(agent)/agent/queues/WorkSwitcher.tsx#L39>) |  | p050, p106 |
| 27 | Подтверждение | [AgentTokenPage L76](<../../src/app/[locale]/(agent)/agent/settings/agents/[id]/page.tsx#L76>) | `revokeTokenAction` | p060 |
| 28 | Подтверждение | [AgentTokenPage L164](<../../src/app/[locale]/(agent)/agent/settings/agents/[id]/page.tsx#L164>) | `eventParentAction` | p060 |
| 29 | Подтверждение | [AiSettingsPage L220](<../../src/app/[locale]/(agent)/agent/settings/ai/page.tsx#L220>) | `liftAiCutoffAction` | p058 |
| 30 | Подтверждение | [AiSettingsPage L240](<../../src/app/[locale]/(agent)/agent/settings/ai/page.tsx#L240>) | `liftTriageFieldOffAction` | p058 |
| 31 | Подтверждение | [MacroPage L65](<../../src/app/[locale]/(agent)/agent/settings/macros/[macroId]/page.tsx#L65>) | `deleteMacroAction` | p062 |
| 32 | Подтверждение | [RetryForm L54](<../../src/app/[locale]/(agent)/agent/settings/mail/queue/RetryForm.tsx#L54>) | `action` | p066 |
| 33 | Подтверждение | [RulePage L158](<../../src/app/[locale]/(agent)/agent/settings/rules/[ruleId]/page.tsx#L158>) | `deleteRuleAction` | p068 |
| 34 | Подтверждение | [RulePage L170](<../../src/app/[locale]/(agent)/agent/settings/rules/[ruleId]/page.tsx#L170>) | `restoreBuiltinRuleAction` | p068 |
| 35 | Подтверждение | [SearchSettings L135](<../../src/app/[locale]/(agent)/agent/settings/search/SearchSettings.tsx#L135>) | `submit` | p056 |
| 36 | Диалог | [PushForm L114](<../../src/app/[locale]/(agent)/agent/settings/servers/PushForm.tsx#L114>) |  | p071 |
| 37 | Диалог | [WidgetForm L172](<../../src/app/[locale]/(agent)/agent/settings/servers/WidgetForm.tsx#L172>) |  | p071 |
| 38 | Подтверждение | [ServerPage L195](<../../src/app/[locale]/(agent)/agent/settings/servers/[code]/page.tsx#L195>) | `disableServerAction` | p071 |
| 39 | Подтверждение | [TagsSettingsPage L149](<../../src/app/[locale]/(agent)/agent/settings/tags/page.tsx#L149>) | `deleteTagAction` | p075 |
| 40 | Подтверждение | [Deliveries L62](<../../src/app/[locale]/(agent)/agent/settings/webhooks/Deliveries.tsx#L62>) | `retryFailedAction` | p080 |
| 41 | Диалог | [RotateSecret L45](<../../src/app/[locale]/(agent)/agent/settings/webhooks/RotateSecret.tsx#L45>) |  | p080 |
| 42 | Подтверждение | [WebhookPage L130](<../../src/app/[locale]/(agent)/agent/settings/webhooks/[endpointId]/page.tsx#L130>) | `deleteWebhookAction` | p080 |
| 43 | Диалог | [WhatChanged L33](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/actions/WhatChanged.tsx#L33>) |  | p083 |
| 44 | Подтверждение | [LockBanner L152](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/LockBanner.tsx#L152>) |  | p083 |
| 45 | Диалог | [ReusablePicker L67](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/ReusablePicker.tsx#L67>) |  | p083 |
| 46 | Диалог | [ArticlePicker L104](<../../src/app/[locale]/(agent)/agent/tickets/[number]/ArticlePicker.tsx#L104>) |  | p106 |
| 47 | Диалог | [Composer L777](<../../src/app/[locale]/(agent)/agent/tickets/[number]/Composer.tsx#L777>) |  | p106 |
| 48 | Диалог | [Composer L810](<../../src/app/[locale]/(agent)/agent/tickets/[number]/Composer.tsx#L810>) |  | p106 |
| 49 | Диалог | [Composer L827](<../../src/app/[locale]/(agent)/agent/tickets/[number]/Composer.tsx#L827>) |  | p106 |
| 50 | Диалог | [CustomerHistory L82](<../../src/app/[locale]/(agent)/agent/tickets/[number]/CustomerHistory.tsx#L82>) |  | p106 |
| 51 | Диалог | [DevTaskDialog L50](<../../src/app/[locale]/(agent)/agent/tickets/[number]/DevTaskDialog.tsx#L50>) |  | p041, p106 |
| 52 | Диалог | [MergeDialog L27](<../../src/app/[locale]/(agent)/agent/tickets/[number]/MergeDialog.tsx#L27>) |  | p106 |
| 53 | Диалог | [ReturnDialog L28](<../../src/app/[locale]/(agent)/agent/tickets/[number]/ReturnDialog.tsx#L28>) |  | p106 |
| 54 | Диалог | [TeamPanel L30](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TeamPanel.tsx#L30>) |  | p106 |
| 55 | Диалог | [TicketPlaybook L55](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketPlaybook.tsx#L55>) |  | p106 |
| 56 | Диалог | [TransferDialog L70](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TransferDialog.tsx#L70>) |  | p106 |
| 57 | Панель | [sections L175](<../../src/app/[locale]/(dev)/dev/ui/page.tsx#L175>) |  | p118 |
| 58 | Подтверждение | [sections L553](<../../src/app/[locale]/(dev)/dev/ui/page.tsx#L553>) |  | p118 |
| 59 | Подтверждение | [OrgPage L237](<../../src/app/[locale]/(portal)/org/page.tsx#L237>) | `revokeInvitationAction` | p144 |
| 60 | Диалог | [CloseRequestDialog L65](<../../src/app/[locale]/(portal)/tickets/[number]/CloseRequestDialog.tsx#L65>) |  | p150 |
| 61 | Подтверждение | [visibilityForm L78](<../../src/app/[locale]/(portal)/tickets/[number]/TicketActions.tsx#L78>) | `visibilityAction` | p150 |
| 62 | Подтверждение | [TicketActions L131](<../../src/app/[locale]/(portal)/tickets/[number]/TicketActions.tsx#L131>) | `reopenAction` | p150 |
| 63 | Диалог | [CommandPalette L94](<../../src/ui/agent/CommandPalette.tsx#L94>) |  | Оболочка или отдельный вызов |
| 64 | Диалог | [ShortcutsHelp L22](<../../src/ui/agent/ShortcutsHelp.tsx#L22>) |  | Оболочка или отдельный вызов |
| 65 | Диалог | [ReplyDialog L53](<../../src/ui/chat/wait-game/ReplyDialog.tsx#L53>) |  | p168, p124, p126, p127, p150, p123 |
| 66 | Диалог | [ConfirmDialog L133](<../../src/ui/components/ConfirmDialog.tsx#L133>) |  | p007, p026, p032, p036, p038, p040, p010, p047, p041, p050, p060, p058, p062, p066, p068, p056, p071, p075, p080, p083, p118, p144, p147, p150 |
| 67 | Диалог | [SearchSelect L46](<../../src/ui/components/SearchSelect.tsx#L46>) |  | p043, p026, p030, p029, p032, p027, p028, p023, p022, p160, p161, p162, p036, p035, p163, p040, p033, p010, p009, p103, p092, p091, p099, p104, p102, p093, p090, p089, p098, p087, p086, p096, p094, p100, p018, p164, p017, p024, p165, p025, p014, p019, p012, p013, p020, p021, p166, p015, p016, p048, p047, p046, p049, p041, p039, p050, p167, p105, p058, p054, p065, p055, p062, p063, p061, p066, p053, p068, p069, p067, p056, p073, p074, p075, p077, p078, p076, p083, p082, p106, p107, p113, p118, p120, p127, p134, p133, p139, p141, p137, p149, p151 |
| 68 | Подтверждение | [SessionsList L90](<../../src/ui/components/SessionsList.tsx#L90>) | `revokeOthers` | p007, p147 |
| 69 | Диалог | [ScreenshotMarkup L283](<../../src/ui/doc/ScreenshotMarkup.tsx#L283>) |  | p083 |
