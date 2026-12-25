# Smartup Hub. Экраны, формы и диалоги

[Факт] По коду найдено 186 страниц, 447 мест с формами и 73 мест с диалогами, подтверждениями и панелями.

Пересборка из корня проекта командой `node scripts/docs/hub-screens.mjs`. Источник названий задач и кодов страниц - [UX9](../plans/UX9-report.md). [Порядок проработки](smartup-hub.md).

В адресах указан русский язык. Параметры в скобках заменяются тестовыми значениями. Переадресации и служебные страницы включены. Роль обозначает сценарий просмотра, права проверяет сервер.

Форма считается один раз на место в JSX, даже если повторяется в каждой строке. Диалог с формой попадает в оба раздела. Привязка к страницам идёт по импортам, включая отложенные. Условные ветки могут быть скрыты. Общие оболочки разбираются отдельно от страниц. Виджеты без элемента form, конечные точки API и состояния одной страницы не считаются отдельными формами.

| Раздел | Страницы | Формы в файлах раздела |
| --- | ---: | ---: |
| Кабинет клиента | 23 | 33 |
| Рабочее место сотрудника и руководителя | 128 | 372 |
| Вход и доступ | 9 | 14 |
| Открытая часть | 11 | 0 |
| Встроенный интерфейс | 7 | 0 |
| Подготовка кабинета | 3 | 3 |
| Разработка | 4 | 3 |
| Служебные страницы | 1 | 0 |
| Общие компоненты вне групп маршрутов | 0 | 22 |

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
| [p170](<../../src/app/[locale]/(agent)/agent/kb/read/a/[ref]/page.tsx>) | `/ru/agent/kb/read/a/[ref]` | Прочитать статью | Сотрудник | 2 |
| [p171](<../../src/app/[locale]/(agent)/agent/kb/read/b/[code]/page.tsx>) | `/ru/agent/kb/read/b/[code]` | Просмотреть одну базу | Сотрудник | 3 |
| [p169](<../../src/app/[locale]/(agent)/agent/kb/read/page.tsx>) | `/ru/agent/kb/read` | Найти статью в базе знаний сотрудников | Сотрудник | 2 |
| [p175](<../../src/app/[locale]/(agent)/agent/kb/read/releases/[version]/page.tsx>) | `/ru/agent/kb/read/releases/[version]` | Прочитать релиз | Сотрудник | 2 |
| [p174](<../../src/app/[locale]/(agent)/agent/kb/read/releases/page.tsx>) | `/ru/agent/kb/read/releases` | Просмотреть релизы | Сотрудник | 2 |
| [p172](<../../src/app/[locale]/(agent)/agent/kb/read/s/[ref]/page.tsx>) | `/ru/agent/kb/read/s/[ref]` | Просмотреть раздел базы | Сотрудник | 3 |
| [p173](<../../src/app/[locale]/(agent)/agent/kb/read/search/page.tsx>) | `/ru/agent/kb/read/search` | Найти статью по тексту | Сотрудник | 2 |
| [p180](<../../src/app/[locale]/(agent)/agent/kb/redirects/page.tsx>) | `/ru/agent/kb/redirects` | Управлять прежними адресами справки | Админ | 3 |
| [p176](<../../src/app/[locale]/(agent)/agent/kb/report/page.tsx>) | `/ru/agent/kb/report` | Оценить показатели статей | Сотрудник | 2 |
| [p098](<../../src/app/[locale]/(agent)/agent/kb/review/[number]/page.tsx>) | `/ru/agent/kb/review/[number]` | Согласовать статью | Админ | 10 |
| [p178](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/api/page.tsx>) | `/ru/agent/kb/spaces/[code]/api` | Загрузить и опубликовать документацию API | Админ | 6 |
| [p087](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/page.tsx>) | `/ru/agent/kb/spaces/[code]` | Проверить доступ пространства | Админ | 17 |
| [p088](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/sections/[number]/page.tsx>) | `/ru/agent/kb/spaces/[code]/sections/[number]` | Упорядочить раздел | Админ | 3 |
| [p177](<../../src/app/[locale]/(agent)/agent/kb/spaces/new/page.tsx>) | `/ru/agent/kb/spaces/new` | Создать базу знаний | Админ | 1 |
| [p086](<../../src/app/[locale]/(agent)/agent/kb/spaces/page.tsx>) | `/ru/agent/kb/spaces` | Найти пространство | Админ | 1 |
| [p179](<../../src/app/[locale]/(agent)/agent/kb/tags/page.tsx>) | `/ru/agent/kb/tags` | Управлять тегами статей | Админ | 4 |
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
| [p013](<../../src/app/[locale]/(agent)/agent/metrics/pilot/page.tsx>) | `/ru/agent/metrics/pilot` | Сверить показатели пилота | Админ | 4 |
| [p020](<../../src/app/[locale]/(agent)/agent/metrics/quality/page.tsx>) | `/ru/agent/metrics/quality` | Отобрать ответы на проверку | Админ | 3 |
| [p021](<../../src/app/[locale]/(agent)/agent/metrics/quality/review/page.tsx>) | `/ru/agent/metrics/quality/review` | Оценить ответ сотрудника | Админ | 4 |
| [p166](<../../src/app/[locale]/(agent)/agent/metrics/releases/page.tsx>) | `/ru/agent/metrics/releases` | Оценить публикации релизов | Руководитель | 7 |
| [p015](<../../src/app/[locale]/(agent)/agent/metrics/staff/page.tsx>) | `/ru/agent/metrics/staff` | Сравнить загрузку сотрудников | Админ | 3 |
| [p016](<../../src/app/[locale]/(agent)/agent/metrics/trend/page.tsx>) | `/ru/agent/metrics/trend` | Проверить динамику | Админ | 3 |
| [p045](<../../src/app/[locale]/(agent)/agent/notifications/[id]/page.tsx>) | `/ru/agent/notifications/[id]` | Перейти к источнику уведомления | Админ | 0 |
| [p044](<../../src/app/[locale]/(agent)/agent/notifications/page.tsx>) | `/ru/agent/notifications` | Открыть уведомления сотрудника | Админ | 2 |
| [p048](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/members/[userId]/page.tsx>) | `/ru/agent/organizations/[orgId]/members/[userId]` | Проверить контакты клиента | Админ | 17 |
| [p047](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/page.tsx>) | `/ru/agent/organizations/[orgId]` | Проверить контекст организации | Админ | 37 |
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
| [p105](<../../src/app/[locale]/(agent)/agent/releases/page.tsx>) | `/ru/agent/releases` | Подготовить выпуск | Админ | 7 |
| [p060](<../../src/app/[locale]/(agent)/agent/settings/agents/[id]/page.tsx>) | `/ru/agent/settings/agents/[id]` | Проверить доступ AI-сотрудника | Админ | 3 |
| [p059](<../../src/app/[locale]/(agent)/agent/settings/agents/page.tsx>) | `/ru/agent/settings/agents` | Проверить список AI-сотрудников | Админ | 5 |
| [p058](<../../src/app/[locale]/(agent)/agent/settings/ai/page.tsx>) | `/ru/agent/settings/ai` | Настроить AI-помощника | Админ | 3 |
| [p054](<../../src/app/[locale]/(agent)/agent/settings/audit/page.tsx>) | `/ru/agent/settings/audit` | Проверить историю изменений | Админ | 2 |
| [p065](<../../src/app/[locale]/(agent)/agent/settings/channels/page.tsx>) | `/ru/agent/settings/channels` | Проверить подключённые каналы | Админ | 31 |
| [p181](<../../src/app/[locale]/(agent)/agent/settings/functions/page.tsx>) | `/ru/agent/settings/functions` | Включить и выключить функции | Админ | 4 |
| [p057](<../../src/app/[locale]/(agent)/agent/settings/hrm/page.tsx>) | `/ru/agent/settings/hrm` | Проверить интеграцию Verifix | Админ | 4 |
| [p055](<../../src/app/[locale]/(agent)/agent/settings/knowledge/page.tsx>) | `/ru/agent/settings/knowledge` | Настроить базу решений | Админ | 3 |
| [p062](<../../src/app/[locale]/(agent)/agent/settings/macros/[macroId]/page.tsx>) | `/ru/agent/settings/macros/[macroId]` | Изменить макрос | Админ | 3 |
| [p063](<../../src/app/[locale]/(agent)/agent/settings/macros/new/page.tsx>) | `/ru/agent/settings/macros/new` | Создать макрос | Админ | 2 |
| [p061](<../../src/app/[locale]/(agent)/agent/settings/macros/page.tsx>) | `/ru/agent/settings/macros` | Найти макрос | Админ | 3 |
| [p064](<../../src/app/[locale]/(agent)/agent/settings/mail/page.tsx>) | `/ru/agent/settings/mail` | Настроить почту и уведомления | Админ | 5 |
| [p066](<../../src/app/[locale]/(agent)/agent/settings/mail/queue/page.tsx>) | `/ru/agent/settings/mail/queue` | Найти письмо в очереди | Админ | 3 |
| [p186](<../../src/app/[locale]/(agent)/agent/settings/modules/[moduleId]/page.tsx>) | `/ru/agent/settings/modules/[moduleId]` | Изменить модуль | Админ | 2 |
| [p185](<../../src/app/[locale]/(agent)/agent/settings/modules/import/page.tsx>) | `/ru/agent/settings/modules/import` | Загрузить модули из файла | Админ | 1 |
| [p184](<../../src/app/[locale]/(agent)/agent/settings/modules/new/page.tsx>) | `/ru/agent/settings/modules/new` | Добавить модуль | Админ | 2 |
| [p183](<../../src/app/[locale]/(agent)/agent/settings/modules/page.tsx>) | `/ru/agent/settings/modules` | Управлять модулями продукта | Админ | 3 |
| [p053](<../../src/app/[locale]/(agent)/agent/settings/page.tsx>) | `/ru/agent/settings` | Найти настройку | Админ | 2 |
| [p068](<../../src/app/[locale]/(agent)/agent/settings/rules/[ruleId]/page.tsx>) | `/ru/agent/settings/rules/[ruleId]` | Изменить правило | Админ | 4 |
| [p069](<../../src/app/[locale]/(agent)/agent/settings/rules/new/page.tsx>) | `/ru/agent/settings/rules/new` | Создать правило | Админ | 2 |
| [p067](<../../src/app/[locale]/(agent)/agent/settings/rules/page.tsx>) | `/ru/agent/settings/rules` | Отобрать правила | Админ | 4 |
| [p056](<../../src/app/[locale]/(agent)/agent/settings/search/page.tsx>) | `/ru/agent/settings/search` | Настроить поиск | Админ | 4 |
| [p071](<../../src/app/[locale]/(agent)/agent/settings/servers/[code]/page.tsx>) | `/ru/agent/settings/servers/[code]` | Проверить настройки сервера | Админ | 9 |
| [p072](<../../src/app/[locale]/(agent)/agent/settings/servers/new/page.tsx>) | `/ru/agent/settings/servers/new` | Добавить сервер | Админ | 1 |
| [p070](<../../src/app/[locale]/(agent)/agent/settings/servers/page.tsx>) | `/ru/agent/settings/servers` | Найти сервер Smartup | Админ | 4 |
| [p073](<../../src/app/[locale]/(agent)/agent/settings/sla/page.tsx>) | `/ru/agent/settings/sla` | Проверить сроки и график | Админ | 8 |
| [p074](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx>) | `/ru/agent/settings/staff` | Проверить роли сотрудников | Админ | 19 |
| [p182](<../../src/app/[locale]/(agent)/agent/settings/system/page.tsx>) | `/ru/agent/settings/system` | Проверить состояние системы | Админ | 0 |
| [p075](<../../src/app/[locale]/(agent)/agent/settings/tags/page.tsx>) | `/ru/agent/settings/tags` | Найти тег | Админ | 5 |
| [p077](<../../src/app/[locale]/(agent)/agent/settings/templates/[templateId]/page.tsx>) | `/ru/agent/settings/templates/[templateId]` | Изменить шаблон ответа | Админ | 2 |
| [p078](<../../src/app/[locale]/(agent)/agent/settings/templates/new/page.tsx>) | `/ru/agent/settings/templates/new` | Создать шаблон ответа | Админ | 2 |
| [p076](<../../src/app/[locale]/(agent)/agent/settings/templates/page.tsx>) | `/ru/agent/settings/templates` | Найти шаблон ответа | Админ | 2 |
| [p080](<../../src/app/[locale]/(agent)/agent/settings/webhooks/[endpointId]/page.tsx>) | `/ru/agent/settings/webhooks/[endpointId]` | Проверить состояние вебхука | Админ | 5 |
| [p081](<../../src/app/[locale]/(agent)/agent/settings/webhooks/new/page.tsx>) | `/ru/agent/settings/webhooks/new` | Добавить адрес вебхука | Админ | 1 |
| [p079](<../../src/app/[locale]/(agent)/agent/settings/webhooks/page.tsx>) | `/ru/agent/settings/webhooks` | Найти вебхук | Админ | 3 |
| [p083](<../../src/app/[locale]/(agent)/agent/solutions/[number]/page.tsx>) | `/ru/agent/solutions/[number]` | Открыть редактор решения | Админ | 24 |
| [p084](<../../src/app/[locale]/(agent)/agent/solutions/[number]/preview/page.tsx>) | `/ru/agent/solutions/[number]/preview` | Проверить предпросмотр | Админ | 0 |
| [p085](<../../src/app/[locale]/(agent)/agent/solutions/new/page.tsx>) | `/ru/agent/solutions/new` | Перейти к новой статье | Админ | 0 |
| [p082](<../../src/app/[locale]/(agent)/agent/solutions/page.tsx>) | `/ru/agent/solutions` | Найти готовое решение | Админ | 0 |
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
| [p118](<../../src/app/[locale]/(dev)/dev/ui/page.tsx>) | `/ru/dev/ui` | Сравнить состояния компонентов | Админ | 8 |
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
| 5 | Форма | [CardBody L168](<../../src/app/[locale]/(agent)/agent/calls/CallCard.tsx#L168>) | `action` | Оболочка или отдельный вызов |
| 6 | Форма | [form L45](<../../src/app/[locale]/(agent)/agent/calls/CallReview.tsx#L45>) | `submit` | p029 |
| 7 | Форма | [CallReview L81](<../../src/app/[locale]/(agent)/agent/calls/CallReview.tsx#L81>) | `submit` | p029 |
| 8 | Форма | [CallReview L99](<../../src/app/[locale]/(agent)/agent/calls/CallReview.tsx#L99>) | `submit` | p029 |
| 9 | Форма | [CallReview L108](<../../src/app/[locale]/(agent)/agent/calls/CallReview.tsx#L108>) |  | p029 |
| 10 | Форма | [TranscriptBlock L50](<../../src/app/[locale]/(agent)/agent/calls/TranscriptBlock.tsx#L50>) | `transcribeAction` | p030, p031 |
| 11 | Форма | [TranscriptBlock L82](<../../src/app/[locale]/(agent)/agent/calls/TranscriptBlock.tsx#L82>) | `rateTranscriptAction` | p030, p031 |
| 12 | Форма | [CallsPage L84](<../../src/app/[locale]/(agent)/agent/calls/page.tsx#L84>) | `get` | p029 |
| 13 | Форма | [CandidateFilters L36](<../../src/app/[locale]/(agent)/agent/candidates/CandidateFilters.tsx#L36>) | `get` | p027 |
| 14 | Форма | [AgentCandidatePage L234](<../../src/app/[locale]/(agent)/agent/candidates/[id]/page.tsx#L234>) | `candidateToDraftAction` | p032 |
| 15 | Форма | [AvailabilityForm L34](<../../src/app/[locale]/(agent)/agent/chats/AvailabilityForm.tsx#L34>) | `setAvailabilityAction` | p028, p106 |
| 16 | Форма | [CareForm L30](<../../src/app/[locale]/(agent)/agent/client-care/CareForm.tsx#L30>) |  | p023, p022 |
| 17 | Форма | [CarePage L125](<../../src/app/[locale]/(agent)/agent/client-care/page.tsx#L125>) | `get` | p022 |
| 18 | Форма | [FeedForm L52](<../../src/app/[locale]/(agent)/agent/client-care/prevention/FeedForm.tsx#L52>) | `send` | p160 |
| 19 | Форма | [Trends L28](<../../src/app/[locale]/(agent)/agent/client-care/prevention/Trends.tsx#L28>) |  | p160 |
| 20 | Форма | [Prevention L83](<../../src/app/[locale]/(agent)/agent/client-care/prevention/page.tsx#L83>) | `saveRules` | p160 |
| 21 | Форма | [MonthImport L116](<../../src/app/[locale]/(agent)/agent/client-care/report/MonthImport.tsx#L116>) | `submit` | p162 |
| 22 | Форма | [ReportPage L127](<../../src/app/[locale]/(agent)/agent/client-care/report/page.tsx#L127>) |  | p162 |
| 23 | Форма | [CodeFilters L29](<../../src/app/[locale]/(agent)/agent/code-knowledge/CodeFilters.tsx#L29>) | `get` | p035 |
| 24 | Форма | [DirectorySearch L14](<../../src/app/[locale]/(agent)/agent/code-knowledge/DirectorySearch.tsx#L14>) | `get` | p038, p037 |
| 25 | Форма | [ApproveEntryForm L26](<../../src/app/[locale]/(agent)/agent/code-knowledge/[key]/EntryDraft.tsx#L26>) | `action` | p036 |
| 26 | Форма | [EntryEditForm L30](<../../src/app/[locale]/(agent)/agent/code-knowledge/[key]/EntryEditForm.tsx#L30>) | `action` | p036 |
| 27 | Форма | [CampaignBuilder L24](<../../src/app/[locale]/(agent)/agent/contacts/CampaignBuilder.tsx#L24>) |  | p163 |
| 28 | Форма | [button L79](<../../src/app/[locale]/(agent)/agent/contacts/CampaignDetail.tsx#L79>) |  | p163 |
| 29 | Форма | [ContactLab L39](<../../src/app/[locale]/(agent)/agent/contacts/ContactLab.tsx#L39>) |  | p163, p048, p047 |
| 30 | Форма | [ContactLab L63](<../../src/app/[locale]/(agent)/agent/contacts/ContactLab.tsx#L63>) |  | p163, p048, p047 |
| 31 | Форма | [ContactLab L72](<../../src/app/[locale]/(agent)/agent/contacts/ContactLab.tsx#L72>) |  | p163, p048, p047 |
| 32 | Форма | [ContactLab L96](<../../src/app/[locale]/(agent)/agent/contacts/ContactLab.tsx#L96>) |  | p163, p048, p047 |
| 33 | Форма | [ContactLab L115](<../../src/app/[locale]/(agent)/agent/contacts/ContactLab.tsx#L115>) |  | p163, p048, p047 |
| 34 | Форма | [Conversation L181](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L181>) |  | p030, p163, p048, p047, p106 |
| 35 | Форма | [Conversation L224](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L224>) |  | p030, p163, p048, p047, p106 |
| 36 | Форма | [Conversation L237](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L237>) |  | p030, p163, p048, p047, p106 |
| 37 | Форма | [Conversation L397](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L397>) |  | p030, p163, p048, p047, p106 |
| 38 | Форма | [Conversation L402](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L402>) |  | p030, p163, p048, p047, p106 |
| 39 | Форма | [Conversation L454](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L454>) |  | p030, p163, p048, p047, p106 |
| 40 | Форма | [Conversation L462](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L462>) |  | p030, p163, p048, p047, p106 |
| 41 | Форма | [Conversation L472](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L472>) |  | p030, p163, p048, p047, p106 |
| 42 | Форма | [ReportToolbar L72](<../../src/app/[locale]/(agent)/agent/contacts/ExportReport.tsx#L72>) | `id` | p163 |
| 43 | Форма | [Filters L49](<../../src/app/[locale]/(agent)/agent/contacts/Filters.tsx#L49>) |  | p163 |
| 44 | Форма | [Form L154](<../../src/app/[locale]/(agent)/agent/contacts/Form.tsx#L154>) |  | p030, p163, p048, p047, p106 |
| 45 | Форма | [ClientActions L26](<../../src/app/[locale]/(agent)/agent/contacts/History.tsx#L26>) |  | p163 |
| 46 | Форма | [Campaigns L74](<../../src/app/[locale]/(agent)/agent/contacts/Management.tsx#L74>) |  | p163 |
| 47 | Форма | [Campaigns L119](<../../src/app/[locale]/(agent)/agent/contacts/Management.tsx#L119>) |  | p163 |
| 48 | Форма | [Campaigns L122](<../../src/app/[locale]/(agent)/agent/contacts/Management.tsx#L122>) |  | p163 |
| 49 | Форма | [Quality L265](<../../src/app/[locale]/(agent)/agent/contacts/Quality.tsx#L265>) |  | p163 |
| 50 | Форма | [QualityDraft L68](<../../src/app/[locale]/(agent)/agent/contacts/QualityDraft.tsx#L68>) |  | p163 |
| 51 | Форма | [QualityQueue L48](<../../src/app/[locale]/(agent)/agent/contacts/QualityQueue.tsx#L48>) |  | p163 |
| 52 | Форма | [ScriptDirectory L60](<../../src/app/[locale]/(agent)/agent/contacts/ScriptDirectory.tsx#L60>) |  | p163 |
| 53 | Форма | [ScriptForm L78](<../../src/app/[locale]/(agent)/agent/contacts/ScriptEditor.tsx#L78>) |  | p163 |
| 54 | Форма | [CreateTask L35](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L35>) |  | p163 |
| 55 | Форма | [Tasks L111](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L111>) |  | p163 |
| 56 | Форма | [Tasks L128](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L128>) |  | p163 |
| 57 | Форма | [Tasks L142](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L142>) |  | p163 |
| 58 | Форма | [Tasks L218](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L218>) |  | p163 |
| 59 | Форма | [Tasks L224](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L224>) |  | p163 |
| 60 | Форма | [Tasks L231](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L231>) |  | p163 |
| 61 | Форма | [Tasks L236](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L236>) |  | p163 |
| 62 | Форма | [Tasks L240](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L240>) |  | p163 |
| 63 | Форма | [Tasks L251](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L251>) |  | p163 |
| 64 | Форма | [Tasks L257](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L257>) |  | p163 |
| 65 | Форма | [Tasks L266](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L266>) |  | p163 |
| 66 | Форма | [Tasks L280](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L280>) |  | p163 |
| 67 | Форма | [Tasks L290](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L290>) |  | p163 |
| 68 | Форма | [StatusEditor L23](<../../src/app/[locale]/(agent)/agent/dev-tasks/StatusEditor.tsx#L23>) | `devTaskListStatusAction` | p040, p041, p106 |
| 69 | Форма | [TaskFilters L31](<../../src/app/[locale]/(agent)/agent/dev-tasks/TaskFilters.tsx#L31>) | `get` | p040 |
| 70 | Форма | [TaskForm L15](<../../src/app/[locale]/(agent)/agent/dev-tasks/TaskForm.tsx#L15>) | `run` | p040 |
| 71 | Форма | [TaskPanel L143](<../../src/app/[locale]/(agent)/agent/dev-tasks/TaskPanel.tsx#L143>) | `get` | p040 |
| 72 | Форма | [DigestPage L114](<../../src/app/[locale]/(agent)/agent/digests/[id]/page.tsx#L114>) | `markReviewedAction` | p034 |
| 73 | Форма | [DigestsPage L52](<../../src/app/[locale]/(agent)/agent/digests/page.tsx#L52>) | `get` | p033 |
| 74 | Форма | [StaffComments L51](<../../src/app/[locale]/(agent)/agent/ideas/[number]/StaffComments.tsx#L51>) | `moderateCommentAction` | p010 |
| 75 | Форма | [StaffComments L85](<../../src/app/[locale]/(agent)/agent/ideas/[number]/StaffComments.tsx#L85>) | `staffReplyAction` | p010 |
| 76 | Форма | [AgentIdeaPage L140](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx#L140>) | `publishIdeaAction` | p010 |
| 77 | Форма | [AgentIdeaPage L267](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx#L267>) | `reviewTranslationAction` | p010 |
| 78 | Форма | [AgentIdeaPage L325](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx#L325>) | `editIdeaAction` | p010 |
| 79 | Форма | [AgentIdeaPage L445](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx#L445>) | `sendIdeaToDevelopmentAction` | p010 |
| 80 | Форма | [AgentIdeaPage L470](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx#L470>) | `releaseIdeaAction` | p010 |
| 81 | Форма | [DecisionForm L73](<../../src/app/[locale]/(agent)/agent/ideas/cycles/DecisionForm.tsx#L73>) | `action` | p011 |
| 82 | Форма | [AgentIdeasPage L98](<../../src/app/[locale]/(agent)/agent/ideas/page.tsx#L98>) | `get` | p009 |
| 83 | Форма | [KbFilters L68](<../../src/app/[locale]/(agent)/agent/kb/KbFilters.tsx#L68>) | `get` | p089 |
| 84 | Форма | [BulkBar L91](<../../src/app/[locale]/(agent)/agent/kb/_flow/BulkBar.tsx#L91>) | `formAction` | p089 |
| 85 | Форма | [FlowBar L51](<../../src/app/[locale]/(agent)/agent/kb/_flow/FlowBar.tsx#L51>) | `submitForReviewAction` | p098, p083 |
| 86 | Форма | [FlowBar L86](<../../src/app/[locale]/(agent)/agent/kb/_flow/FlowBar.tsx#L86>) | `publishApprovedAction` | p098, p083 |
| 87 | Форма | [FlowBar L108](<../../src/app/[locale]/(agent)/agent/kb/_flow/FlowBar.tsx#L108>) | `cancelScheduleAction` | p098, p083 |
| 88 | Форма | [FlowBar L118](<../../src/app/[locale]/(agent)/agent/kb/_flow/FlowBar.tsx#L118>) | `withdrawApprovalAction` | p098, p083 |
| 89 | Форма | [InlineForm L45](<../../src/app/[locale]/(agent)/agent/kb/_flow/InlineForm.tsx#L45>) | `action` | p098, p083 |
| 90 | Форма | [KeptForm L24](<../../src/app/[locale]/(agent)/agent/kb/_flow/KeptForm.tsx#L24>) | `run` | p097, p101, p180, p087, p177 |
| 91 | Форма | [RejectForm L12](<../../src/app/[locale]/(agent)/agent/kb/_flow/RejectForm.tsx#L12>) | `rejectVersionAction` | p098, p083 |
| 92 | Форма | [KbAttentionPage L72](<../../src/app/[locale]/(agent)/agent/kb/attention/page.tsx#L72>) | `get` | p103 |
| 93 | Форма | [BlockReviewPanel L88](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/BlockReviewPanel.tsx#L88>) | `decideBlockReviewAction` | p092 |
| 94 | Форма | [BlockReviewPanel L116](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/BlockReviewPanel.tsx#L116>) | `decideBlockReviewAction` | p092 |
| 95 | Форма | [BlockReviewPanel L131](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/BlockReviewPanel.tsx#L131>) | `requestBlockReviewAction` | p092 |
| 96 | Форма | [KbBlockPage L137](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/page.tsx#L137>) | `saveBlockMetaAction` | p092 |
| 97 | Форма | [KbBlockPage L209](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/page.tsx#L209>) | `publishBlockAction` | p092 |
| 98 | Форма | [KbBlockPage L246](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/page.tsx#L246>) | `archiveBlockAction` | p092 |
| 99 | Форма | [KbBlocksPage L124](<../../src/app/[locale]/(agent)/agent/kb/blocks/page.tsx#L124>) | `createBlockAction` | p091 |
| 100 | Форма | [KbCommentsPage L91](<../../src/app/[locale]/(agent)/agent/kb/comments/page.tsx#L91>) | `publishCommentAction` | p097 |
| 101 | Форма | [KbGapsPage L81](<../../src/app/[locale]/(agent)/agent/kb/gaps/page.tsx#L81>) | `get` | p099 |
| 102 | Форма | [KbGapsPage L190](<../../src/app/[locale]/(agent)/agent/kb/gaps/page.tsx#L190>) | `draftFromGapAction` | p099 |
| 103 | Форма | [KbGapsPage L197](<../../src/app/[locale]/(agent)/agent/kb/gaps/page.tsx#L197>) | `setGapStatusAction` | p099 |
| 104 | Форма | [KbGapsPage L205](<../../src/app/[locale]/(agent)/agent/kb/gaps/page.tsx#L205>) | `setGapStatusAction` | p099 |
| 105 | Форма | [KbGlossaryPage L104](<../../src/app/[locale]/(agent)/agent/kb/glossary/page.tsx#L104>) |  | p101 |
| 106 | Форма | [KbGlossaryPage L182](<../../src/app/[locale]/(agent)/agent/kb/glossary/page.tsx#L182>) | `deleteGlossaryAction` | p101 |
| 107 | Форма | [ImportForm L34](<../../src/app/[locale]/(agent)/agent/kb/imports/ImportForm.tsx#L34>) |  | p104 |
| 108 | Форма | [KbImportsPage L81](<../../src/app/[locale]/(agent)/agent/kb/imports/page.tsx#L81>) |  | p104 |
| 109 | Форма | [KbImportsPage L87](<../../src/app/[locale]/(agent)/agent/kb/imports/page.tsx#L87>) | `get` | p104 |
| 110 | Форма | [KbLinksPage L55](<../../src/app/[locale]/(agent)/agent/kb/links/page.tsx#L55>) | `get` | p102 |
| 111 | Форма | [MediaMetaForm L31](<../../src/app/[locale]/(agent)/agent/kb/media/MediaMetaForm.tsx#L31>) | `saveMediaMetaAction` | p093 |
| 112 | Форма | [MediaMetaForm L55](<../../src/app/[locale]/(agent)/agent/kb/media/MediaMetaForm.tsx#L55>) | `deleteMediaAction` | p093 |
| 113 | Форма | [MediaUpload L43](<../../src/app/[locale]/(agent)/agent/kb/media/MediaUpload.tsx#L43>) | `submit` | p093 |
| 114 | Форма | [KbMediaPage L73](<../../src/app/[locale]/(agent)/agent/kb/media/page.tsx#L73>) | `get` | p093 |
| 115 | Форма | [NewArticleForm L99](<../../src/app/[locale]/(agent)/agent/kb/new/NewArticleForm.tsx#L99>) | `createKbArticleAction` | p090 |
| 116 | Форма | [ImportDrop L56](<../../src/app/[locale]/(agent)/agent/kb/read/_view/ImportDrop.tsx#L56>) |  | p170, p171, p169, p175, p174, p172, p173 |
| 117 | Форма | [KbReadPage L78](<../../src/app/[locale]/(agent)/agent/kb/read/_view/KbReadPage.tsx#L78>) |  | p170, p171, p169, p175, p174, p172, p173 |
| 118 | Форма | [NewArticle L10](<../../src/app/[locale]/(agent)/agent/kb/read/_view/NewArticle.tsx#L10>) | `quickArticleAction` | p171, p172 |
| 119 | Форма | [KbRedirectsPage L88](<../../src/app/[locale]/(agent)/agent/kb/redirects/page.tsx#L88>) | `deleteRedirectAction` | p180 |
| 120 | Форма | [KbReportPage L192](<../../src/app/[locale]/(agent)/agent/kb/report/page.tsx#L192>) | `get` | p176 |
| 121 | Форма | [CommentThread L78](<../../src/app/[locale]/(agent)/agent/kb/review/[number]/CommentThread.tsx#L78>) | `resolveCommentAction` | p098, p083 |
| 122 | Форма | [KbReviewPage L100](<../../src/app/[locale]/(agent)/agent/kb/review/[number]/page.tsx#L100>) | `closeFollowUpAction` | p098 |
| 123 | Форма | [KbReviewPage L118](<../../src/app/[locale]/(agent)/agent/kb/review/[number]/page.tsx#L118>) | `decideReviewAction` | p098 |
| 124 | Форма | [DomainForm L64](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/DomainForm.tsx#L64>) | `checkDomainAction` | p087 |
| 125 | Форма | [DomainForm L68](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/DomainForm.tsx#L68>) | `saveDomainAction` | p087 |
| 126 | Форма | [DomainForm L75](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/DomainForm.tsx#L75>) | `saveDomainAction` | p087 |
| 127 | Форма | [HelpSiteForm L56](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/HelpSiteForm.tsx#L56>) | `saveHelpSiteAction` | p087 |
| 128 | Форма | [LevelsTable L78](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/LevelsTable.tsx#L78>) | `setRoleLevelAction` | p087 |
| 129 | Форма | [LevelsTable L112](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/LevelsTable.tsx#L112>) | `setMemberLevelAction` | p087 |
| 130 | Форма | [LevelsTable L132](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/LevelsTable.tsx#L132>) | `setMemberLevelAction` | p087 |
| 131 | Форма | [PolicyForm L58](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/PolicyForm.tsx#L58>) | `savePolicyAction` | p087 |
| 132 | Форма | [SectionEditPanel L117](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/SectionEditPanel.tsx#L117>) | `moveSectionAction` | p087 |
| 133 | Форма | [SectionEditPanel L135](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/SectionEditPanel.tsx#L135>) | `moveSectionAction` | p087 |
| 134 | Форма | [renderLevel L84](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/SectionsTree.tsx#L84>) | `moveSectionAction` | p087 |
| 135 | Форма | [renderLevel L91](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/SectionsTree.tsx#L91>) | `moveSectionAction` | p087 |
| 136 | Форма | [renderLevel L98](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/SectionsTree.tsx#L98>) | `deleteSectionAction` | p087 |
| 137 | Форма | [UploadForm L12](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/api/UploadForm.tsx#L12>) |  | p178 |
| 138 | Форма | [KbApiDocsPage L134](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/api/page.tsx#L134>) | `decideApiAction` | p178 |
| 139 | Форма | [KbApiDocsPage L153](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/api/page.tsx#L153>) | `submitApiAction` | p178 |
| 140 | Форма | [KbApiDocsPage L165](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/api/page.tsx#L165>) | `publishApiAction` | p178 |
| 141 | Форма | [KbApiDocsPage L200](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/api/page.tsx#L200>) | `releaseApiAction` | p178 |
| 142 | Форма | [KbSpacePage L113](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/page.tsx#L113>) | `saveSpaceAction` | p087 |
| 143 | Форма | [KbSpacePage L192](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/page.tsx#L192>) | `setSpaceArchivedAction` | p087 |
| 144 | Форма | [KbSectionOrderPage L105](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/sections/[number]/page.tsx#L105>) | `moveArticleAction` | p088 |
| 145 | Форма | [KbSectionOrderPage L112](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/sections/[number]/page.tsx#L112>) | `moveArticleAction` | p088 |
| 146 | Форма | [KbSectionOrderPage L120](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/sections/[number]/page.tsx#L120>) | `moveArticleAction` | p088 |
| 147 | Форма | [KbTagsPage L75](<../../src/app/[locale]/(agent)/agent/kb/tags/page.tsx#L75>) | `saveTagAction` | p179 |
| 148 | Форма | [KbTagsPage L80](<../../src/app/[locale]/(agent)/agent/kb/tags/page.tsx#L80>) | `deleteTagAction` | p179 |
| 149 | Форма | [KbTagsPage L95](<../../src/app/[locale]/(agent)/agent/kb/tags/page.tsx#L95>) | `saveTagAction` | p179 |
| 150 | Форма | [TaskFilters L33](<../../src/app/[locale]/(agent)/agent/kb/tasks/TaskFilters.tsx#L33>) | `get` | p096 |
| 151 | Форма | [taskLine L117](<../../src/app/[locale]/(agent)/agent/kb/tasks/page.tsx#L117>) | `confirmVerifiedAction` | p096 |
| 152 | Форма | [KbTemplatePage L126](<../../src/app/[locale]/(agent)/agent/kb/templates/[id]/page.tsx#L126>) | `deleteTemplateAction` | p095 |
| 153 | Форма | [KbTemplatesPage L116](<../../src/app/[locale]/(agent)/agent/kb/templates/page.tsx#L116>) | `createTemplateAction` | p094 |
| 154 | Форма | [KbTranslationsPage L78](<../../src/app/[locale]/(agent)/agent/kb/translations/page.tsx#L78>) | `get` | p100 |
| 155 | Форма | [ReportBody L121](<../../src/app/[locale]/(agent)/agent/metrics/_view/ContentReport.tsx#L121>) | `get` | p164, p165, p166 |
| 156 | Форма | [KnowledgeDashboard L98](<../../src/app/[locale]/(agent)/agent/metrics/_view/KnowledgeDashboard.tsx#L98>) | `get` | p025 |
| 157 | Форма | [controls L144](<../../src/app/[locale]/(agent)/agent/metrics/_view/MetricsShell.tsx#L144>) | `get` | p018, p164, p017, p024, p165, p025, p014, p019, p012, p013, p020, p021, p166, p015, p016 |
| 158 | Форма | [PeriodForm L6](<../../src/app/[locale]/(agent)/agent/metrics/_view/PeriodForm.tsx#L6>) |  | p018, p164, p017, p024, p165, p025, p014, p019, p012, p013, p020, p021, p166, p015, p016 |
| 159 | Форма | [PublishedExamples L22](<../../src/app/[locale]/(agent)/agent/metrics/_view/PublishedExamples.tsx#L22>) | `action` | p164, p165, p166 |
| 160 | Форма | [ReviewForm L12](<../../src/app/[locale]/(agent)/agent/metrics/_view/ReviewForm.tsx#L12>) | `action` | p164, p165, p012, p166, p105 |
| 161 | Форма | [TezDashboard L94](<../../src/app/[locale]/(agent)/agent/metrics/_view/TezDashboard.tsx#L94>) | `get` | p018 |
| 162 | Форма | [VersionPicker L22](<../../src/app/[locale]/(agent)/agent/metrics/_view/VersionPicker.tsx#L22>) | `get` | p164, p165, p166, p105 |
| 163 | Форма | [ClientsContent L121](<../../src/app/[locale]/(agent)/agent/metrics/clients/page.tsx#L121>) | `saveCompetitorWordsAction` | p024 |
| 164 | Форма | [LinesContent L386](<../../src/app/[locale]/(agent)/agent/metrics/lines/page.tsx#L386>) | `saveCsatReviewAction` | p014 |
| 165 | Форма | [NpsContent L66](<../../src/app/[locale]/(agent)/agent/metrics/nps/page.tsx#L66>) | `saveNpsSurveyAction` | p019 |
| 166 | Форма | [NpsContent L191](<../../src/app/[locale]/(agent)/agent/metrics/nps/page.tsx#L191>) | `saveNpsReviewAction` | p019 |
| 167 | Форма | [PilotMetricsPage L68](<../../src/app/[locale]/(agent)/agent/metrics/pilot/page.tsx#L68>) | `get` | p013 |
| 168 | Форма | [QaReviewPage L71](<../../src/app/[locale]/(agent)/agent/metrics/quality/review/page.tsx#L71>) | `saveQaReviewAction` | p021 |
| 169 | Форма | [OrgFilters L37](<../../src/app/[locale]/(agent)/agent/organizations/OrgFilters.tsx#L37>) | `get` | p046 |
| 170 | Форма | [EmailDomains L29](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/EmailDomains.tsx#L29>) | `removeDomainAction` | p047 |
| 171 | Форма | [EmailDomains L49](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/EmailDomains.tsx#L49>) | `addDomainAction` | p047 |
| 172 | Форма | [OrgBilling L90](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgBilling.tsx#L90>) | `refreshBillingAction` | p047 |
| 173 | Форма | [OrgBilling L95](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgBilling.tsx#L95>) | `unlinkBillingAction` | p047 |
| 174 | Форма | [OrgBilling L120](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgBilling.tsx#L120>) | `get` | p047 |
| 175 | Форма | [OrgBilling L148](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgBilling.tsx#L148>) | `linkBillingAction` | p047 |
| 176 | Форма | [Timeline L59](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgChannels.tsx#L59>) |  | p048, p047 |
| 177 | Форма | [Timeline L153](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgChannels.tsx#L153>) | `confirmCallPersonAction` | p048, p047 |
| 178 | Форма | [OrgPeople L76](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx#L76>) | `inviteStaffAction` | p047 |
| 179 | Форма | [OrgPeople L99](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx#L99>) | `get` | p047 |
| 180 | Форма | [OrgPeople L151](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx#L151>) | `setMemberPhoneAction` | p047 |
| 181 | Форма | [OrgPeople L207](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx#L207>) | `setMemberStateStaffAction` | p047 |
| 182 | Форма | [OrgPeople L289](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx#L289>) | `revokeStaffAction` | p047 |
| 183 | Форма | [OrgSettings L63](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSettings.tsx#L63>) | `updateOrgSettingsAction` | p047 |
| 184 | Форма | [OrgSettings L87](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSettings.tsx#L87>) | `setOrgAiAction` | p047 |
| 185 | Форма | [OrgSettings L98](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSettings.tsx#L98>) | `setOrgAiAction` | p047 |
| 186 | Форма | [OrgSettings L128](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSettings.tsx#L128>) | `setOrgChatAction` | p047 |
| 187 | Форма | [OrgSettings L147](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSettings.tsx#L147>) | `setOrgSurveyAction` | p047 |
| 188 | Форма | [OrgSettings L170](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSettings.tsx#L170>) | `setPilotAction` | p047 |
| 189 | Форма | [OrgSettings L189](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSettings.tsx#L189>) | `setContractEndAction` | p047 |
| 190 | Форма | [OrgSmartup L225](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSettings.tsx#L225>) | `setOrgSmartupAction` | p047 |
| 191 | Форма | [PlaybooksPage L112](<../../src/app/[locale]/(agent)/agent/playbooks/page.tsx#L112>) | `bindRegulationAction` | p049 |
| 192 | Форма | [KeptForm L38](<../../src/app/[locale]/(agent)/agent/problems/KeptForm.tsx#L38>) | `run` | p026, p042, p041, p039 |
| 193 | Форма | [ProblemFilters L35](<../../src/app/[locale]/(agent)/agent/problems/ProblemFilters.tsx#L35>) | `get` | p039 |
| 194 | Форма | [SpikesBlock L41](<../../src/app/[locale]/(agent)/agent/problems/SpikesBlock.tsx#L41>) | `createFromSpikeAction` | p039 |
| 195 | Форма | [AgentDraftBlock L77](<../../src/app/[locale]/(agent)/agent/problems/[number]/AgentDraftBlock.tsx#L77>) | `acceptDraftAction` | p041 |
| 196 | Форма | [AgentDraftBlock L81](<../../src/app/[locale]/(agent)/agent/problems/[number]/AgentDraftBlock.tsx#L81>) | `rejectDraftAction` | p041 |
| 197 | Форма | [AgentDraftBlock L94](<../../src/app/[locale]/(agent)/agent/problems/[number]/AgentDraftBlock.tsx#L94>) | `linkProposedAction` | p041 |
| 198 | Форма | [rows L65](<../../src/app/[locale]/(agent)/agent/problems/[number]/TicketDesk.tsx#L65>) | `setTicketLinkAction` | p041 |
| 199 | Форма | [TicketDesk L85](<../../src/app/[locale]/(agent)/agent/problems/[number]/TicketDesk.tsx#L85>) | `get` | p041 |
| 200 | Форма | [headerActions L119](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx#L119>) | `problemStatusAction` | p041 |
| 201 | Форма | [headerActions L134](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx#L134>) | `problemShownAction` | p041 |
| 202 | Форма | [signaturesCard L206](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx#L206>) | `addSignatureAction` | p041 |
| 203 | Форма | [AgentProblemPage L418](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx#L418>) | `requestTranslationAction` | p041 |
| 204 | Форма | [BulkBar L113](<../../src/app/[locale]/(agent)/agent/queues/BulkBar.tsx#L113>) | `action` | p050 |
| 205 | Форма | [QueueNav L107](<../../src/app/[locale]/(agent)/agent/queues/QueueNav.tsx#L107>) | `renameFilterAction` | p050 |
| 206 | Форма | [toolbar L193](<../../src/app/[locale]/(agent)/agent/queues/page.tsx#L193>) | `get` | p050 |
| 207 | Форма | [QueuesPage L392](<../../src/app/[locale]/(agent)/agent/queues/page.tsx#L392>) | `saveQueueViewAction` | p050 |
| 208 | Форма | [QueuesPage L425](<../../src/app/[locale]/(agent)/agent/queues/page.tsx#L425>) | `saveFilterAction` | p050 |
| 209 | Форма | [Shift L41](<../../src/app/[locale]/(agent)/agent/queues/shift/page.tsx#L41>) | `shiftAction` | p167 |
| 210 | Форма | [Shift L52](<../../src/app/[locale]/(agent)/agent/queues/shift/page.tsx#L52>) | `shiftAction` | p167 |
| 211 | Форма | [Shift L76](<../../src/app/[locale]/(agent)/agent/queues/shift/page.tsx#L76>) | `shiftAction` | p167 |
| 212 | Форма | [Shift L88](<../../src/app/[locale]/(agent)/agent/queues/shift/page.tsx#L88>) | `shiftAction` | p167 |
| 213 | Форма | [BindButton L28](<../../src/app/[locale]/(agent)/agent/queues/unidentified/BindPanel.tsx#L28>) | `bindAction` | p052 |
| 214 | Форма | [BindPanel L74](<../../src/app/[locale]/(agent)/agent/queues/unidentified/BindPanel.tsx#L74>) | `get` | p052 |
| 215 | Форма | [BindPanel L102](<../../src/app/[locale]/(agent)/agent/queues/unidentified/BindPanel.tsx#L102>) | `notClientAction` | p052 |
| 216 | Форма | [BindPanel L107](<../../src/app/[locale]/(agent)/agent/queues/unidentified/BindPanel.tsx#L107>) | `spamAction` | p052 |
| 217 | Форма | [PublishButton L14](<../../src/app/[locale]/(agent)/agent/releases/PublishButton.tsx#L14>) | `submit` | p105 |
| 218 | Форма | [ReleaseForm L112](<../../src/app/[locale]/(agent)/agent/releases/ReleaseForm.tsx#L112>) | `save` | p105 |
| 219 | Форма | [ReleaseTable L41](<../../src/app/[locale]/(agent)/agent/releases/ReleaseTable.tsx#L41>) | `get` | p105 |
| 220 | Форма | [ReleaseTextFix L77](<../../src/app/[locale]/(agent)/agent/releases/ReleaseTextFix.tsx#L77>) | `save` | p105 |
| 221 | Форма | [Editor L70](<../../src/app/[locale]/(agent)/agent/settings/agents/TokenForm.tsx#L70>) | `action` | p060, p059 |
| 222 | Форма | [AgentsSettingsPage L77](<../../src/app/[locale]/(agent)/agent/settings/agents/page.tsx#L77>) |  | p059 |
| 223 | Форма | [AgentsSettingsPage L118](<../../src/app/[locale]/(agent)/agent/settings/agents/page.tsx#L118>) | `saveTeamChatAction` | p059 |
| 224 | Форма | [AiTabForm L132](<../../src/app/[locale]/(agent)/agent/settings/ai/AiTabForm.tsx#L132>) | `run` | p058 |
| 225 | Форма | [AuditToolbar L48](<../../src/app/[locale]/(agent)/agent/settings/audit/AuditToolbar.tsx#L48>) | `get` | p054 |
| 226 | Форма | [ChannelDirectory L67](<../../src/app/[locale]/(agent)/agent/settings/channels/ChannelDirectory.tsx#L67>) | `get` | p065 |
| 227 | Форма | [ChannelDirectory L149](<../../src/app/[locale]/(agent)/agent/settings/channels/ChannelDirectory.tsx#L149>) | `get` | p065 |
| 228 | Форма | [ChannelDirectory L155](<../../src/app/[locale]/(agent)/agent/settings/channels/ChannelDirectory.tsx#L155>) | `get` | p065 |
| 229 | Форма | [ChannelDirectory L163](<../../src/app/[locale]/(agent)/agent/settings/channels/ChannelDirectory.tsx#L163>) | `get` | p065 |
| 230 | Форма | [ChannelDirectory L172](<../../src/app/[locale]/(agent)/agent/settings/channels/ChannelDirectory.tsx#L172>) | `get` | p065 |
| 231 | Форма | [ChannelDirectory L178](<../../src/app/[locale]/(agent)/agent/settings/channels/ChannelDirectory.tsx#L178>) | `setChannelStatusAction` | p065 |
| 232 | Форма | [ChannelDirectory L186](<../../src/app/[locale]/(agent)/agent/settings/channels/ChannelDirectory.tsx#L186>) | `setPrimaryChannelAction` | p065 |
| 233 | Форма | [ConnectPbx L42](<../../src/app/[locale]/(agent)/agent/settings/channels/ConnectPbx.tsx#L42>) | `action` | p065 |
| 234 | Форма | [ConnectWhatsApp L45](<../../src/app/[locale]/(agent)/agent/settings/channels/ConnectWhatsApp.tsx#L45>) | `action` | p065 |
| 235 | Форма | [CreateTestChannel L20](<../../src/app/[locale]/(agent)/agent/settings/channels/CreateTestChannel.tsx#L20>) | `action` | p065 |
| 236 | Форма | [ExtensionDirectory L32](<../../src/app/[locale]/(agent)/agent/settings/channels/ExtensionDirectory.tsx#L32>) | `setExtensionAction` | p065 |
| 237 | Форма | [GroupsSection L71](<../../src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx#L71>) | `get` | p065 |
| 238 | Форма | [GroupsSection L116](<../../src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx#L116>) | `setGroupLangAction` | p065 |
| 239 | Форма | [GroupsSection L135](<../../src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx#L135>) | `unbindGroupAction` | p065 |
| 240 | Форма | [GroupsSection L155](<../../src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx#L155>) | `get` | p065 |
| 241 | Форма | [GroupsSection L172](<../../src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx#L172>) | `bindGroupAction` | p065 |
| 242 | Форма | [ProfileForm L25](<../../src/app/[locale]/(agent)/agent/settings/channels/ProfileForm.tsx#L25>) | `saveChannelProfileAction` | p065 |
| 243 | Форма | [RecordingForm L66](<../../src/app/[locale]/(agent)/agent/settings/channels/RecordingForm.tsx#L66>) | `action` | p065 |
| 244 | Форма | [SiteWidgetsSection L44](<../../src/app/[locale]/(agent)/agent/settings/channels/SiteWidgetsSection.tsx#L44>) | `saveWidgetOriginsAction` | p065 |
| 245 | Форма | [TelephonySection L91](<../../src/app/[locale]/(agent)/agent/settings/channels/TelephonySection.tsx#L91>) | `savePbxSettingsAction` | p065 |
| 246 | Форма | [WhatsAppSection L77](<../../src/app/[locale]/(agent)/agent/settings/channels/WhatsAppSection.tsx#L77>) | `syncWhatsAppTemplatesAction` | p065 |
| 247 | Форма | [WhatsAppSection L136](<../../src/app/[locale]/(agent)/agent/settings/channels/WhatsAppSection.tsx#L136>) | `saveWhatsAppBillingAction` | p065 |
| 248 | Форма | [ChannelsSettingsPage L131](<../../src/app/[locale]/(agent)/agent/settings/channels/page.tsx#L131>) | `setChannelStatusAction` | p065 |
| 249 | Форма | [ChannelsSettingsPage L149](<../../src/app/[locale]/(agent)/agent/settings/channels/page.tsx#L149>) | `renameChannelAction` | p065 |
| 250 | Форма | [ChannelsSettingsPage L176](<../../src/app/[locale]/(agent)/agent/settings/channels/page.tsx#L176>) | `deleteChannelAction` | p065 |
| 251 | Форма | [ChannelsSettingsPage L215](<../../src/app/[locale]/(agent)/agent/settings/channels/page.tsx#L215>) | `connectTelegramAction` | p065 |
| 252 | Форма | [ChannelsSettingsPage L226](<../../src/app/[locale]/(agent)/agent/settings/channels/page.tsx#L226>) | `get` | p065 |
| 253 | Форма | [ChannelsSettingsPage L237](<../../src/app/[locale]/(agent)/agent/settings/channels/page.tsx#L237>) | `connectTelegramTokenAction` | p065 |
| 254 | Форма | [ChannelsSettingsPage L263](<../../src/app/[locale]/(agent)/agent/settings/channels/page.tsx#L263>) | `connectSiteChatAction` | p065 |
| 255 | Форма | [FunctionCard L55](<../../src/app/[locale]/(agent)/agent/settings/functions/FunctionCard.tsx#L55>) | `setFunctionAction` | p181 |
| 256 | Форма | [FunctionCard L62](<../../src/app/[locale]/(agent)/agent/settings/functions/FunctionCard.tsx#L62>) | `setFunctionAction` | p181 |
| 257 | Форма | [ConnectionCheck L14](<../../src/app/[locale]/(agent)/agent/settings/hrm/ConnectionCheck.tsx#L14>) | `action` | p057 |
| 258 | Форма | [People L55](<../../src/app/[locale]/(agent)/agent/settings/hrm/People.tsx#L55>) |  | p057 |
| 259 | Форма | [HrmSettingsPage L103](<../../src/app/[locale]/(agent)/agent/settings/hrm/page.tsx#L103>) | `setHrmKpiExportAction` | p057 |
| 260 | Форма | [HrmSettingsPage L119](<../../src/app/[locale]/(agent)/agent/settings/hrm/page.tsx#L119>) |  | p057 |
| 261 | Форма | [Preference L86](<../../src/app/[locale]/(agent)/agent/settings/knowledge/Preference.tsx#L86>) | `submit` | p055 |
| 262 | Форма | [KnowledgeSettingsPage L86](<../../src/app/[locale]/(agent)/agent/settings/knowledge/page.tsx#L86>) |  | p055 |
| 263 | Форма | [MacroEditor L76](<../../src/app/[locale]/(agent)/agent/settings/macros/MacroEditor.tsx#L76>) |  | p062, p063 |
| 264 | Форма | [MacrosSettingsPage L89](<../../src/app/[locale]/(agent)/agent/settings/macros/page.tsx#L89>) | `get` | p061 |
| 265 | Форма | [MacrosSettingsPage L155](<../../src/app/[locale]/(agent)/agent/settings/macros/page.tsx#L155>) | `moveMacroAction` | p061 |
| 266 | Форма | [AddressLimits L46](<../../src/app/[locale]/(agent)/agent/settings/mail/AddressLimits.tsx#L46>) |  | p064 |
| 267 | Форма | [OncallForm L37](<../../src/app/[locale]/(agent)/agent/settings/mail/OncallForm.tsx#L37>) | `save` | p064 |
| 268 | Форма | [OncallForm L95](<../../src/app/[locale]/(agent)/agent/settings/mail/OncallForm.tsx#L95>) | `oncallTestAction` | p064 |
| 269 | Форма | [SupportAddresses L70](<../../src/app/[locale]/(agent)/agent/settings/mail/SupportAddresses.tsx#L70>) | `inboundTestAction` | p064 |
| 270 | Форма | [SupportAddresses L94](<../../src/app/[locale]/(agent)/agent/settings/mail/SupportAddresses.tsx#L94>) | `save` | p064 |
| 271 | Форма | [MailQueuePage L162](<../../src/app/[locale]/(agent)/agent/settings/mail/queue/page.tsx#L162>) | `get` | p066 |
| 272 | Форма | [ModuleFields L37](<../../src/app/[locale]/(agent)/agent/settings/modules/ModuleFields.tsx#L37>) | `action` | p186, p184 |
| 273 | Форма | [ImportForm L49](<../../src/app/[locale]/(agent)/agent/settings/modules/import/ImportForm.tsx#L49>) |  | p185 |
| 274 | Форма | [ModulesSettingsPage L173](<../../src/app/[locale]/(agent)/agent/settings/modules/page.tsx#L173>) | `moveModuleAction` | p183 |
| 275 | Форма | [SettingsPage L79](<../../src/app/[locale]/(agent)/agent/settings/page.tsx#L79>) |  | p053 |
| 276 | Форма | [RuleEditor L321](<../../src/app/[locale]/(agent)/agent/settings/rules/RuleEditor.tsx#L321>) |  | p068, p069 |
| 277 | Форма | [RulePage L106](<../../src/app/[locale]/(agent)/agent/settings/rules/[ruleId]/page.tsx#L106>) | `setRuleEnabledAction` | p068 |
| 278 | Форма | [RulesSettingsPage L173](<../../src/app/[locale]/(agent)/agent/settings/rules/page.tsx#L173>) | `get` | p067 |
| 279 | Форма | [RulesSettingsPage L235](<../../src/app/[locale]/(agent)/agent/settings/rules/page.tsx#L235>) | `setRuleEnabledAction` | p067 |
| 280 | Форма | [RulesSettingsPage L250](<../../src/app/[locale]/(agent)/agent/settings/rules/page.tsx#L250>) | `moveRuleAction` | p067 |
| 281 | Форма | [RuleEditor L81](<../../src/app/[locale]/(agent)/agent/settings/search/RuleEditor.tsx#L81>) | `submit` | p056 |
| 282 | Форма | [SearchSettings L122](<../../src/app/[locale]/(agent)/agent/settings/search/SearchSettings.tsx#L122>) | `submit` | p056 |
| 283 | Форма | [PushForm L95](<../../src/app/[locale]/(agent)/agent/settings/servers/PushForm.tsx#L95>) | `action` | p071 |
| 284 | Форма | [PushForm L117](<../../src/app/[locale]/(agent)/agent/settings/servers/PushForm.tsx#L117>) |  | p071 |
| 285 | Форма | [PushForm L137](<../../src/app/[locale]/(agent)/agent/settings/servers/PushForm.tsx#L137>) | `action` | p071 |
| 286 | Форма | [ServerForm L63](<../../src/app/[locale]/(agent)/agent/settings/servers/ServerForm.tsx#L63>) | `action` | p071, p072 |
| 287 | Форма | [WidgetForm L112](<../../src/app/[locale]/(agent)/agent/settings/servers/WidgetForm.tsx#L112>) | `action` | p071 |
| 288 | Форма | [WidgetForm L175](<../../src/app/[locale]/(agent)/agent/settings/servers/WidgetForm.tsx#L175>) |  | p071 |
| 289 | Форма | [ServerPage L111](<../../src/app/[locale]/(agent)/agent/settings/servers/[code]/page.tsx#L111>) | `checkServerAction` | p071 |
| 290 | Форма | [ServerPage L199](<../../src/app/[locale]/(agent)/agent/settings/servers/[code]/page.tsx#L199>) | `enableServerAction` | p071 |
| 291 | Форма | [ServersPage L45](<../../src/app/[locale]/(agent)/agent/settings/servers/page.tsx#L45>) |  | p070 |
| 292 | Форма | [ServersPage L98](<../../src/app/[locale]/(agent)/agent/settings/servers/page.tsx#L98>) | `checkServerAction` | p070 |
| 293 | Форма | [CategoryForm L45](<../../src/app/[locale]/(agent)/agent/settings/sla/CategoryForm.tsx#L45>) | `action` | p073 |
| 294 | Форма | [HolidaysForm L109](<../../src/app/[locale]/(agent)/agent/settings/sla/HolidaysForm.tsx#L109>) | `action` | p073 |
| 295 | Форма | [NumbersForm L29](<../../src/app/[locale]/(agent)/agent/settings/sla/NumbersForm.tsx#L29>) | `submit` | p073 |
| 296 | Форма | [SlaPoliciesForm L164](<../../src/app/[locale]/(agent)/agent/settings/sla/SlaPoliciesForm.tsx#L164>) |  | p073 |
| 297 | Форма | [WeekEditor L36](<../../src/app/[locale]/(agent)/agent/settings/sla/WeekEditor.tsx#L36>) | `action` | p073 |
| 298 | Форма | [DirectoryToolbar L52](<../../src/app/[locale]/(agent)/agent/settings/staff/DirectoryToolbar.tsx#L52>) | `action` | p074 |
| 299 | Форма | [InviteStaffForm L15](<../../src/app/[locale]/(agent)/agent/settings/staff/InviteStaffForm.tsx#L15>) | `inviteStaffAction` | p074 |
| 300 | Форма | [StaffRecords L129](<../../src/app/[locale]/(agent)/agent/settings/staff/StaffRecords.tsx#L129>) | `get` | p074 |
| 301 | Форма | [StaffRecords L172](<../../src/app/[locale]/(agent)/agent/settings/staff/StaffRecords.tsx#L172>) |  | p074 |
| 302 | Форма | [StaffRecords L176](<../../src/app/[locale]/(agent)/agent/settings/staff/StaffRecords.tsx#L176>) | `get` | p074 |
| 303 | Форма | [openWith L114](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L114>) | `get` | p074 |
| 304 | Форма | [policy L145](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L145>) |  | p074 |
| 305 | Форма | [policy L155](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L155>) | `get` | p074 |
| 306 | Форма | [StaffSettingsPage L238](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L238>) |  | p074 |
| 307 | Форма | [StaffSettingsPage L259](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L259>) |  | p074 |
| 308 | Форма | [StaffSettingsPage L297](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L297>) |  | p074 |
| 309 | Форма | [StaffSettingsPage L335](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L335>) |  | p074 |
| 310 | Форма | [StaffSettingsPage L345](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L345>) |  | p074 |
| 311 | Форма | [StaffSettingsPage L410](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L410>) |  | p074 |
| 312 | Форма | [MergePanel L43](<../../src/app/[locale]/(agent)/agent/settings/tags/MergePanel.tsx#L43>) | `mergeTagAction` | p075 |
| 313 | Форма | [TagEditor L47](<../../src/app/[locale]/(agent)/agent/settings/tags/TagEditor.tsx#L47>) | `action` | p075 |
| 314 | Форма | [TagFilters L21](<../../src/app/[locale]/(agent)/agent/settings/tags/TagFilters.tsx#L21>) |  | p075 |
| 315 | Форма | [Editor L78](<../../src/app/[locale]/(agent)/agent/settings/templates/TemplateFields.tsx#L78>) | `action` | p077, p078 |
| 316 | Форма | [TemplatesSettingsPage L91](<../../src/app/[locale]/(agent)/agent/settings/templates/page.tsx#L91>) | `get` | p076 |
| 317 | Форма | [Deliveries L45](<../../src/app/[locale]/(agent)/agent/settings/webhooks/Deliveries.tsx#L45>) | `sendTestAction` | p080 |
| 318 | Форма | [Deliveries L113](<../../src/app/[locale]/(agent)/agent/settings/webhooks/Deliveries.tsx#L113>) | `retryDeliveryAction` | p080 |
| 319 | Форма | [RotateSecret L48](<../../src/app/[locale]/(agent)/agent/settings/webhooks/RotateSecret.tsx#L48>) |  | p080 |
| 320 | Форма | [WebhookForm L77](<../../src/app/[locale]/(agent)/agent/settings/webhooks/WebhookForm.tsx#L77>) | `action` | p080, p081 |
| 321 | Форма | [WebhooksSettingsPage L56](<../../src/app/[locale]/(agent)/agent/settings/webhooks/page.tsx#L56>) |  | p079 |
| 322 | Форма | [ContextBindingsForm L72](<../../src/app/[locale]/(agent)/agent/solutions/[number]/ContextBindingsForm.tsx#L72>) | `submit` | p083 |
| 323 | Форма | [TranslationControls L61](<../../src/app/[locale]/(agent)/agent/solutions/[number]/Languages.tsx#L61>) | `translationAction` | p083 |
| 324 | Форма | [TranslationControls L75](<../../src/app/[locale]/(agent)/agent/solutions/[number]/Languages.tsx#L75>) | `translationAction` | p083 |
| 325 | Форма | [TagsPicker L159](<../../src/app/[locale]/(agent)/agent/solutions/[number]/TagsPicker.tsx#L159>) |  | p083 |
| 326 | Форма | [TranslationSideBySide L102](<../../src/app/[locale]/(agent)/agent/solutions/[number]/TranslationSideBySide.tsx#L102>) | `confirmAndPublishTranslationAction` | p083 |
| 327 | Форма | [PlanPanel L34](<../../src/app/[locale]/(agent)/agent/solutions/[number]/_parts/PlanPanel.tsx#L34>) | `setOwnerAction` | p083 |
| 328 | Форма | [PlanPanel L45](<../../src/app/[locale]/(agent)/agent/solutions/[number]/_parts/PlanPanel.tsx#L45>) | `verifyArticleAction` | p083 |
| 329 | Форма | [PlanPanel L50](<../../src/app/[locale]/(agent)/agent/solutions/[number]/_parts/PlanPanel.tsx#L50>) | `scheduleArchiveAction` | p083 |
| 330 | Форма | [PropertiesPanel L48](<../../src/app/[locale]/(agent)/agent/solutions/[number]/_parts/PropertiesPanel.tsx#L48>) | `archiveAction` | p083 |
| 331 | Форма | [SignatureForm L22](<../../src/app/[locale]/(agent)/agent/solutions/[number]/_parts/SignatureForm.tsx#L22>) | `action` | p083 |
| 332 | Форма | [SignaturesPanel L60](<../../src/app/[locale]/(agent)/agent/solutions/[number]/_parts/SignaturesPanel.tsx#L60>) | `unbindSignatureAction` | p083 |
| 333 | Форма | [History L177](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/History.tsx#L177>) | `restoreVersionAction` | p083 |
| 334 | Форма | [History L215](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/History.tsx#L215>) | `restoreVersionAction` | p083 |
| 335 | Форма | [StaffNotes L76](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/StaffNotes.tsx#L76>) |  | p083 |
| 336 | Форма | [StaffNotes L133](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/StaffNotes.tsx#L133>) |  | p083 |
| 337 | Форма | [AiBlock L126](<../../src/app/[locale]/(agent)/agent/tickets/[number]/AiBlock.tsx#L126>) | `acceptTriageAction` | p106 |
| 338 | Форма | [AiBlock L140](<../../src/app/[locale]/(agent)/agent/tickets/[number]/AiBlock.tsx#L140>) | `acceptTriageAction` | p106 |
| 339 | Форма | [ArticleFlagForm L31](<../../src/app/[locale]/(agent)/agent/tickets/[number]/ArticleFlagForm.tsx#L31>) | `action` | p106 |
| 340 | Форма | [AutoSaveSelect L84](<../../src/app/[locale]/(agent)/agent/tickets/[number]/AutoSaveSelect.tsx#L84>) | `fallbackAction` | p106 |
| 341 | Форма | [CodeKnowledgeBlock L76](<../../src/app/[locale]/(agent)/agent/tickets/[number]/CodeKnowledgeBlock.tsx#L76>) | `createSolutionFromEntryAction` | p106 |
| 342 | Форма | [CodeKnowledgeBlock L94](<../../src/app/[locale]/(agent)/agent/tickets/[number]/CodeKnowledgeBlock.tsx#L94>) | `requestAnalysisAction` | p106 |
| 343 | Форма | [Composer L457](<../../src/app/[locale]/(agent)/agent/tickets/[number]/Composer.tsx#L457>) | `action` | p106 |
| 344 | Форма | [body L78](<../../src/app/[locale]/(agent)/agent/tickets/[number]/DevTaskBlock.tsx#L78>) | `actions.status` | p041, p106 |
| 345 | Форма | [body L113](<../../src/app/[locale]/(agent)/agent/tickets/[number]/DevTaskBlock.tsx#L113>) | `actions.unlink` | p041, p106 |
| 346 | Форма | [DevTaskDialog L52](<../../src/app/[locale]/(agent)/agent/tickets/[number]/DevTaskDialog.tsx#L52>) | `action` | p041, p106 |
| 347 | Форма | [FlagAiAnswer L33](<../../src/app/[locale]/(agent)/agent/tickets/[number]/FlagAiAnswer.tsx#L33>) | `flagAiAnswerAction` | p106 |
| 348 | Форма | [FreeAnswerBlock L86](<../../src/app/[locale]/(agent)/agent/tickets/[number]/FreeAnswerBlock.tsx#L86>) | `markFreeAnswerAction` | p106 |
| 349 | Форма | [FreeAnswerBlock L95](<../../src/app/[locale]/(agent)/agent/tickets/[number]/FreeAnswerBlock.tsx#L95>) | `markFreeAnswerAction` | p106 |
| 350 | Форма | [KnowledgeMarkForm L37](<../../src/app/[locale]/(agent)/agent/tickets/[number]/KnowledgeMarkForm.tsx#L37>) | `unmark` | p106 |
| 351 | Форма | [KnowledgeMarkForm L44](<../../src/app/[locale]/(agent)/agent/tickets/[number]/KnowledgeMarkForm.tsx#L44>) | `mark` | p106 |
| 352 | Форма | [KnownProblemBlock L50](<../../src/app/[locale]/(agent)/agent/tickets/[number]/KnownProblemBlock.tsx#L50>) | `unlinkTicketAction` | p106 |
| 353 | Форма | [KnownProblemBlock L58](<../../src/app/[locale]/(agent)/agent/tickets/[number]/KnownProblemBlock.tsx#L58>) | `linkTicketAction` | p106 |
| 354 | Форма | [KnownProblemBlock L80](<../../src/app/[locale]/(agent)/agent/tickets/[number]/KnownProblemBlock.tsx#L80>) | `createFromTicketAction` | p106 |
| 355 | Форма | [PriorityField L77](<../../src/app/[locale]/(agent)/agent/tickets/[number]/PriorityField.tsx#L77>) | `fallbackAction` | p106 |
| 356 | Форма | [SnoozeControl L36](<../../src/app/[locale]/(agent)/agent/tickets/[number]/SnoozeControl.tsx#L36>) | `action` | p106 |
| 357 | Форма | [SnoozeControl L55](<../../src/app/[locale]/(agent)/agent/tickets/[number]/SnoozeControl.tsx#L55>) | `action` | p106 |
| 358 | Форма | [SolutionBlock L25](<../../src/app/[locale]/(agent)/agent/tickets/[number]/SolutionBlock.tsx#L25>) | `createSolutionAction` | p106 |
| 359 | Форма | [button L21](<../../src/app/[locale]/(agent)/agent/tickets/[number]/SummaryBlock.tsx#L21>) | `summarizeAction` | p023, p106 |
| 360 | Форма | [TeamBody L108](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TeamBody.tsx#L108>) |  | p106 |
| 361 | Форма | [TicketActionForm L215](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketActionForm.tsx#L215>) |  | p106 |
| 362 | Форма | [DialogActionForm L285](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketActionForm.tsx#L285>) |  | p106 |
| 363 | Форма | [TicketHeaderActions L176](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketHeaderActions.tsx#L176>) | `callFromTicketAction` | p106 |
| 364 | Форма | [TicketHeaderActions L190](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketHeaderActions.tsx#L190>) | `inviteSenderAction` | p106 |
| 365 | Форма | [TicketNotices L55](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketNotices.tsx#L55>) | `closeOnRequestAction` | p106 |
| 366 | Форма | [TicketTags L36](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketTags.tsx#L36>) | `removeTagAction` | p106 |
| 367 | Форма | [TicketTags L55](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketTags.tsx#L55>) | `addTagAction` | p106 |
| 368 | Форма | [rows L279](<../../src/app/[locale]/(agent)/agent/tickets/[number]/Timeline.tsx#L279>) | `translateMessageAction` | p106 |
| 369 | Форма | [TriageStrip L52](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TriageStrip.tsx#L52>) | `acceptTriageAction` | p106 |
| 370 | Форма | [TriageStrip L59](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TriageStrip.tsx#L59>) | `acceptTriageAction` | p106 |
| 371 | Форма | [StaffTicketForm L301](<../../src/app/[locale]/(agent)/agent/tickets/new/StaffTicketForm.tsx#L301>) | `action` | p107 |
| 372 | Форма | [NewTicketForClientPage L113](<../../src/app/[locale]/(agent)/agent/tickets/new/page.tsx#L113>) |  | p107 |
| 373 | Форма | [AiAnswerPage L57](<../../src/app/[locale]/(auth)/ai-answer/page.tsx#L57>) | `aiAnswerAction` | p114 |
| 374 | Форма | [ConfirmEmailPage L67](<../../src/app/[locale]/(auth)/confirm-email/page.tsx#L67>) | `confirmEmailAction` | p108 |
| 375 | Форма | [InvitePage L64](<../../src/app/[locale]/(auth)/invite/page.tsx#L64>) | `signOutForInvitationAction` | p109 |
| 376 | Форма | [InvitePage L72](<../../src/app/[locale]/(auth)/invite/page.tsx#L72>) | `acceptInvitationAction` | p109 |
| 377 | Форма | [LoginLinkForm L32](<../../src/app/[locale]/(auth)/login/LoginLinkForm.tsx#L32>) | `action` | p110, p115 |
| 378 | Форма | [ServerAddressForm L39](<../../src/app/[locale]/(auth)/login/ServerAddressForm.tsx#L39>) | `action` | p110 |
| 379 | Форма | [LoginLinkPage L40](<../../src/app/[locale]/(auth)/login/link/page.tsx#L40>) | `completeLoginLinkAction` | p111 |
| 380 | Форма | [LoginPage L135](<../../src/app/[locale]/(auth)/login/page.tsx#L135>) | `get` | p110 |
| 381 | Форма | [LoginPage L149](<../../src/app/[locale]/(auth)/login/page.tsx#L149>) | `forgetServerAction` | p110 |
| 382 | Форма | [TelegramLoginPage L33](<../../src/app/[locale]/(auth)/login/tg/page.tsx#L33>) | `completeTelegramLoginAction` | p112 |
| 383 | Форма | [RatePage L63](<../../src/app/[locale]/(auth)/rate/page.tsx#L63>) | `rateByLinkAction` | p113 |
| 384 | Форма | [StaffLoginForm L58](<../../src/app/[locale]/(auth)/staff/login/StaffLoginForm.tsx#L58>) | `action` | p115 |
| 385 | Форма | [StaffLoginPage L83](<../../src/app/[locale]/(auth)/staff/login/page.tsx#L83>) | `get` | p115 |
| 386 | Форма | [StaffSetupForm L34](<../../src/app/[locale]/(auth)/staff/setup/StaffSetupForm.tsx#L34>) | `action` | p116 |
| 387 | Форма | [moreSections L111](<../../src/app/[locale]/(dev)/dev/ui/more-sections.tsx#L111>) |  | p118 |
| 388 | Форма | [moreSections L150](<../../src/app/[locale]/(dev)/dev/ui/more-sections.tsx#L150>) |  | p118 |
| 389 | Форма | [moreSections L194](<../../src/app/[locale]/(dev)/dev/ui/more-sections.tsx#L194>) |  | p118 |
| 390 | Форма | [SelectOrganizationPage L39](<../../src/app/[locale]/(gate)/select-organization/page.tsx#L39>) | `selectOrganizationAction` | p129 |
| 391 | Форма | [WelcomePage L61](<../../src/app/[locale]/(gate)/welcome/page.tsx#L61>) | `acknowledgePolicyAction` | p130 |
| 392 | Форма | [WelcomePage L92](<../../src/app/[locale]/(gate)/welcome/page.tsx#L92>) |  | p130 |
| 393 | Форма | [ClientHomePage L199](<../../src/app/[locale]/(portal)/(home)/page.tsx#L199>) | `dismissHintsAction` | p131 |
| 394 | Форма | [DescribeBox L65](<../../src/app/[locale]/(portal)/DescribeBox.tsx#L65>) |  | p131 |
| 395 | Форма | [AnnouncementBanners L31](<../../src/app/[locale]/(portal)/announcements-view.tsx#L31>) | `dismissAnnouncementAction` | p131 |
| 396 | Форма | [ChatStart L84](<../../src/app/[locale]/(portal)/chat/ChatStart.tsx#L84>) |  | p148 |
| 397 | Форма | [SubscribeForm L14](<../../src/app/[locale]/(portal)/help/releases/SubscribeForm.tsx#L14>) | `action` | p003 |
| 398 | Форма | [IdeaCommentForm L37](<../../src/app/[locale]/(portal)/ideas/[number]/IdeaCommentForm.tsx#L37>) | `action` | p138 |
| 399 | Форма | [EditIdeaForm L59](<../../src/app/[locale]/(portal)/ideas/[number]/edit/EditIdeaForm.tsx#L59>) | `action` | p139 |
| 400 | Форма | [ClientIdeaPage L166](<../../src/app/[locale]/(portal)/ideas/[number]/page.tsx#L166>) | `followAction` | p138 |
| 401 | Форма | [ClientIdeaPage L182](<../../src/app/[locale]/(portal)/ideas/[number]/page.tsx#L182>) | `showOrgAction` | p138 |
| 402 | Форма | [Fields L147](<../../src/app/[locale]/(portal)/ideas/new/NewIdeaForm.tsx#L147>) | `action` | p141 |
| 403 | Форма | [ClientIdeasPage L96](<../../src/app/[locale]/(portal)/ideas/page.tsx#L96>) | `get` | p137 |
| 404 | Форма | [InviteForm L44](<../../src/app/[locale]/(portal)/org/InviteForm.tsx#L44>) | `action` | p144 |
| 405 | Форма | [OrgPage L122](<../../src/app/[locale]/(portal)/org/page.tsx#L122>) | `setMemberStateAction` | p144 |
| 406 | Форма | [OrgPage L142](<../../src/app/[locale]/(portal)/org/page.tsx#L142>) | `get` | p144 |
| 407 | Форма | [OrgPage L184](<../../src/app/[locale]/(portal)/org/page.tsx#L184>) | `get` | p144 |
| 408 | Форма | [OrgPage L192](<../../src/app/[locale]/(portal)/org/page.tsx#L192>) | `setMemberStateAction` | p144 |
| 409 | Форма | [ProblemsPage L61](<../../src/app/[locale]/(portal)/problems/page.tsx#L61>) | `reportAffectedFromListAction` | p146 |
| 410 | Форма | [ChannelsSection L46](<../../src/app/[locale]/(portal)/settings/ChannelsSection.tsx#L46>) | `unlinkTelegramAction` | p147 |
| 411 | Форма | [ChannelsSection L63](<../../src/app/[locale]/(portal)/settings/ChannelsSection.tsx#L63>) | `removePhoneAction` | p147 |
| 412 | Форма | [EmailSection L30](<../../src/app/[locale]/(portal)/settings/EmailSection.tsx#L30>) | `requestEmailConfirmationAction` | p147 |
| 413 | Форма | [WhatsAppSection L39](<../../src/app/[locale]/(portal)/settings/WhatsAppSection.tsx#L39>) | `startWhatsAppLinkAction` | p147 |
| 414 | Форма | [WhatsAppSection L49](<../../src/app/[locale]/(portal)/settings/WhatsAppSection.tsx#L49>) | `unlinkWhatsAppAction` | p147 |
| 415 | Форма | [WhatsAppSection L56](<../../src/app/[locale]/(portal)/settings/WhatsAppSection.tsx#L56>) | `saveWhatsAppConsentAction` | p147 |
| 416 | Форма | [ClientSettingsPage L105](<../../src/app/[locale]/(portal)/settings/page.tsx#L105>) | `signOutAction` | p147 |
| 417 | Форма | [ClientTicketsPage L95](<../../src/app/[locale]/(portal)/tickets/(list)/page.tsx#L95>) | `get` | p149 |
| 418 | Форма | [ChoiceForm L52](<../../src/app/[locale]/(portal)/tickets/[number]/AiMessage.tsx#L52>) | `aiFeedbackAction` | p150 |
| 419 | Форма | [form L28](<../../src/app/[locale]/(portal)/tickets/[number]/CloseRequestDialog.tsx#L28>) | `requestCloseAction` | p150 |
| 420 | Форма | [Fields L159](<../../src/app/[locale]/(portal)/tickets/[number]/ReplyForm.tsx#L159>) | `action` | p150 |
| 421 | Форма | [visibilityForm L86](<../../src/app/[locale]/(portal)/tickets/[number]/TicketActions.tsx#L86>) | `visibilityAction` | p150 |
| 422 | Форма | [watchForm L95](<../../src/app/[locale]/(portal)/tickets/[number]/TicketActions.tsx#L95>) | `watchAction` | p150 |
| 423 | Форма | [TicketActions L122](<../../src/app/[locale]/(portal)/tickets/[number]/TicketActions.tsx#L122>) | `confirmAction` | p150 |
| 424 | Форма | [TicketPage L119](<../../src/app/[locale]/(portal)/tickets/[number]/page.tsx#L119>) | `switchToTicketAction` | p150 |
| 425 | Форма | [Fields L233](<../../src/app/[locale]/(portal)/tickets/new/NewTicketForm.tsx#L233>) | `action` | p151 |
| 426 | Форма | [ClientChannelsForm L66](<../../src/ui/components/ClientChannelsForm.tsx#L66>) | `save` | p147 |
| 427 | Форма | [form L83](<../../src/ui/components/ConfirmDialog.tsx#L83>) | `action` | p007, p026, p032, p036, p038, p040, p010, p047, p041, p050, p060, p058, p181, p062, p066, p183, p068, p056, p071, p073, p074, p075, p080, p083, p118, p144, p147, p150 |
| 428 | Форма | [FilterBar L86](<../../src/ui/components/FilterBar.tsx#L86>) | `get` | p059, p070, p079, p118 |
| 429 | Форма | [NotificationPrefsForm L35](<../../src/ui/components/NotificationPrefsForm.tsx#L35>) | `save` | p007 |
| 430 | Форма | [NotificationsList L52](<../../src/ui/components/NotificationsList.tsx#L52>) | `markAll` | p044, p142 |
| 431 | Форма | [ReauthNotice L11](<../../src/ui/components/ReauthNotice.tsx#L11>) | `action` | p130, p147 |
| 432 | Форма | [SearchField L96](<../../src/ui/components/SearchField.tsx#L96>) | `get` | p043, p026, p030, p029, p032, p027, p028, p023, p022, p160, p161, p162, p036, p035, p163, p040, p033, p010, p009, p103, p092, p091, p097, p099, p104, p102, p093, p090, p089, p180, p176, p098, p178, p087, p086, p179, p096, p094, p100, p018, p164, p017, p024, p165, p025, p014, p019, p012, p013, p020, p021, p166, p015, p016, p044, p048, p047, p046, p049, p041, p039, p050, p167, p051, p052, p105, p060, p059, p058, p054, p065, p181, p055, p062, p063, p061, p066, p186, p184, p183, p053, p068, p069, p067, p056, p070, p073, p074, p075, p077, p078, p076, p079, p083, p106, p107, p113, p118, p124, p120, p126, p127, p145, p134, p003, p133, p139, p141, p137, p142, p146, p149, p150, p151, p123, p001 |
| 433 | Форма | [SessionsList L76](<../../src/ui/components/SessionsList.tsx#L76>) | `revoke` | p007, p074, p147 |
| 434 | Форма | [SettingsForm L47](<../../src/ui/components/SettingsForm.tsx#L47>) |  | p065, p073, p118 |
| 435 | Форма | [StaffAwayForm L37](<../../src/ui/components/StaffAwayForm.tsx#L37>) | `action` | p007, p074 |
| 436 | Форма | [StaffAwayForm L48](<../../src/ui/components/StaffAwayForm.tsx#L48>) | `action` | p007, p074 |
| 437 | Форма | [SearchBox L170](<../../src/ui/kb/SearchBox.tsx#L170>) | `searchPath` | p132, p134, p133, p136, p122, p158, p155, p153, p154 |
| 438 | Форма | [NpsFields L46](<../../src/ui/nps/NpsFields.tsx#L46>) | `action` | p131 |
| 439 | Форма | [Comments L136](<../../src/ui/reader/Comments.tsx#L136>) |  | p097, p134 |
| 440 | Форма | [FeedbackForm L158](<../../src/ui/reader/FeedbackForm.tsx#L158>) |  | p118, p134, p155 |
| 441 | Форма | [SignOutForm L12](<../../src/ui/shell/SignOutForm.tsx#L12>) | `action` | p128, p129 |
| 442 | Форма | [SiteChat L403](<../../src/ui/site-chat/SiteChat.tsx#L403>) | `start` | p123 |
| 443 | Форма | [SiteChat L586](<../../src/ui/site-chat/SiteChat.tsx#L586>) | `send` | p123 |
| 444 | Форма | [RateFields L39](<../../src/ui/ticket/RateFields.tsx#L39>) | `action` | p150 |
| 445 | Форма | [ChatTab L95](<../../src/ui/widget/ChatTab.tsx#L95>) | `send` | p124, p127 |
| 446 | Форма | [ReportView L319](<../../src/ui/widget/ReportView.tsx#L319>) |  | p120, p127 |
| 447 | Форма | [TicketView L413](<../../src/ui/widget/TicketView.tsx#L413>) |  | p124, p126, p127 |

## Диалоги, подтверждения и панели

| № | Вид | Компонент и строка | Действие или ключ | Страницы |
| ---: | --- | --- | --- | --- |
| 1 | Подтверждение | [AgentAnnouncementsPage L250](<../../src/app/[locale]/(agent)/agent/announcements/page.tsx#L250>) | `endAnnouncementAction` | p026 |
| 2 | Подтверждение | [CardBody L162](<../../src/app/[locale]/(agent)/agent/calls/CallCard.tsx#L162>) | `action` | Оболочка или отдельный вызов |
| 3 | Диалог | [CallReview L94](<../../src/app/[locale]/(agent)/agent/calls/CallReview.tsx#L94>) |  | p029 |
| 4 | Подтверждение | [AgentCandidatePage L222](<../../src/app/[locale]/(agent)/agent/candidates/[id]/page.tsx#L222>) | `mergeCandidateAction` | p032 |
| 5 | Подтверждение | [AgentCandidatePage L241](<../../src/app/[locale]/(agent)/agent/candidates/[id]/page.tsx#L241>) | `mergeCandidateAction` | p032 |
| 6 | Подтверждение | [AgentCandidatePage L256](<../../src/app/[locale]/(agent)/agent/candidates/[id]/page.tsx#L256>) | `rejectCandidateAction` | p032 |
| 7 | Подтверждение | [CodeEntryPage L220](<../../src/app/[locale]/(agent)/agent/code-knowledge/[key]/page.tsx#L220>) | `rejectEntryAction` | p036 |
| 8 | Подтверждение | [CodeModulesPage L86](<../../src/app/[locale]/(agent)/agent/code-knowledge/modules/page.tsx#L86>) | `approveModuleAction` | p038 |
| 9 | Подтверждение | [CodeModulesPage L97](<../../src/app/[locale]/(agent)/agent/code-knowledge/modules/page.tsx#L97>) | `rejectModuleAction` | p038 |
| 10 | Диалог | [CampaignConfirm L18](<../../src/app/[locale]/(agent)/agent/contacts/CampaignControls.tsx#L18>) |  | p163 |
| 11 | Диалог | [NewScript L16](<../../src/app/[locale]/(agent)/agent/contacts/ScriptDialogs.tsx#L16>) |  | p163 |
| 12 | Диалог | [ConfirmScript L33](<../../src/app/[locale]/(agent)/agent/contacts/ScriptDialogs.tsx#L33>) |  | p163 |
| 13 | Подтверждение | [confirm L63](<../../src/app/[locale]/(agent)/agent/dev-tasks/TaskPanel.tsx#L63>) | `devLinkAction` | p040 |
| 14 | Подтверждение | [StaffComments L60](<../../src/app/[locale]/(agent)/agent/ideas/[number]/StaffComments.tsx#L60>) | `moderateCommentAction` | p010 |
| 15 | Подтверждение | [AgentIdeaPage L146](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx#L146>) | `mergeIdeaAction` | p010 |
| 16 | Подтверждение | [AgentIdeaPage L168](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx#L168>) | `declineIdeaAction` | p010 |
| 17 | Подтверждение | [AgentIdeaPage L366](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx#L366>) | `mergeIdeaAction` | p010 |
| 18 | Подтверждение | [OrgPeople L177](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx#L177>) | `changeRoleAction` | p047 |
| 19 | Подтверждение | [OrgPeople L192](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx#L192>) | `setMemberStateStaffAction` | p047 |
| 20 | Подтверждение | [OrgPeople L219](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx#L219>) | `anonymizeMemberAction` | p047 |
| 21 | Подтверждение | [rows L60](<../../src/app/[locale]/(agent)/agent/problems/[number]/TicketDesk.tsx#L60>) | `setTicketLinkAction` | p041 |
| 22 | Подтверждение | [headerActions L140](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx#L140>) | `problemShownAction` | p041 |
| 23 | Подтверждение | [signaturesCard L186](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx#L186>) | `removeSignatureAction` | p041 |
| 24 | Подтверждение | [BulkControls L259](<../../src/app/[locale]/(agent)/agent/queues/BulkBar.tsx#L259>) | `confirmBulk` | p050 |
| 25 | Диалог | [PeekDialog L15](<../../src/app/[locale]/(agent)/agent/queues/PeekDialog.tsx#L15>) |  | p050 |
| 26 | Подтверждение | [QueueNav L116](<../../src/app/[locale]/(agent)/agent/queues/QueueNav.tsx#L116>) | `deleteFilterAction` | p050 |
| 27 | Диалог | [WorkSwitcher L39](<../../src/app/[locale]/(agent)/agent/queues/WorkSwitcher.tsx#L39>) |  | p050, p106 |
| 28 | Подтверждение | [AgentTokenPage L76](<../../src/app/[locale]/(agent)/agent/settings/agents/[id]/page.tsx#L76>) | `revokeTokenAction` | p060 |
| 29 | Подтверждение | [AgentTokenPage L164](<../../src/app/[locale]/(agent)/agent/settings/agents/[id]/page.tsx#L164>) | `eventParentAction` | p060 |
| 30 | Подтверждение | [AiSettingsPage L220](<../../src/app/[locale]/(agent)/agent/settings/ai/page.tsx#L220>) | `liftAiCutoffAction` | p058 |
| 31 | Подтверждение | [AiSettingsPage L240](<../../src/app/[locale]/(agent)/agent/settings/ai/page.tsx#L240>) | `liftTriageFieldOffAction` | p058 |
| 32 | Подтверждение | [FunctionCard L38](<../../src/app/[locale]/(agent)/agent/settings/functions/FunctionCard.tsx#L38>) | `setFunctionAction` | p181 |
| 33 | Подтверждение | [MacroPage L65](<../../src/app/[locale]/(agent)/agent/settings/macros/[macroId]/page.tsx#L65>) | `deleteMacroAction` | p062 |
| 34 | Подтверждение | [RetryForm L54](<../../src/app/[locale]/(agent)/agent/settings/mail/queue/RetryForm.tsx#L54>) | `action` | p066 |
| 35 | Подтверждение | [ModulesSettingsPage L185](<../../src/app/[locale]/(agent)/agent/settings/modules/page.tsx#L185>) | `setModuleStateAction` | p183 |
| 36 | Подтверждение | [RulePage L158](<../../src/app/[locale]/(agent)/agent/settings/rules/[ruleId]/page.tsx#L158>) | `deleteRuleAction` | p068 |
| 37 | Подтверждение | [RulePage L170](<../../src/app/[locale]/(agent)/agent/settings/rules/[ruleId]/page.tsx#L170>) | `restoreBuiltinRuleAction` | p068 |
| 38 | Подтверждение | [SearchSettings L135](<../../src/app/[locale]/(agent)/agent/settings/search/SearchSettings.tsx#L135>) | `submit` | p056 |
| 39 | Диалог | [PushForm L114](<../../src/app/[locale]/(agent)/agent/settings/servers/PushForm.tsx#L114>) |  | p071 |
| 40 | Диалог | [WidgetForm L172](<../../src/app/[locale]/(agent)/agent/settings/servers/WidgetForm.tsx#L172>) |  | p071 |
| 41 | Подтверждение | [ServerPage L195](<../../src/app/[locale]/(agent)/agent/settings/servers/[code]/page.tsx#L195>) | `disableServerAction` | p071 |
| 42 | Подтверждение | [SlaRecalc L33](<../../src/app/[locale]/(agent)/agent/settings/sla/SlaRecalc.tsx#L33>) |  | p073 |
| 43 | Подтверждение | [TagsSettingsPage L165](<../../src/app/[locale]/(agent)/agent/settings/tags/page.tsx#L165>) | `deleteTagAction` | p075 |
| 44 | Подтверждение | [Deliveries L62](<../../src/app/[locale]/(agent)/agent/settings/webhooks/Deliveries.tsx#L62>) | `retryFailedAction` | p080 |
| 45 | Диалог | [RotateSecret L45](<../../src/app/[locale]/(agent)/agent/settings/webhooks/RotateSecret.tsx#L45>) |  | p080 |
| 46 | Подтверждение | [WebhookPage L130](<../../src/app/[locale]/(agent)/agent/settings/webhooks/[endpointId]/page.tsx#L130>) | `deleteWebhookAction` | p080 |
| 47 | Диалог | [WhatChanged L33](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/actions/WhatChanged.tsx#L33>) |  | p083 |
| 48 | Подтверждение | [LockBanner L152](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/LockBanner.tsx#L152>) |  | p083 |
| 49 | Диалог | [ReusablePicker L67](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/ReusablePicker.tsx#L67>) |  | p083 |
| 50 | Диалог | [ArticlePicker L104](<../../src/app/[locale]/(agent)/agent/tickets/[number]/ArticlePicker.tsx#L104>) |  | p106 |
| 51 | Диалог | [Composer L777](<../../src/app/[locale]/(agent)/agent/tickets/[number]/Composer.tsx#L777>) |  | p106 |
| 52 | Диалог | [Composer L810](<../../src/app/[locale]/(agent)/agent/tickets/[number]/Composer.tsx#L810>) |  | p106 |
| 53 | Диалог | [Composer L827](<../../src/app/[locale]/(agent)/agent/tickets/[number]/Composer.tsx#L827>) |  | p106 |
| 54 | Диалог | [CustomerHistory L82](<../../src/app/[locale]/(agent)/agent/tickets/[number]/CustomerHistory.tsx#L82>) |  | p106 |
| 55 | Диалог | [DevTaskDialog L50](<../../src/app/[locale]/(agent)/agent/tickets/[number]/DevTaskDialog.tsx#L50>) |  | p041, p106 |
| 56 | Диалог | [MergeDialog L27](<../../src/app/[locale]/(agent)/agent/tickets/[number]/MergeDialog.tsx#L27>) |  | p106 |
| 57 | Диалог | [ReturnDialog L28](<../../src/app/[locale]/(agent)/agent/tickets/[number]/ReturnDialog.tsx#L28>) |  | p106 |
| 58 | Диалог | [TeamPanel L30](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TeamPanel.tsx#L30>) |  | p106 |
| 59 | Диалог | [TicketPlaybook L55](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketPlaybook.tsx#L55>) |  | p106 |
| 60 | Диалог | [TransferDialog L70](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TransferDialog.tsx#L70>) |  | p106 |
| 61 | Панель | [sections L173](<../../src/app/[locale]/(dev)/dev/ui/page.tsx#L173>) |  | p118 |
| 62 | Подтверждение | [sections L551](<../../src/app/[locale]/(dev)/dev/ui/page.tsx#L551>) |  | p118 |
| 63 | Подтверждение | [OrgPage L237](<../../src/app/[locale]/(portal)/org/page.tsx#L237>) | `revokeInvitationAction` | p144 |
| 64 | Диалог | [CloseRequestDialog L65](<../../src/app/[locale]/(portal)/tickets/[number]/CloseRequestDialog.tsx#L65>) |  | p150 |
| 65 | Подтверждение | [visibilityForm L78](<../../src/app/[locale]/(portal)/tickets/[number]/TicketActions.tsx#L78>) | `visibilityAction` | p150 |
| 66 | Подтверждение | [TicketActions L131](<../../src/app/[locale]/(portal)/tickets/[number]/TicketActions.tsx#L131>) | `reopenAction` | p150 |
| 67 | Диалог | [CommandPalette L94](<../../src/ui/agent/CommandPalette.tsx#L94>) |  | Оболочка или отдельный вызов |
| 68 | Диалог | [ShortcutsHelp L22](<../../src/ui/agent/ShortcutsHelp.tsx#L22>) |  | Оболочка или отдельный вызов |
| 69 | Диалог | [ReplyDialog L53](<../../src/ui/chat/wait-game/ReplyDialog.tsx#L53>) |  | p168, p124, p126, p127, p150, p123 |
| 70 | Диалог | [ConfirmDialog L133](<../../src/ui/components/ConfirmDialog.tsx#L133>) |  | p007, p026, p032, p036, p038, p040, p010, p047, p041, p050, p060, p058, p181, p062, p066, p183, p068, p056, p071, p073, p074, p075, p080, p083, p118, p144, p147, p150 |
| 71 | Диалог | [SearchSelect L46](<../../src/ui/components/SearchSelect.tsx#L46>) |  | p043, p026, p030, p029, p032, p027, p028, p023, p022, p160, p161, p162, p036, p035, p163, p040, p033, p010, p009, p103, p092, p091, p099, p104, p102, p093, p090, p089, p176, p098, p178, p087, p096, p094, p100, p018, p164, p017, p024, p165, p025, p014, p019, p012, p013, p020, p021, p166, p015, p016, p048, p047, p046, p049, p041, p039, p050, p167, p105, p058, p054, p065, p181, p055, p062, p063, p061, p066, p186, p184, p053, p068, p069, p067, p056, p073, p074, p075, p077, p078, p076, p083, p106, p107, p113, p118, p120, p127, p134, p133, p139, p141, p137, p149, p151 |
| 72 | Подтверждение | [SessionsList L90](<../../src/ui/components/SessionsList.tsx#L90>) | `revokeOthers` | p007, p074, p147 |
| 73 | Диалог | [ScreenshotMarkup L283](<../../src/ui/doc/ScreenshotMarkup.tsx#L283>) |  | p083 |
