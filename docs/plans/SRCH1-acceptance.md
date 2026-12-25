# SRCH1. Лист приёмки по экранам

23.12.2026. Приложение к [плану оставшихся работ](SRCH1-finish.md). 25.12.2026 добавлены 18 кодов p169-p186, обхода и ручной проверки для них не было. До этого сверены 168 кодов [карты](SRCH1-screens.md) с [реестром](../design/hub-screens.md). Для 168 страниц составлена [карта полей](SRCH1-fields.md) с доступом, источниками и ограничениями. При повторной сверке учтены 416 форм и 67 диалогов, подтверждений и панелей. [Обход маршрутов](SRCH1-routes.md) для прежнего состава из 413 форм отдельно показывает статусы ответов и видимые поля.

1. Открыть страницу по ссылке на код, подобрать тестовые данные, найти применимые формы и диалоги по коду в реестре. Проверить также скрытые вкладки. Роль в таблице задаёт начальный сценарий. Фактические права определяет сервер.
2. Пройти сценарий группы в применимых местах. Для списков проверить пустой ввод, отсутствие совпадений, точное и похожее совпадение, следующую порцию и возврат. Для подбора сверить отправленный ID и видимую подпись. Для каждой границы доступа взять также ограниченную роль или другой контекст.
3. В последней колонке указать результат, роль, дату, сборку, язык, способ поиска и ссылку на тест либо обезличенную запись проверки. Дополнительные роли, поля и диалоги записывать отдельными строками под страницей. При сбое указать воспроизведение и повторную проверку. Исключение требует основания. Строка закрыта после всех применимых проверок.
4. Для 13 первоочередных строк добавлены отдельные сценарии srch1-lists с положительным и пустым результатом и очисткой. «По группе» означает проверку по описанию над таблицей. Отметка о частичной проверке не закрывает остальные ветки и роли. Входы без страницы проверяются отдельно по пункту 7 плана.

### Прогоны 23.12.2026

Буквы в последнем столбце обозначают локальные production-сборки Next.js. Для обеих использованы Playwright, Chromium и синтетические данные. По умолчанию язык ru. Роли фактической проверки указаны в результате, стартовая роль в таблице сохранена.

- **А** `bEgmLf1qs6GnTG75m0FpQ`. Прошли 52 проверки, включая две подготовки, все 13 первоочередных сценариев и четыре проверки [палитры](../../tests/e2e/agent-palette.spec.ts) на ru и en. Палитра с F2 и Ctrl+K, быстрый ввод, IME, продолжение и режим без исправлений за первой пятёркой. У очереди проверены ru, uz, en при 360, 768 и 1280 px в двух темах. От последнего символа до появления результата палитры 301 мс, до отображения обновлённого поля очереди от 318 до 361 мс. Это отдельные измерения с задержкой ввода, без расчёта p95.
- **Б** `jo6xZRtW1FgbbyPc-OgpW`. После исправлений p038 и F3 на p054 прошли семь проверок вместе с подготовкой, [обходом](SRCH1-routes.md), p049 и p037/p038.
- **В** `6coezgf5_fsEQWmyEgD8u`. 47/47 с подготовкой, повтор 13 сценариев с проверкой возврата, палитры, очереди и редактора. Для всех трёх сборок результаты приведены в [протоколе](SRCH1-report.md).

Воспроизведены и повторно проверены потеря запроса и курсора на p026, отсечение до поиска на p038, восстановление пустого ID в истории на p054, отсутствие сообщения при нуле на p067, исправление кода на p070, пропуск переведённых подписей на p074, p079 и p091, потеря страницы при нуле на p086 и преждевременная смена фокуса на p107. Полное подтверждение скрытых веток и отправленных ID остаётся открытым.

### Повторная сверка условных полей

[Отдельная таблица](SRCH1-fields.md#условные-ветки-повторной-проверки) задаёт объём дополнительной проверки по операциям. В неё входят 15 веток moduleId и 22 другие операции с полями и зависимыми списками на 23 страницах. Общий список ниже группирует связанные сценарии.

[Проверка исходников](../../tests/unit/srch1-fields.test.ts) сопоставляет коды страниц, номера форм и диалогов с [реестром](../design/hub-screens.md), проверяет составные компоненты и имена полей в [карте](SRCH1-fields.md). При изменении форм сначала обновить реестр командой `node scripts/docs/hub-screens.mjs`, затем сверить карту, включая поля без постоянного имени. Обработку коротких списков, групп и исключений проверяет [тест Select](../../tests/unit/srch1-select.test.ts).

23.12.2026. На сборке `1MS5_gPFMrLZa0QmmXvN8` проверен первоначальный набор из 31 операции, включая 15 веток выбора модуля. Проверены выбранные ID, сброс, длинные справочники и ограничения для указанных в строках ролей. На p118 пройдены скрытая группа, отключение после открытия и переход 9, 8, 9. Для p010, p086, p105, p163 и p165 учитывать повтор из [протокола](SRCH1-report.md). Сведения об остальных маршрутах остаются привязанными к исходным сборкам. На сборке `i6bJCiauP3yU2M6cezb4R` набор расширен до 37 операций. Проверены дополнительные ветки p057 и p077, обе операции на p083, владелец и тег на p089, шаблон и релиз на p090. Отдельно подтверждены изменения p075 и p076. Результаты приведены в [общем отчёте](SRCH1-report.md#автономная-часть-утверждённого-плана-из-17-пунктов).

| Страницы | Роль и условие | Что сверить |
|---|---|---|
| [p039, p090, p107](../../tests/e2e/srch1-lists.spec.ts) | Первая и вторая линии | Создание проблемы скрыто на первой линии. На второй доступна форма. В статье и дополнительных полях обращения доступен модуль за первыми 40 результатами. Проверить отсутствие отключённого модуля, ноль, Enter, значение в FormData, Escape, сброс, пустого автора. |
| [p141, p151, p026, p049, p078](../../tests/e2e/srch1-lists.spec.ts) | Клиент и администратор | У идеи, объявления, регламента и шаблона работает общий выбор модуля. У обращения клиента остаётся свой подбор. |
| [p086, p089, p090](../../tests/e2e/srch1-lists.spec.ts) | Управляющий двумя пространствами | Раздел за первыми 40, запрет третьего пространства, смена пространства и сброс sectionId. |
| [p022](../../tests/e2e/ret1-care.spec.ts) | Сотрудник с правом на удержание | Выбор организации в пределах пилота, смена раскладки имени, буквальный внешний ID, сброс и отправка. |
| [p163](../../tests/e2e/helpers/srch1-contacts.ts) | Администратор, включены контакты и разрешён список организаций | Кампания ищет до ограничения 50 и удерживает отмеченное. В задаче поиск участника идёт на сервере до ограничения 50. Проверить отсутствие посторонней организации и участника, отправляемый ID и сброс при смене организации. |
| [p106, p118](../../tests/e2e/srch1.spec.ts) | Первая линия и локальная витрина | Для обращения доступны только разрешённые макросы, применяются отбор по словам и сброс. На витрине недоступны скрытые группы и вариант, отключённый после открытия. |

Для новой панели p057 и изменений p073, p074 требуется отдельная проверка на актуальной сборке. Открытие страницы и разбор TSX не подтверждают сохранение изменений на сервере.

## 1. Главная сотрудника

Этап Д. С клавиатуры открыть палитру, перейти к записи и вернуться в исходный раздел. При отказе одной группы команды остаются доступны.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p006](<../../src/app/[locale]/(agent)/agent/page.tsx>) | `/ru/agent` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |

## 2. Удержание

Этап Г. Выбрать организацию за первой порцией. При переходе между отчётом и карточкой сохраняются область пилота и разрешённые фильтры.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p022](<../../src/app/[locale]/(agent)/agent/client-care/page.tsx>) | `/ru/agent/client-care` | Админ | care-desk | [админ, 200, F3, ввод, Escape × 2, GET с q](SRCH1-routes.md). Состав выдачи отдельно |
| [p023](<../../src/app/[locale]/(agent)/agent/client-care/[caseId]/page.tsx>) | `/ru/agent/client-care/[caseId]` | Админ | По группе | [админ, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p160](<../../src/app/[locale]/(agent)/agent/client-care/prevention/page.tsx>) | `/ru/agent/client-care/prevention` | Руководитель | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p161](<../../src/app/[locale]/(agent)/agent/client-care/preview/page.tsx>) | `/ru/agent/client-care/preview` | Руководитель | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p162](<../../src/app/[locale]/(agent)/agent/client-care/report/page.tsx>) | `/ru/agent/client-care/report` | Руководитель | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |

## 3. Публикации и уведомления

Этап Е. Найти запись по видимой подписи, открыть и вернуться. Поиск сам по себе не меняет состояния прочтения или публикации.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p026](<../../src/app/[locale]/(agent)/agent/announcements/page.tsx>) | `/ru/agent/announcements` | Админ | [srch1](../../tests/e2e/srch1.spec.ts) | А, agent_l1. Поиск при возврате к действующим, 50 + 1 с курсором, смена вкладки сбрасывает курсор |
| [p033](<../../src/app/[locale]/(agent)/agent/digests/page.tsx>) | `/ru/agent/digests` | Админ | hda-digests | [админ, 200, F3, ввод](SRCH1-routes.md). Состав выдачи отдельно |
| [p034](<../../src/app/[locale]/(agent)/agent/digests/[id]/page.tsx>) | `/ru/agent/digests/[id]` | Админ | По группе | [админ, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p043](<../../src/app/[locale]/(agent)/agent/ai-review/page.tsx>) | `/ru/agent/ai-review` | Админ | review-fixes | [админ, 200, F3, ввод](SRCH1-routes.md). Состав выдачи отдельно |
| [p044](<../../src/app/[locale]/(agent)/agent/notifications/page.tsx>) | `/ru/agent/notifications` | Админ | notifications | [админ, 200, F3, ввод](SRCH1-routes.md). Состав выдачи отдельно |
| [p045](<../../src/app/[locale]/(agent)/agent/notifications/[id]/page.tsx>) | `/ru/agent/notifications/[id]` | Админ | По группе | [админ, перенаправление](SRCH1-routes.md). Форма не проверена |

## 4. Чаты сотрудников

Этап Г. Найти 201-й чат и проверить последнюю публичную реплику. Служебная заметка не должна совпасть с запросом по публичному тексту.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p028](<../../src/app/[locale]/(agent)/agent/chats/page.tsx>) | `/ru/agent/chats` | Админ | chat-inbox, live-assign | [админ, 200, F3, ввод](SRCH1-routes.md). Состав выдачи отдельно |

## 5. Звонки

Этап Г. Проверить номер обращения, добавочный и разрешённые цифры телефона. Запрос по скрытым цифрам не должен находить запись.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p029](<../../src/app/[locale]/(agent)/agent/calls/page.tsx>) | `/ru/agent/calls` | Админ | call-journal | [админ, 200, F3, ввод, GET с q](SRCH1-routes.md). Состав выдачи отдельно |
| [p030](<../../src/app/[locale]/(agent)/agent/calls/[callId]/page.tsx>) | `/ru/agent/calls/[callId]` | Админ | По группе | [админ, ожидаемый 404](SRCH1-routes.md). Форма не проверена |

## 6. Знания из кода

Этап Е. Сверить ключ с похожим ключом. Проверить ограниченную роль и отсутствие внутренних записей в общей палитре.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p035](<../../src/app/[locale]/(agent)/agent/code-knowledge/page.tsx>) | `/ru/agent/code-knowledge` | Админ | code-desk | [админ, 200, F3, ввод, GET с q](SRCH1-routes.md). Состав выдачи отдельно |
| [p036](<../../src/app/[locale]/(agent)/agent/code-knowledge/[key]/page.tsx>) | `/ru/agent/code-knowledge/[key]` | Админ | По группе | [админ, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p037](<../../src/app/[locale]/(agent)/agent/code-knowledge/scans/page.tsx>) | `/ru/agent/code-knowledge/scans` | Админ | [srch1](../../tests/e2e/srch1.spec.ts) | Б, agent_l2. Строка 100 найдена, 101 за указанной в интерфейсе границей истории |
| [p038](<../../src/app/[locale]/(agent)/agent/code-knowledge/modules/page.tsx>) | `/ru/agent/code-knowledge/modules` | Админ | [srch1](../../tests/e2e/srch1.spec.ts) | Б, agent_l2. Строки 500 и 501 найдены, удалённая 502 исключена. [Проверка SQL](../../tests/integration/hda-code-queue.test.ts) |

## 7. Идеи и кандидаты

Этап Е. Проверить заголовок, номер и модуль. Сверить доступ к карточке, переход назад и видимость кандидатов.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p009](<../../src/app/[locale]/(agent)/agent/ideas/page.tsx>) | `/ru/agent/ideas` | Админ | agent-palette | [админ, 200, F3, ввод, Escape × 1](SRCH1-routes.md). Состав выдачи отдельно |
| [p010](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx>) | `/ru/agent/ideas/[number]` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p011](<../../src/app/[locale]/(agent)/agent/ideas/cycles/page.tsx>) | `/ru/agent/ideas/cycles` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p027](<../../src/app/[locale]/(agent)/agent/candidates/page.tsx>) | `/ru/agent/candidates` | Админ | candidates-queue | [админ, 200, F3, ввод, GET с q](SRCH1-routes.md). Состав выдачи отдельно |
| [p032](<../../src/app/[locale]/(agent)/agent/candidates/[id]/page.tsx>) | `/ru/agent/candidates/[id]` | Админ | По группе | [админ, ожидаемый 404](SRCH1-routes.md). Форма не проверена |

## 8. Проблемы, задачи и релизы

Этап Е. Проверить номер, технический код и вариант написания заголовка. После закрытия карточки восстановить фильтр списка.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p039](<../../src/app/[locale]/(agent)/agent/problems/page.tsx>) | `/ru/agent/problems` | Админ | hdp-problems | [админ, 200, F3, ввод, GET с q](SRCH1-routes.md). Состав выдачи отдельно |
| [p040](<../../src/app/[locale]/(agent)/agent/dev-tasks/page.tsx>) | `/ru/agent/dev-tasks` | Админ | dev-tasks-list | [админ, 200, F3, ввод, GET с q](SRCH1-routes.md). Состав выдачи отдельно |
| [p041](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx>) | `/ru/agent/problems/[number]` | Админ | По группе | [админ, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p042](<../../src/app/[locale]/(agent)/agent/problems/[number]/broadcast/[id]/page.tsx>) | `/ru/agent/problems/[number]/broadcast/[id]` | Админ | По группе | [админ, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p105](<../../src/app/[locale]/(agent)/agent/releases/page.tsx>) | `/ru/agent/releases` | Админ | release-desk | [админ, 200, F3, ввод, GET с q](SRCH1-routes.md). Состав выдачи отдельно |

## 9. Организации и участники

Этап Г. Найти 251-ю организацию и 21-е обращение в истории. Сверить автора, область доступа и сохранение фильтра при листании.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p046](<../../src/app/[locale]/(agent)/agent/organizations/page.tsx>) | `/ru/agent/organizations` | Админ | org-list, org-search-members | [админ, 200, F3, ввод, GET с q](SRCH1-routes.md). Состав выдачи отдельно |
| [p047](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/page.tsx>) | `/ru/agent/organizations/[orgId]` | Админ | По группе | [админ, 200, Escape × 1](SRCH1-routes.md). Выбор ID отдельно |
| [p048](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/members/[userId]/page.tsx>) | `/ru/agent/organizations/[orgId]/members/[userId]` | Админ | По группе | [админ, ожидаемый 404](SRCH1-routes.md). Форма не проверена |

## 10. Очереди

Этап Г. Сравнить номер, текст и благодарность. Проверить F3, F4, расширение области, сохранённый фильтр, счётчики и возврат.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p050](<../../src/app/[locale]/(agent)/agent/queues/page.tsx>) | `/ru/agent/queues` | Админ | [srch1](../../tests/e2e/srch1.spec.ts) | А, agent_l1. F3 и F4, ввод с сохранением очереди и приоритета, 18 сочетаний языка, размера и темы |
| [p051](<../../src/app/[locale]/(agent)/agent/queues/thanks/page.tsx>) | `/ru/agent/queues/thanks` | Админ | [srch1-lists](../../tests/e2e/srch1-lists.spec.ts) | А, admin, в выдаче только благодарность. Обычное сообщение с тем же текстом исключено |
| [p052](<../../src/app/[locale]/(agent)/agent/queues/unidentified/page.tsx>) | `/ru/agent/queues/unidentified` | Админ | unidentified | [админ, 200, F3, ввод](SRCH1-routes.md). Состав выдачи отдельно |
| [p167](<../../src/app/[locale]/(agent)/agent/queues/shift/page.tsx>) | `/ru/agent/queues/shift` | Сотрудник | По группе | [админ, 200, Escape × 2](SRCH1-routes.md). Выбор ID отдельно |

## 11. Карточка и новое обращение

Этап Г. В заметке явно выбрать коллегу через @, сохранить и восстановить черновик. В новом обращении найти 201-го автора и сменить организацию. Старый ID не должен сохраниться.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p106](<../../src/app/[locale]/(agent)/agent/tickets/[number]/page.tsx>) | `/ru/agent/tickets/[number]` | Админ | [agent-mentions](../../tests/e2e/agent-mentions.spec.ts) | [Админ, 200, Escape × 1](SRCH1-routes.md). 23.12, `z0g0yh0WJSDecXscIxSJ3`, ru, agent_l1, телефон и компьютер. @ в ответе закрыт, в заметке есть выбор по роли с клавиатуры и касанием. После правок вокруг имени и восстановления черновика сохранён ID выбранного тёзки. Два отказа после блокировки, после возврата доступа одно уведомление ему. |
| [p107](<../../src/app/[locale]/(agent)/agent/tickets/new/page.tsx>) | `/ru/agent/tickets/new` | Админ | [srch1](../../tests/e2e/srch1.spec.ts) | А, agent_l1. IME, две вкладки, ответы после смены организации, 200 и 251, без автоматического выбора |

## 12. Контакты

Этап Г. Найти контакт по организации или обращению. Проверить область кампании, маски и подбор без запуска вызова.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p163](<../../src/app/[locale]/(agent)/agent/contacts/page.tsx>) | `/ru/agent/contacts` | Сотрудник | agent-palette | [Модуль выключен, 404](SRCH1-routes.md). Б, админ. У включённого модуля проверены ввод, GET, восстановление поля и сброс. Состав выдачи отдельно |

## 13. Регламенты и база знаний

Этап Е. Проверить номер или слова заголовка, область пространства, языковую цепочку и доступ к найденной записи.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p049](<../../src/app/[locale]/(agent)/agent/playbooks/page.tsx>) | `/ru/agent/playbooks` | Админ | [srch1](../../tests/e2e/srch1.spec.ts) | Б, agent_l1. Пункт памятки по запросу без ё, F3, ноль, сброс и фокус |
| [p082](<../../src/app/[locale]/(agent)/agent/solutions/page.tsx>) | `/ru/agent/solutions` | Админ | hdk-editor | [админ, 200, F3, ввод](SRCH1-routes.md). Состав выдачи отдельно |
| [p089](<../../src/app/[locale]/(agent)/agent/kb/page.tsx>) | `/ru/agent/kb` | Админ | kb-list | [админ, 200, F3, ввод, Escape × 1, GET с q](SRCH1-routes.md). Состав выдачи отдельно |
| [p096](<../../src/app/[locale]/(agent)/agent/kb/tasks/page.tsx>) | `/ru/agent/kb/tasks` | Админ | kb-tasks | [админ, 200, F3, ввод, Escape × 1, GET с q](SRCH1-routes.md). Состав выдачи отдельно |
| [p169](<../../src/app/[locale]/(agent)/agent/kb/read/page.tsx>) | `/ru/agent/kb/read` | Сотрудник | [hdk3-kb-read](../../tests/e2e/hdk3-kb-read.spec.ts) | Добавлена 25.12.2026. Обхода не было, проверка предстоит |
| [p170](<../../src/app/[locale]/(agent)/agent/kb/read/a/[ref]/page.tsx>) | `/ru/agent/kb/read/a/[ref]` | Сотрудник | [hdk3-kb-read](../../tests/e2e/hdk3-kb-read.spec.ts) | Добавлена 25.12.2026. Обхода не было, проверка предстоит |
| [p171](<../../src/app/[locale]/(agent)/agent/kb/read/b/[code]/page.tsx>) | `/ru/agent/kb/read/b/[code]` | Сотрудник | [hdk3-kb-read](../../tests/e2e/hdk3-kb-read.spec.ts) | Добавлена 25.12.2026. Обхода не было, проверка предстоит |
| [p172](<../../src/app/[locale]/(agent)/agent/kb/read/s/[ref]/page.tsx>) | `/ru/agent/kb/read/s/[ref]` | Сотрудник | [hdk3-kb-read](../../tests/e2e/hdk3-kb-read.spec.ts) | Добавлена 25.12.2026. Обхода не было, проверка предстоит |
| [p173](<../../src/app/[locale]/(agent)/agent/kb/read/search/page.tsx>) | `/ru/agent/kb/read/search` | Сотрудник | [hdk3-kb-read](../../tests/e2e/hdk3-kb-read.spec.ts) | Добавлена 25.12.2026. Обхода не было, проверка предстоит |
| [p174](<../../src/app/[locale]/(agent)/agent/kb/read/releases/page.tsx>) | `/ru/agent/kb/read/releases` | Сотрудник | По группе | Добавлена 25.12.2026. Обхода не было, проверка предстоит |
| [p175](<../../src/app/[locale]/(agent)/agent/kb/read/releases/[version]/page.tsx>) | `/ru/agent/kb/read/releases/[version]` | Сотрудник | По группе | Добавлена 25.12.2026. Обхода не было, проверка предстоит |
| [p176](<../../src/app/[locale]/(agent)/agent/kb/report/page.tsx>) | `/ru/agent/kb/report` | Сотрудник | По группе | Добавлена 25.12.2026. Обхода не было, проверка предстоит |

## 14. Редакторы и предпросмотр

Этап Е. В доступных окнах выбрать модуль, материал или блок. Проверить сохранение несохранённых правок, доступ к версии и отсутствие черновика в публичной выдаче.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p083](<../../src/app/[locale]/(agent)/agent/solutions/[number]/page.tsx>) | `/ru/agent/solutions/[number]` | Админ | [kb-reusable](../../tests/e2e/kb-reusable.spec.ts) | В, редактор. Выбор блока за 200 строками, перезагрузка с сохранением имени и ссылки, публикация в двух статьях |
| [p084](<../../src/app/[locale]/(agent)/agent/solutions/[number]/preview/page.tsx>) | `/ru/agent/solutions/[number]/preview` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p085](<../../src/app/[locale]/(agent)/agent/solutions/new/page.tsx>) | `/ru/agent/solutions/new` | Админ | По группе | [админ, перенаправление](SRCH1-routes.md). Форма не проверена |
| [p090](<../../src/app/[locale]/(agent)/agent/kb/new/page.tsx>) | `/ru/agent/kb/new` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p098](<../../src/app/[locale]/(agent)/agent/kb/review/[number]/page.tsx>) | `/ru/agent/kb/review/[number]` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |

## 15. Структура знаний

Этап Е. Найти пространство по названию и коду, блок и шаблон по имени. Проверить область вложенного выбора и возврат в редактор.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p086](<../../src/app/[locale]/(agent)/agent/kb/spaces/page.tsx>) | `/ru/agent/kb/spaces` | Админ | [srch1-lists](../../tests/e2e/srch1-lists.spec.ts) | А, agent_l2 с правом управления, закрытый код отсутствует, ноль без потери доступа |
| [p087](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/page.tsx>) | `/ru/agent/kb/spaces/[code]` | Админ | По группе | [админ, 200, Escape × 1](SRCH1-routes.md). Выбор ID отдельно |
| [p088](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/sections/[number]/page.tsx>) | `/ru/agent/kb/spaces/[code]/sections/[number]` | Админ | По группе | [админ, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p091](<../../src/app/[locale]/(agent)/agent/kb/blocks/page.tsx>) | `/ru/agent/kb/blocks` | Админ | [srch1-lists](../../tests/e2e/srch1-lists.spec.ts) | А, admin, поиск по переводу аудитории разделяет внутренние и клиентские блоки. В, дополнительно проверено закрытое пространство в сценарии p086 |
| [p092](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/page.tsx>) | `/ru/agent/kb/blocks/[id]` | Админ | По группе | [админ, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p094](<../../src/app/[locale]/(agent)/agent/kb/templates/page.tsx>) | `/ru/agent/kb/templates` | Админ | kb-templates | [админ, 200, F3, ввод](SRCH1-routes.md). Состав выдачи отдельно |
| [p095](<../../src/app/[locale]/(agent)/agent/kb/templates/[id]/page.tsx>) | `/ru/agent/kb/templates/[id]` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p177](<../../src/app/[locale]/(agent)/agent/kb/spaces/new/page.tsx>) | `/ru/agent/kb/spaces/new` | Админ | По группе | Добавлена 25.12.2026. Обхода не было, проверка предстоит |
| [p178](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/api/page.tsx>) | `/ru/agent/kb/spaces/[code]/api` | Админ | По группе | Добавлена 25.12.2026. Обхода не было, проверка предстоит |
| [p179](<../../src/app/[locale]/(agent)/agent/kb/tags/page.tsx>) | `/ru/agent/kb/tags` | Админ | [hdk3-reader](../../tests/e2e/hdk3-reader.spec.ts) | Добавлена 25.12.2026. Обхода не было, проверка предстоит |
| [p180](<../../src/app/[locale]/(agent)/agent/kb/redirects/page.tsx>) | `/ru/agent/kb/redirects` | Админ | [hdk3-redirects](../../tests/e2e/hdk3-redirects.spec.ts) | Добавлена 25.12.2026. Обхода не было, проверка предстоит |

## 16. Медиа

Этап Г. Найти 201-й файл в списке и в окне вставки. Сверить права на файл и результат вставки.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p093](<../../src/app/[locale]/(agent)/agent/kb/media/page.tsx>) | `/ru/agent/kb/media` | Админ | kb-media | [админ, 200, F3, ввод, GET с q](SRCH1-routes.md). Состав выдачи отдельно |

## 17. Проверки знаний

Этап Е. Найти запись при действующем статусе и языке. Проверить вариант термина и нулевой результат, затем снять отбор.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p097](<../../src/app/[locale]/(agent)/agent/kb/comments/page.tsx>) | `/ru/agent/kb/comments` | Админ | kb-comments | [админ, 200, F3, ввод](SRCH1-routes.md). Состав выдачи отдельно |
| [p099](<../../src/app/[locale]/(agent)/agent/kb/gaps/page.tsx>) | `/ru/agent/kb/gaps` | Админ | kb-gaps | [админ, 200, F3, ввод](SRCH1-routes.md). Состав выдачи отдельно |
| [p100](<../../src/app/[locale]/(agent)/agent/kb/translations/page.tsx>) | `/ru/agent/kb/translations` | Админ | kb-translation-lists | [админ, 200, F3, ввод](SRCH1-routes.md). Состав выдачи отдельно |
| [p101](<../../src/app/[locale]/(agent)/agent/kb/glossary/page.tsx>) | `/ru/agent/kb/glossary` | Админ | [srch1-lists](../../tests/e2e/srch1-lists.spec.ts) | А, admin, разрешённое и запрещённое написания возвращают нужный термин |
| [p102](<../../src/app/[locale]/(agent)/agent/kb/links/page.tsx>) | `/ru/agent/kb/links` | Админ | kb-link-check | [админ, 200, F3, ввод](SRCH1-routes.md). Состав выдачи отдельно |
| [p103](<../../src/app/[locale]/(agent)/agent/kb/attention/page.tsx>) | `/ru/agent/kb/attention` | Админ | kb-attention | [админ, 200, F3, ввод](SRCH1-routes.md). Состав выдачи отдельно |
| [p104](<../../src/app/[locale]/(agent)/agent/kb/imports/page.tsx>) | `/ru/agent/kb/imports` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |

## 18. Настройки разделов

Этап Е. Проверить навигацию по подписи, вложенный справочник, поиск по текущему тексту словаря и сохранение выделения без отправки формы.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p053](<../../src/app/[locale]/(agent)/agent/settings/page.tsx>) | `/ru/agent/settings` | Админ | u1-sections | [админ, 200, F3, ввод, GET с q](SRCH1-routes.md). Состав выдачи отдельно |
| [p055](<../../src/app/[locale]/(agent)/agent/settings/knowledge/page.tsx>) | `/ru/agent/settings/knowledge` | Админ | По группе | [админ, 200](SRCH1-routes.md) в прошлом обходе. После обновления повторить проверку поиска решений, фильтров и поиска по доменам из [реестра](SRCH1-fields.md) |
| [p056](<../../src/app/[locale]/(agent)/agent/settings/search/page.tsx>) | `/ru/agent/settings/search` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p057](<../../src/app/[locale]/(agent)/agent/settings/hrm/page.tsx>) | `/ru/agent/settings/hrm` | Админ | По группе | [админ, 200](SRCH1-routes.md). Прежний обход без поля. Сейчас проверить find до подсчётов и вкладок, имя, роль, буквальные email и employeeId, ноль и сброс |
| [p058](<../../src/app/[locale]/(agent)/agent/settings/ai/page.tsx>) | `/ru/agent/settings/ai` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p064](<../../src/app/[locale]/(agent)/agent/settings/mail/page.tsx>) | `/ru/agent/settings/mail` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p065](<../../src/app/[locale]/(agent)/agent/settings/channels/page.tsx>) | `/ru/agent/settings/channels` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p073](<../../src/app/[locale]/(agent)/agent/settings/sla/page.tsx>) | `/ru/agent/settings/sla` | Админ | По группе | [админ, 200, Escape × 1](SRCH1-routes.md). Проверить timeZone в новом WeekEditor, ID и местные параметры календаря |

## 19. Аудит и почтовая очередь

Этап Е. Искать по разрешённым точным реквизитам. Соседний ID и похожий адрес не должны учитываться как исправление. Проверить запрет для ограниченной роли.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p054](<../../src/app/[locale]/(agent)/agent/settings/audit/page.tsx>) | `/ru/agent/settings/audit` | Админ | [srch1-lists](../../tests/e2e/srch1-lists.spec.ts) | А, admin, точный ID, сохранены тип объекта и ввод после возврата. F3 дополнительно на Б |
| [p066](<../../src/app/[locale]/(agent)/agent/settings/mail/queue/page.tsx>) | `/ru/agent/settings/mail/queue` | Админ | [srch1-lists](../../tests/e2e/srch1-lists.spec.ts) | А, admin, разные адреса, исключено тело письма, сохранён шаблон |

## 20. Справочники настроек

Этап Е. Отобрать наименования и разрешённые коды. Подтвердить, что значения секретов, ключей и скрытых адресов не влияют на выдачу.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p059](<../../src/app/[locale]/(agent)/agent/settings/agents/page.tsx>) | `/ru/agent/settings/agents` | Админ | [srch1-lists](../../tests/e2e/srch1-lists.spec.ts) | А, admin, найдена запись по имени, служебный IP не участвует |
| [p061](<../../src/app/[locale]/(agent)/agent/settings/macros/page.tsx>) | `/ru/agent/settings/macros` | Админ | macros | [админ, 200, F3, ввод](SRCH1-routes.md). Состав выдачи отдельно |
| [p067](<../../src/app/[locale]/(agent)/agent/settings/rules/page.tsx>) | `/ru/agent/settings/rules` | Админ | [srch1-lists](../../tests/e2e/srch1-lists.spec.ts) | А, admin, совпадение по названию и сообщение об отсутствии совпадений |
| [p070](<../../src/app/[locale]/(agent)/agent/settings/servers/page.tsx>) | `/ru/agent/settings/servers` | Админ | [srch1-lists](../../tests/e2e/srch1-lists.spec.ts) | А, admin, код без исправления опечатки, скрытый ID исключён |
| [p074](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx>) | `/ru/agent/settings/staff` | Админ | [srch1-lists](../../tests/e2e/srch1-lists.spec.ts) | А, admin, перевод роли различает первую и вторую линии |
| [p075](<../../src/app/[locale]/(agent)/agent/settings/tags/page.tsx>) | `/ru/agent/settings/tags` | Админ | [srch1-lists](../../tests/e2e/srch1-lists.spec.ts) | А, admin, название тега, Escape в подтверждении удаления, обе записи сохранены |
| [p076](<../../src/app/[locale]/(agent)/agent/settings/templates/page.tsx>) | `/ru/agent/settings/templates` | Админ | templates | [админ, 200, F3, ввод, GET с q](SRCH1-routes.md). Состав выдачи отдельно |
| [p079](<../../src/app/[locale]/(agent)/agent/settings/webhooks/page.tsx>) | `/ru/agent/settings/webhooks` | Админ | [srch1-lists](../../tests/e2e/srch1-lists.spec.ts) | А, admin, перевод события и код, без отправки |
| [p183](<../../src/app/[locale]/(agent)/agent/settings/modules/page.tsx>) | `/ru/agent/settings/modules` | Админ | [settings-modules](../../tests/e2e/settings-modules.spec.ts) | Добавлена 25.12.2026. Обхода не было, проверка предстоит |

## 21. Формы настроек

Этап Е. Проверить подбор одиночного и множественного значения там, где он есть. После фильтра и отмены сравнить ID, фокус и несохранённые значения.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p060](<../../src/app/[locale]/(agent)/agent/settings/agents/[id]/page.tsx>) | `/ru/agent/settings/agents/[id]` | Админ | По группе | [админ, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p062](<../../src/app/[locale]/(agent)/agent/settings/macros/[macroId]/page.tsx>) | `/ru/agent/settings/macros/[macroId]` | Админ | По группе | [админ, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p063](<../../src/app/[locale]/(agent)/agent/settings/macros/new/page.tsx>) | `/ru/agent/settings/macros/new` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p068](<../../src/app/[locale]/(agent)/agent/settings/rules/[ruleId]/page.tsx>) | `/ru/agent/settings/rules/[ruleId]` | Админ | По группе | [админ, 200, Escape × 2](SRCH1-routes.md). Выбор ID отдельно |
| [p069](<../../src/app/[locale]/(agent)/agent/settings/rules/new/page.tsx>) | `/ru/agent/settings/rules/new` | Админ | По группе | [админ, 200, Escape × 1](SRCH1-routes.md). Выбор ID отдельно |
| [p071](<../../src/app/[locale]/(agent)/agent/settings/servers/[code]/page.tsx>) | `/ru/agent/settings/servers/[code]` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p072](<../../src/app/[locale]/(agent)/agent/settings/servers/new/page.tsx>) | `/ru/agent/settings/servers/new` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p077](<../../src/app/[locale]/(agent)/agent/settings/templates/[templateId]/page.tsx>) | `/ru/agent/settings/templates/[templateId]` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p078](<../../src/app/[locale]/(agent)/agent/settings/templates/new/page.tsx>) | `/ru/agent/settings/templates/new` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p080](<../../src/app/[locale]/(agent)/agent/settings/webhooks/[endpointId]/page.tsx>) | `/ru/agent/settings/webhooks/[endpointId]` | Админ | По группе | [админ, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p081](<../../src/app/[locale]/(agent)/agent/settings/webhooks/new/page.tsx>) | `/ru/agent/settings/webhooks/new` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p181](<../../src/app/[locale]/(agent)/agent/settings/functions/page.tsx>) | `/ru/agent/settings/functions` | Админ | [hdc-functions](../../tests/e2e/hdc-functions.spec.ts) | Добавлена 25.12.2026. Обхода не было, проверка предстоит |
| [p182](<../../src/app/[locale]/(agent)/agent/settings/system/page.tsx>) | `/ru/agent/settings/system` | Админ | По группе | Добавлена 25.12.2026. Обхода не было, проверка предстоит |
| [p184](<../../src/app/[locale]/(agent)/agent/settings/modules/new/page.tsx>) | `/ru/agent/settings/modules/new` | Админ | [settings-modules](../../tests/e2e/settings-modules.spec.ts) | Добавлена 25.12.2026. Обхода не было, проверка предстоит |
| [p185](<../../src/app/[locale]/(agent)/agent/settings/modules/import/page.tsx>) | `/ru/agent/settings/modules/import` | Админ | [settings-modules](../../tests/e2e/settings-modules.spec.ts) | Добавлена 25.12.2026. Обхода не было, проверка предстоит |
| [p186](<../../src/app/[locale]/(agent)/agent/settings/modules/[moduleId]/page.tsx>) | `/ru/agent/settings/modules/[moduleId]` | Админ | [settings-modules](../../tests/e2e/settings-modules.spec.ts) | Добавлена 25.12.2026. Обхода не было, проверка предстоит |

## 22. Отчёты

Этап Е. Проверить период, доступные фильтры и возврат из детализации. Отбор строк детализации не должен менять сводный показатель.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p012](<../../src/app/[locale]/(agent)/agent/metrics/page.tsx>) | `/ru/agent/metrics` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p013](<../../src/app/[locale]/(agent)/agent/metrics/pilot/page.tsx>) | `/ru/agent/metrics/pilot` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p014](<../../src/app/[locale]/(agent)/agent/metrics/lines/page.tsx>) | `/ru/agent/metrics/lines` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p015](<../../src/app/[locale]/(agent)/agent/metrics/staff/page.tsx>) | `/ru/agent/metrics/staff` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p016](<../../src/app/[locale]/(agent)/agent/metrics/trend/page.tsx>) | `/ru/agent/metrics/trend` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p017](<../../src/app/[locale]/(agent)/agent/metrics/channels/page.tsx>) | `/ru/agent/metrics/channels` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p018](<../../src/app/[locale]/(agent)/agent/metrics/ai/page.tsx>) | `/ru/agent/metrics/ai` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p019](<../../src/app/[locale]/(agent)/agent/metrics/nps/page.tsx>) | `/ru/agent/metrics/nps` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p020](<../../src/app/[locale]/(agent)/agent/metrics/quality/page.tsx>) | `/ru/agent/metrics/quality` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p021](<../../src/app/[locale]/(agent)/agent/metrics/quality/review/page.tsx>) | `/ru/agent/metrics/quality/review` | Админ | По группе | [админ, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p024](<../../src/app/[locale]/(agent)/agent/metrics/clients/page.tsx>) | `/ru/agent/metrics/clients` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p025](<../../src/app/[locale]/(agent)/agent/metrics/knowledge/page.tsx>) | `/ru/agent/metrics/knowledge` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p164](<../../src/app/[locale]/(agent)/agent/metrics/api/page.tsx>) | `/ru/agent/metrics/api` | Руководитель | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p165](<../../src/app/[locale]/(agent)/agent/metrics/documents/page.tsx>) | `/ru/agent/metrics/documents` | Руководитель | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p166](<../../src/app/[locale]/(agent)/agent/metrics/releases/page.tsx>) | `/ru/agent/metrics/releases` | Руководитель | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |

## 23. Релизы

Этап Ж. Найти версию и опубликованный заголовок. Сверить применимость публикации для пользователя и возврат к списку.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p001](<../../src/app/[locale]/(public)/releases/page.tsx>) | `/ru/releases` | Гость | release-desk | [гость, 200, ввод](SRCH1-routes.md). Состав выдачи отдельно |
| [p002](<../../src/app/[locale]/(public)/releases/[version]/page.tsx>) | `/ru/releases/[version]` | Гость | По группе | [гость, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p003](<../../src/app/[locale]/(portal)/help/releases/page.tsx>) | `/ru/help/releases` | Клиент | release-desk | [клиент, 200, ввод](SRCH1-routes.md). Состав выдачи отдельно |
| [p004](<../../src/app/[locale]/(portal)/help/releases/[version]/page.tsx>) | `/ru/help/releases/[version]` | Клиент | По группе | [клиент, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p005](<../../src/app/[locale]/(embed)/embed/whats-new/page.tsx>) | `/ru/embed/whats-new` | Гость | По группе | [гость, 200](SRCH1-routes.md). Видимого поля не обнаружено |

## 24. Форма клиента

Этап Ж. Набрать описание и выбрать модуль. Проверить до трёх предложений, запоздалый ответ, смену контекста и сохранение текста.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p120](<../../src/app/[locale]/(embed)/embed/report/page.tsx>) | `/ru/embed/report` | Гость | По группе | [гость, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p127](<../../src/app/[locale]/(embed)/m/report/page.tsx>) | `/ru/m/report` | Гость | По группе | [гость, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p131](<../../src/app/[locale]/(portal)/(home)/page.tsx>) | `/ru` | Клиент | По группе | [клиент, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p151](<../../src/app/[locale]/(portal)/tickets/new/page.tsx>) | `/ru/tickets/new` | Клиент | По группе | [клиент, 200](SRCH1-routes.md). Видимого поля не обнаружено |

## 25. Справка

Этап Ж. Проверить подсказки и полный поиск. Сравнить один запрос у гостя, клиента и в виджете. Не должны появляться черновики и закрытые материалы.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p121](<../../src/app/[locale]/(embed)/embed/help/page.tsx>) | `/ru/embed/help` | Гость | kb-search-ui | [Прямой вход](SRCH1-routes.md). Б, сессия виджета. Статья клиента найдена и открыта в справке |
| [p122](<../../src/app/[locale]/(public)/embed/site-search/page.tsx>) | `/ru/embed/site-search` | Гость | kb-search-ui | [гость, 200, ввод](SRCH1-routes.md). Состав выдачи отдельно |
| [p132](<../../src/app/[locale]/(portal)/help/(home)/page.tsx>) | `/ru/help` | Клиент | По группе | [клиент, 200, GET с q](SRCH1-routes.md). Ввод отдельно |
| [p133](<../../src/app/[locale]/(portal)/help/s/[ref]/page.tsx>) | `/ru/help/s/[ref]` | Клиент | По группе | [клиент, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p134](<../../src/app/[locale]/(portal)/help/a/[ref]/page.tsx>) | `/ru/help/a/[ref]` | Клиент | По группе | [клиент, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p136](<../../src/app/[locale]/(portal)/help/search/page.tsx>) | `/ru/help/search` | Клиент | kb-search-route | [клиент, 200, ввод, GET с q](SRCH1-routes.md). Состав выдачи отдельно |
| [p153](<../../src/app/[locale]/(public)/kb/page.tsx>) | `/ru/kb` | Гость | По группе | [гость, 200](SRCH1-routes.md). Ввод отдельно |
| [p154](<../../src/app/[locale]/(public)/kb/s/[ref]/page.tsx>) | `/ru/kb/s/[ref]` | Гость | По группе | [гость, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p155](<../../src/app/[locale]/(public)/kb/a/[ref]/page.tsx>) | `/ru/kb/a/[ref]` | Гость | По группе | [гость, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p157](<../../src/app/[locale]/(public)/kb/search/page.tsx>) | `/ru/kb/search` | Гость | kb-search-isolation | [гость, 200, ввод](SRCH1-routes.md). Состав выдачи отдельно |

## 26. Чаты клиента

Этап Ж. Найти видимую реплику и перейти к следующей. Загрузить более раннюю историю и повторить. Чужой диалог отсутствует.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p123](<../../src/app/[locale]/(public)/embed/site-chat/page.tsx>) | `/ru/embed/site-chat` | Гость | По группе | [гость, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p124](<../../src/app/[locale]/(embed)/embed/chat/page.tsx>) | `/ru/embed/chat` | Гость | По группе | [гость, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p148](<../../src/app/[locale]/(portal)/chat/page.tsx>) | `/ru/chat` | Клиент | По группе | [клиент, 200](SRCH1-routes.md). Видимого поля не обнаружено |

## 27. Обращения клиента

Этап Ж. Найти номер и текст в пределах своей области. Проверить фильтры, возврат, поиск только по раскрытой переписке и смену токена виджета.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p125](<../../src/app/[locale]/(embed)/embed/tickets/page.tsx>) | `/ru/embed/tickets` | Гость | embed-tickets, widget-tickets | [Прямой вход](SRCH1-routes.md). Б, сессия виджета. Обращение по заголовку и номеру, пустой результат и сброс |
| [p126](<../../src/app/[locale]/(embed)/embed/tickets/[number]/page.tsx>) | `/ru/embed/tickets/[number]` | Гость | По группе | [гость, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p149](<../../src/app/[locale]/(portal)/tickets/(list)/page.tsx>) | `/ru/tickets` | Клиент | search-client | [клиент, 200, ввод, GET с q](SRCH1-routes.md). Состав выдачи отдельно |
| [p150](<../../src/app/[locale]/(portal)/tickets/[number]/page.tsx>) | `/ru/tickets/[number]` | Клиент | По группе | [клиент, 200](SRCH1-routes.md). Видимого поля не обнаружено |

## 28. Профиль и организация

Этап Ж. Отобрать разрешённых участников или доступные организации. После смены контекста проверить сброс чужих значений.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p129](<../../src/app/[locale]/(gate)/select-organization/page.tsx>) | `/ru/select-organization` | Клиент | По группе | [клиент, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p144](<../../src/app/[locale]/(portal)/org/page.tsx>) | `/ru/org` | Клиент | member-desk | [Клиент без права, 404](SRCH1-routes.md). Б, директор. Поиск участника, ноль и сброс по списку своей организации |
| [p147](<../../src/app/[locale]/(portal)/settings/page.tsx>) | `/ru/settings` | Клиент | По группе | [клиент, 200](SRCH1-routes.md). Видимого поля не обнаружено |

## 29. Идеи клиента

Этап Ж. Найти публикацию, проверить подбор похожих при вводе, исключить скрытые идеи и проверить возврат к циклу.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p137](<../../src/app/[locale]/(portal)/ideas/page.tsx>) | `/ru/ideas` | Клиент | [srch1-lists](../../tests/e2e/srch1-lists.spec.ts) | А, Клиент, 20 строк и следующая порция, возврат и вкладка new, чужая идея на проверке исключена |
| [p138](<../../src/app/[locale]/(portal)/ideas/[number]/page.tsx>) | `/ru/ideas/[number]` | Клиент | По группе | [клиент, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p139](<../../src/app/[locale]/(portal)/ideas/[number]/edit/page.tsx>) | `/ru/ideas/[number]/edit` | Клиент | По группе | [клиент, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p140](<../../src/app/[locale]/(portal)/ideas/cycles/page.tsx>) | `/ru/ideas/cycles` | Клиент | По группе | [клиент, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p141](<../../src/app/[locale]/(portal)/ideas/new/page.tsx>) | `/ru/ideas/new` | Клиент | По группе | [клиент, 200](SRCH1-routes.md). Видимого поля не обнаружено |

## 30. Сообщения и проблемы клиента

Этап Ж. Отобрать разрешённую запись, открыть и вернуться. Проверить видимость, прочтение и отсутствие служебного текста.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p142](<../../src/app/[locale]/(portal)/notifications/page.tsx>) | `/ru/notifications` | Клиент | notifications | [клиент, 200, ввод](SRCH1-routes.md). Состав выдачи отдельно |
| [p143](<../../src/app/[locale]/(portal)/notifications/[id]/page.tsx>) | `/ru/notifications/[id]` | Клиент | По группе | [клиент, перенаправление](SRCH1-routes.md). Форма не проверена |
| [p145](<../../src/app/[locale]/(portal)/announcements/page.tsx>) | `/ru/announcements` | Клиент | hdp-announcements | [клиент, 200, ввод](SRCH1-routes.md). Состав выдачи отдельно |
| [p146](<../../src/app/[locale]/(portal)/problems/page.tsx>) | `/ru/problems` | Клиент | hdp-problems-access | [клиент, 200, ввод](SRCH1-routes.md). Состав выдачи отдельно |

## 31. Витрины разработки

Этап В. Проверить общие элементы в двух темах, длинные переводы, клавиатуру, загрузку, отсутствие результата и отказ.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p117](<../../src/app/[locale]/(dev)/dev/editor/page.tsx>) | `/ru/dev/editor` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p118](<../../src/app/[locale]/(dev)/dev/ui/page.tsx>) | `/ru/dev/ui` | Админ | [srch1](../../tests/e2e/srch1.spec.ts) | А, витрина. Ввод, Enter, Escape и касание, возврат фокуса и ID, синтетическая 2001-я опция |

## 32. Одиночные документы и служебные страницы

Этап А. Проверить применимые общие элементы. Если самостоятельного списка нет, записать причину исключения и доступный путь к поиску при наличии.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p007](<../../src/app/[locale]/(agent)/agent/account/page.tsx>) | `/ru/agent/account` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p008](<../../src/app/[locale]/(agent)/agent/[...rest]/page.tsx>) | `/ru/agent/[...rest]` | Админ | По группе | [админ, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p031](<../../src/app/[locale]/(agent)/agent/calls/voice/[attachmentId]/page.tsx>) | `/ru/agent/calls/voice/[attachmentId]` | Админ | По группе | [админ, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p119](<../../src/app/[locale]/(dev)/dev/error/page.tsx>) | `/ru/dev/error` | Админ | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p135](<../../src/app/[locale]/(portal)/help/a/[ref]/print/page.tsx>) | `/ru/help/a/[ref]/print` | Клиент | По группе | [клиент, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p152](<../../src/app/[locale]/(public)/legal/privacy/page.tsx>) | `/ru/legal/privacy` | Гость | По группе | [гость, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p156](<../../src/app/[locale]/(public)/kb/a/[ref]/print/page.tsx>) | `/ru/kb/a/[ref]/print` | Гость | По группе | [гость, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p158](<../../src/app/[locale]/(public)/kb/[...rest]/page.tsx>) | `/ru/kb/[...rest]` | Гость | По группе | [гость, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p159](<../../src/app/[locale]/[...rest]/page.tsx>) | `/ru/[...rest]` | Гость | По группе | [гость, ожидаемый 404](SRCH1-routes.md). Форма не проверена |
| [p168](<../../src/app/[locale]/(dev)/games/page.tsx>) | `/ru/games` | Разработка | По группе | [админ, 200](SRCH1-routes.md). Видимого поля не обнаружено |

## 33. Вход и приглашения

Этап А. Сохранить проверки адреса и кода. Гость не получает подсказок пользователей и организаций. Для исключения зафиксировать отсутствие доступного справочника.

| Код | Путь | Начальная роль | Связанный тест | Результат и подтверждение |
|---|---|---|---|---|
| [p108](<../../src/app/[locale]/(auth)/confirm-email/page.tsx>) | `/ru/confirm-email` | Гость | По группе | [гость, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p109](<../../src/app/[locale]/(auth)/invite/page.tsx>) | `/ru/invite` | Гость | По группе | [гость, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p110](<../../src/app/[locale]/(auth)/login/page.tsx>) | `/ru/login` | Гость | По группе | [гость, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p111](<../../src/app/[locale]/(auth)/login/link/page.tsx>) | `/ru/login/link` | Гость | По группе | [гость, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p112](<../../src/app/[locale]/(auth)/login/tg/page.tsx>) | `/ru/login/tg` | Гость | По группе | [гость, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p113](<../../src/app/[locale]/(auth)/rate/page.tsx>) | `/ru/rate` | Гость | По группе | [гость, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p114](<../../src/app/[locale]/(auth)/ai-answer/page.tsx>) | `/ru/ai-answer` | Гость | По группе | [гость, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p115](<../../src/app/[locale]/(auth)/staff/login/page.tsx>) | `/ru/staff/login` | Гость | По группе | [гость, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p116](<../../src/app/[locale]/(auth)/staff/setup/page.tsx>) | `/ru/staff/setup` | Гость | По группе | [гость, 200](SRCH1-routes.md). Видимого поля не обнаружено |
| [p128](<../../src/app/[locale]/(gate)/no-organization/page.tsx>) | `/ru/no-organization` | Клиент | По группе | [клиент, перенаправление](SRCH1-routes.md). Форма не проверена |
| [p130](<../../src/app/[locale]/(gate)/welcome/page.tsx>) | `/ru/welcome` | Клиент | По группе | [клиент, перенаправление](SRCH1-routes.md). Форма не проверена |

## Входы без отдельной страницы

Проверки учитываются отдельно от 168 страниц. 23.12.2026, локальная main, изолированные данные, тестовые токены и имитаторы. Браузерные сценарии выполнены в Chromium на сборке `z0g0yh0WJSDecXscIxSJ3`, повторная проверка виджета на `NArdEZtDD0WIR_ewVDTzT`, ru, компьютер и телефон. Внешних отправок нет.

| Вход | Контрольный сценарий | Результат и подтверждение |
|---|---|---|
| HTTP API | Проверить сессию и продолжение палитры | `POST /api/agent/palette`, сотрудник получает разрешённые карточки. [Без входа 401, другой источник 403](../../tests/integration/agent-palette.test.ts). [Чужой ID или смена роли 400](../../tests/unit/agent-palette-api.test.ts), справочник не вызван. При отказе тело `{}`, `private, no-store`. |
| Серверное действие | Запретить выбор после загрузки черновика | `staffMessageAction` вызывает `postStaffMessage` от сотрудника, сверяет ID с действующим справочником. [Два отказа](../../tests/integration/isolation/mention-drafts.test.ts) не меняют сообщения, упоминания, уведомления, очередь и черновик. [Ручные и групповые упоминания](../../tests/integration/agent-messages.test.ts) действуют только в заметке. [Запись в недоступную линию запрещена](../../tests/integration/hdt-sales-line.test.ts). |
| Виджет по токену | Сменить организацию во время запроса и отозвать доступ | `GET /api/embed/tickets`, клиент из Bearer, только свои обращения в организации токена. [Границы доступа](../../tests/integration/embed-tickets.test.ts), [срок и членство](../../tests/integration/embed-session.test.ts). [Список и курсор сбрасываются](../../tests/e2e/widget-tickets.spec.ts) при смене области. Во время мобильного обмена прежний экран скрыт. По истечении срока исчезают список и превью, 401 и помеченный сервером отказ в доступе к сессии скрывают прежние данные. Проверены поиск по справке, запрос ссылки на загрузку и открытие потока чата. При локальном 403 конкретной операции действующая сессия сохраняется. [После 401 повтор один, только в той же области](../../tests/unit/widget-session-renewal.test.ts). Счётчик выпусков у хозяина изменился с 2 на 0 и после продления на 5 без перехода. При смене организации на телефоне и компьютере число 7 сменилось на 3. |
| Telegram | Проверить владельца и организацию, исключить внутреннюю заметку | `processInbound` под системой, `suggestForClient` от [опознанного клиента](../../tests/integration/telegram-dialog.test.ts). [Сотрудник выбирает клиента явно](../../tests/integration/telegram-forward.test.ts). При перепривязке или смене роли нельзя продолжить поиск или создать обращение по прежней кнопке. При отвязке, отключении, смене роли или отсутствии исходного адресата очередь пропускает выбор, подтверждения создания для клиента и гостя и подсказку решения. Для `channel_reply` проверены [отвязка и подмена ответа заметкой](../../tests/integration/channels-replies-owner.test.ts), отправок нет. [В группе сверяется организация](../../tests/integration/telegram-groups.test.ts). |
| Почта | Проверить ветку и получателя | `handleEmailWebhook`, затем `intakeEmail` под системой. Ветка определяется по точным данным [письма и участника](../../tests/integration/email-reply.test.ts), без поиска по именам. Чужой отправитель не публикует ответ. [Гостю только номер](../../tests/integration/email-new-ticket.test.ts). [Ответ помощника получает автор](../../tests/integration/hdt-ai-link.test.ts). [Отключённый после упоминания сотрудник](../../tests/integration/staff-notify.test.ts) письма не получает. |
| Помощник | Сверить аудиторию и источники | `runFirstLine` под системой вызывает `searchSolutions` от клиента. [Выбор вне набора и внутреннее решение отклонены](../../tests/integration/hda-first-line.test.ts). После ожидания модели проверяется действующая публикация. Перед доставкой письма, [ответа и кнопок уточнения](../../tests/integration/telegram-dialog.test.ts) очередь сверяет текст с доступной автору копией. В справке `handleKbAnswerRequest` от гостя или клиента, [закрытые блоки](../../tests/integration/kb-answer-public.test.ts) и [снятая публикация](../../tests/integration/kb-answer.test.ts) исключены. |
| MCP | Ограничить область и отозвать токен | `POST /api/mcp`, `runAgentTool` от агента. [Поиск возвращает только разрешённые записи](../../tests/integration/hda-agent-read-tools.test.ts), решения без черновиков. [Токен одного обращения](../../tests/integration/hda-agent-run-token.test.ts) не даёт общего поиска, чужое обращение недоступно, после отзыва со следующего запроса 401. |
| Фоновые задачи | Сузить аудиторию во время обновления индекса | `runIndexJob`, `runSearchSync` под системой. [Архив удаляет части, сужение аудитории действует до задачи](../../tests/integration/kb-index-parts.test.ts). [При устаревшем индексе](../../tests/integration/kb-search-isolation.test.ts) клиент не видит статью, подсказку и текст по старой ссылке, сотрудник сохраняет доступ. Переключение коллекции, сверка и откат входят в пункт 8. |

До сохранения проверены блокировка адресата заметки и закрытие публикации во время ожидания модели. После постановки в очередь проверены отключение сотрудника, смена роли, отвязка Telegram, отзыв членства и закрытие публикации перед доставкой. Для подтверждённого клиента недоступную подсказку заменяет вопрос о влиянии без названия и ссылки. Границей проверки служит вызов имитатора доставки.
