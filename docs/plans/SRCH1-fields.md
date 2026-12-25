# SRCH1. Поля поиска, выбора и границы списков

25.12.2026. Приложение к [листу приёмки](SRCH1-acceptance.md). Сопоставлены 186 кодов, адресов и файлов с [реестром](../design/hub-screens.md), пересобранным командой `node scripts/docs/hub-screens.mjs`. Отдельно учтены 447 мест с формами и 73 мест с диалогами, подтверждениями и панелями. Одна форма может находиться в диалоге. Номера Ф и Д относятся к разным разделам реестра. В строках страниц указаны диапазоны по импортам. Условные компоненты и разделяемые файлы могут дать лишние связи.

**Как читать результат.** Ниже приведены результаты проверки кода. Тесты, роли прогона, сборка и ограничения приведены в [листе приёмки](SRCH1-acceptance.md) и [обходе маршрутов](SRCH1-routes.md). Привязка по импорту, разбор поля или успешное открытие адреса не подтверждают ввод и отправку из каждой ветки. Если указан экран без отдельного списка, его команды, выбор и подключаемые компоненты проверяются отдельно. Для входов без страницы действует пункт 7 плана.

**Доступ.** С означает сотрудника после requireStaffActor, А только admin, Л одну из ролей agent_l1, agent_l2, care, admin, sales, З одну из agent_l2, care, admin. К означает клиентскую сессию, В встроенную сессию, Г публичный вход, Д в столбце доступа витрину разработки. Дополнительные ограничения в строке страницы и проверка действия на сервере обязательны. В таблицах компонентов перечислены группы исходных страниц, без расширения их прав.

**Профили.** text и «текст» применяют словесный поиск. name и «имя» допускают подбор созвучий при включённой функции. literal оставляет исходное написание без исправлений. Часть точных полей использует равенство, часть ищет подстроку. long не запускает дорогую проверку опечатки длинного текста. Локальный отбор относится только к переданному набору. При отсутствии подтверждения полноты загрузки или позиции LIMIT это остаётся открытой проверкой.

## Страницы

**Проверка границы первых 13 списков.** По исходникам до отсечения применяются условия p051 (thanksRowsTx), p054 (аудит), p066 (outboxPageTx), p091 (blocksTx) и p137 (boardTx). У справочников p059 (listAgentTokens), p067 (listRulesTx), p070 (readServers), p074 (readStaffList и readPendingStaffInvitations), p075 (listTagsTx), p079 (listWebhooksTx), p086 (spacesTx), p101 (glossaryTermsTx) нет LIMIT до локального отбора по указанным полям. Это результат чтения кода. Объёмы, подтверждённые на данных, приведены в отдельных тестах.

Ссылки в первом столбце открывают реализацию. Поиск значений в служебных полях, редактирование текстов, подтверждения решений и изменения статусов без выбора записи не относятся к свободному поиску. Параметры скрытого ввода сохраняют контекст.

| Код | Доступ | Связанные места | Поле, источник, порядок отбора или назначение экрана |
|---|---|---|---|
| [p001](<../../src/app/[locale]/(public)/releases/page.tsx>) | Г | Ф432 | publicReleases → releaseListTx по опубликованным версиям → SearchField find, filterList text по version, title, intro. Выдача без общей пагинации. |
| [p002](<../../src/app/[locale]/(public)/releases/[version]/page.tsx>) | Г | Нет | load → publicRelease(version), ReleaseContent и ссылки. Самостоятельного поля списка нет. |
| [p003](<../../src/app/[locale]/(portal)/help/releases/page.tsx>) | К | Ф397,432 | clientReleases → releaseListTx → filterList text по version, title, intro. SearchField find, SubscribeForm и персональный ReleaseList. |
| [p004](<../../src/app/[locale]/(portal)/help/releases/[version]/page.tsx>) | К | Нет | Проверка PRODUCT_VERSION_PATTERN, clientReleasePreview и ReadReceipt. Поля отбора нет. |
| [p005](<../../src/app/[locale]/(embed)/embed/whats-new/page.tsx>) | В | Нет | WidgetFrame → src/ui/widget/WhatsNewView.tsx получает /api/embed/whats-new. Ветка list.items.map открывает версию, отдельного ввода поиска нет. |
| [p006](<../../src/app/[locale]/(agent)/agent/page.tsx>) | С | Нет | queueSidebar и listQueue mine/new сортируют по SLA, карточки ограничены DUE_ROWS. Поиск из общей CommandPalette. |
| [p007](<../../src/app/[locale]/(agent)/agent/account/page.tsx>) | С | Ф1-2,427,429,433,435-436 Д70,72 | AccountPage показывает PasswordForm, уведомления, StaffAwayForm и SessionsList с подтверждением. Списка поиска людей нет. |
| [p008](<../../src/app/[locale]/(agent)/agent/[...rest]/page.tsx>) | С | Нет | requireStaffActor → notFound для неизвестного адреса сотрудника. Нет списка. |
| [p009](<../../src/app/[locale]/(agent)/agent/ideas/page.tsx>) | С | Ф82,432 Д71 | #ideas-q, org, module, order, status → staffIdeaList. hdi/core/staff.ts отбирает заголовок до STAFF_PAGE+1. Модерация и pendingComments идут без q. |
| [p010](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx>) | С | Ф74-80,427,432 Д14-17,70-71 | readCard → similarForModeration, поля into, moduleId и ConfirmDialog. Слияние зависит от card.canModerate и transitions. |
| [p011](<../../src/app/[locale]/(agent)/agent/ideas/cycles/page.tsx>) | С | Ф81 | staffCycleBoard показывает архив и вкладки. DecisionForm зависит от board.canDecide. Полнотекстового поля нет. |
| [p012](<../../src/app/[locale]/(agent)/agent/metrics/page.tsx>) | С | Ф157-158,160,432 Д71 | loadMetricsView, MetricsShell, PeriodBlock и ServiceReview. Отбор по периоду и линии, группировка показателей. |
| [p013](<../../src/app/[locale]/(agent)/agent/metrics/pilot/page.tsx>) | С, care/admin | Ф157-158,167,432 Д71 | canSeePilot → pilotSummary, period/from/to, target только admin. |
| [p014](<../../src/app/[locale]/(agent)/agent/metrics/lines/page.tsx>) | С | Ф157-158,164,432 Д71 | loadMetricsView → getMetricsBreakdown, getSlaBreakdown. Детализацию ограничивает canSeeBreakdown, заметки canReviewCsat. |
| [p015](<../../src/app/[locale]/(agent)/agent/metrics/staff/page.tsx>) | С, canSeeStaffKpi | Ф157-158,432 Д71 | StaffTable фильтрует полученные KPI через dashboard.ts staffSelection по нормализованным подстрокам имени. Роль показывается при scope=all. |
| [p016](<../../src/app/[locale]/(agent)/agent/metrics/trend/page.tsx>) | С | Ф157-158,432 Д71 | loadMetricsView → getMetricsTrend по периоду. График, таблица и карта нагрузки общего текстового поля не имеют. |
| [p017](<../../src/app/[locale]/(agent)/agent/metrics/channels/page.tsx>) | С | Ф157-158,432 Д71 | getChannelReport, PeriodBlock и RowsLimit. Детализация под canSeeBreakdown. |
| [p018](<../../src/app/[locale]/(agent)/agent/metrics/ai/page.tsx>) | С | Ф157-158,161,432 Д71 | TezDashboard, TezNav и AiStaffBlock. Углублённый вид зависит от canSeeBreakdown, есть фильтры модуля, языка, канала. |
| [p019](<../../src/app/[locale]/(agent)/agent/metrics/nps/page.tsx>) | С | Ф157-158,165-166,432 Д71 | getNpsMetrics, PeriodBlock и RowsLimit. canSwitchSurvey и canReview управляют разными действиями. |
| [p020](<../../src/app/[locale]/(agent)/agent/metrics/quality/page.tsx>) | С | Ф157-158,432 Д71 | getQaMetrics, PeriodBlock, список своих либо командных оценок по qa.canReview, ссылка в контакты для care/admin при включённом канале. |
| [p021](<../../src/app/[locale]/(agent)/agent/metrics/quality/review/page.tsx>) | С, getQaForm | Ф157-158,168,432 Д71 | Вводится конкретный номер и agent, ChoiceGroup, critical и comment служат оценке. На отказ getQaForm вызывается notFound. |
| [p022](<../../src/app/[locale]/(agent)/agent/client-care/page.tsx>) | С, care/admin | Ф16-17,432 Д71 | OrgPicker и фильтры q, ownerId, status → hdt/api/client-care.ts careBoard. По имени name и externalCompanyId внутри пилота до счёта, курсора и limit(51). |
| [p023](<../../src/app/[locale]/(agent)/agent/client-care/[caseId]/page.tsx>) | С, care/admin | Ф16,359,432 Д71 | careDetail, выбор ownerId только из care и ticketNumber. canEdit проверяет admin или текущего владельца, inContactScope отдельно. |
| [p024](<../../src/app/[locale]/(agent)/agent/metrics/clients/page.tsx>) | С, canSeeBreakdown | Ф157-158,163,432 Д71 | clientsAttention с признаком capped. Поле words редактирует словарь только у admin, переход к удержанию зависит от canSeeCare. |
| [p025](<../../src/app/[locale]/(agent)/agent/metrics/knowledge/page.tsx>) | С | Ф156-158,432 Д71 | KnowledgeDashboard и KnowledgeTabs. Фильтры module, language, source. searchReview, gapRights, canSeeCandidateMetrics и canSeeSuggestMisses обслуживают разные срезы. |
| [p026](<../../src/app/[locale]/(agent)/agent/announcements/page.tsx>) | С, запись care/admin | Ф192,427,432 Д1,70-71 | SearchField find по title/body переводов в hdp/core/announcements.ts до LIMIT. scopeHref сохраняет find в обоих направлениях, after только при листании. При смене вкладки курсор сбрасывается. |
| [p027](<../../src/app/[locale]/(agent)/agent/candidates/page.tsx>) | С, canWorkCandidates | Ф13,432 Д71 | CandidateFilters → listCandidates в hda/api/candidate-actions.ts. SUP-источник либо слова title/problem до limit+1. Допуск через canBindSolutions для internal. |
| [p028](<../../src/app/[locale]/(agent)/agent/chats/page.tsx>) | Л | Ф15,432 Д71 | ChatInbox, q, view, order → hdt/api/chats-board.ts chatsBoard. Обходит порции собственных и свободных своей линии до matches.slice(0,200). Есть признак limited. |
| [p029](<../../src/app/[locale]/(agent)/agent/calls/page.tsx>) | Л | Ф6-9,12,432 Д3,71 | q, direction, days, filter → listCalls. hdh/core/calls.ts сравнивает номер обращения, добавочный и последние две цифры длинного номера до разбивки. CallReview содержит привязку. |
| [p030](<../../src/app/[locale]/(agent)/agent/calls/[callId]/page.tsx>) | Л | Ф10-11,34-41,44,432 Д71 | callForMedia, mediaAccess, TranscriptBlock и ContactPanel для одного звонка. Подбор контакта и ownerId отличается от поиска журнала. |
| [p031](<../../src/app/[locale]/(agent)/agent/calls/voice/[attachmentId]/page.tsx>) | Л | Ф10-11 | voiceForMedia → mediaAccess → TranscriptBlock для одного вложения. Поля поиска журнала нет. |
| [p032](<../../src/app/[locale]/(agent)/agent/candidates/[id]/page.tsx>) | С, canWorkCandidates | Ф14,427,432 Д4-6,70-71 | candidateCard, очередь listCandidates, Highlighted, поле articleNumber и подтверждение объединения. Неверный UUID отклоняется. |
| [p033](<../../src/app/[locale]/(agent)/agent/digests/page.tsx>) | С | Ф73,432 Д71 | #digests-find, kind, days, status → hda/api/digests.ts listDigests. SQL по title до группировки и DIGESTS_PAGE+1. |
| [p034](<../../src/app/[locale]/(agent)/agent/digests/[id]/page.tsx>) | С | Ф72 | digestCard открывает один отчёт с TicketRef. Для непросмотренного доступна markReviewedAction. Поля отбора нет. |
| [p035](<../../src/app/[locale]/(agent)/agent/code-knowledge/page.tsx>) | З | Ф23,432 Д71 | CodeFilters q/status → listCodeEntries. hda/api/code-catalog.ts содержит containsText и фильтр шаблонов до CODE_ENTRIES_PAGE+1. |
| [p036](<../../src/app/[locale]/(agent)/agent/code-knowledge/[key]/page.tsx>) | З | Ф25-26,427,432 Д7,70-71 | codeEntryCard по точному key. EntryEditForm, Checks и подтверждение, TicketReturn с контекстом. |
| [p037](<../../src/app/[locale]/(agent)/agent/code-knowledge/scans/page.tsx>) | З | Ф24 | DirectorySearch find, подстрока без исправления по всем словам в repository, commit, scanKey среди последних 100 сканирований согласно подписи desk.latest. Это явная граница истории. При пустой истории поле скрыто. |
| [p038](<../../src/app/[locale]/(agent)/agent/code-knowledge/modules/page.tsx>) | З | Ф24,427 Д8-9,70 | DirectorySearch find → listModuleNotes. Каждое слово в moduleCode, коде экрана (literal), значении перевода модуля или экрана (text) либо summary (long). Только draft, approved, rejected до LIMIT 500, затем справочник экранов. Подтверждение только admin. |
| [p039](<../../src/app/[locale]/(agent)/agent/problems/page.tsx>) | С, запись З | Ф192-194,432 Д71 | ProblemFilters → listProblemsPage с filters, status, after. В KeptForm для создания есть moduleId и исходное обращение. |
| [p040](<../../src/app/[locale]/(agent)/agent/dev-tasks/page.tsx>) | С, изменение З | Ф68-71,427,432 Д13,70-71 | TaskFilters q/state/source → listDevTasks. TaskPanel, TaskForm и StatusEditor изменяют задачу при isDevelopmentRole. |
| [p041](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx>) | С | Ф68,192,195-203,344-346,427,432 Д21-23,55,70-71 | problemCard, TicketDesk на вкладке tickets с find, shown и back. Отдельны moduleId, workaroundNumber, DevTaskBlock и формы рассылки. |
| [p042](<../../src/app/[locale]/(agent)/agent/problems/[number]/broadcast/[id]/page.tsx>) | С, доступ broadcastDraft | Ф192 | По номеру и id открывается один черновик. KeptForm передаёт locale, body и fallback, без общего поиска. |
| [p043](<../../src/app/[locale]/(agent)/agent/ai-review/page.tsx>) | С, оценка З | Ф3-4,432 Д71 | SearchField find → aiReviewList в hda/api/review.ts, отбор по обращению, flagComment и flagReason до LIMIT. ReviewRowForm только REVIEWERS. |
| [p044](<../../src/app/[locale]/(agent)/agent/notifications/page.tsx>) | С | Ф430,432 | SearchField find, show и before → hdn/core/notifications.ts по userId и полям уведомления до PAGE. Segmented и moreHrefOf ведут к разным URL. |
| [p045](<../../src/app/[locale]/(agent)/agent/notifications/[id]/page.tsx>) | С | Нет | OpenStaffNotificationPage → openNoticeAndGo(staff.actor, staff, locale, id). Только переход с отметкой прочтения. |
| [p046](<../../src/app/[locale]/(agent)/agent/organizations/page.tsx>) | С | Ф169,432 Д71 | OrgFilters q, server, category, people, state → listOrganizations. hdu/core/organization-list.ts применяет organizationMatch до счётчиков и LIMIT/OFFSET, state уточняет строки. |
| [p047](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/page.tsx>) | С, управление care/admin | Ф29-41,44,170-190,427,432 Д18-20,70-71 | OrgPeople mq, OrgBilling bq, OrgTickets → RecentTickets q/status/source → ticketSearchAction → searchTicketHistory. Пилот, удержание и настройки ограничены отдельно. |
| [p048](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/members/[userId]/page.tsx>) | С | Ф29-41,44,176-177,432 Д71 | personCard по паре orgId/userId, MemberCalls фильтрует уже переданные звонки. TicketHistory, MemberContacts и memberNav хранят контекст автора и mq. |
| [p049](<../../src/app/[locale]/(agent)/agent/playbooks/page.tsx>) | С, привязка canKeepPlaybooks | Ф191,432 Д71 | GuideLibrary #guide-query → catalog.ts findGuides по guide.index, scope и типу внутри полученных guides. Форма привязки number/moduleId отдельная. |
| [p050](<../../src/app/[locale]/(agent)/agent/queues/page.tsx>) | С, queueKeysFor и canWriteTickets | Ф204-208,427,432 Д24-27,70-71 | q, QueueFilters, assignee, orgq/org, tag, channel, priority и сохранённые фильтры → listQueue. При пустой очереди возможен переход на расширенный поиск. BulkBar отдельный. |
| [p051](<../../src/app/[locale]/(agent)/agent/queues/thanks/page.tsx>) | С | Ф432 | SearchField find → listThanks → hdt/core/agent-queues.ts thanksRowsTx. SQL по isThanks, телу, SUP-номеру literal и ID организаций до THANKS_PAGE_SIZE+1. Исключены заново открытые по ai_thanks. |
| [p052](<../../src/app/[locale]/(agent)/agent/queues/unidentified/page.tsx>) | С, привязка canWriteTickets | Ф213-216,432 | SearchField find → hdt/core/unidentified.ts SUP-номер и заголовок для открытых SERVICE_ORG_ID до 50+1. В BindPanel отдельный q → searchOrganizations. |
| [p053](<../../src/app/[locale]/(agent)/agent/settings/page.tsx>) | А | Ф275,432 Д71 | #settings-q → src/ui/shell/agent/settings-groups.ts searchSettings по label и text разрешённых пунктов. При запросе блок recent не загружается. |
| [p054](<../../src/app/[locale]/(agent)/agent/settings/audit/page.tsx>) | А | Ф225,432 Д71 | Объект object в GET-форме, точное равенство ID в hdc/audit.ts до курсора. SUP или цифры через liveTicketId. Период, группа, действие, тип, reads и область actor/org сохраняются отдельно. F3 по data-list-search. |
| [p055](<../../src/app/[locale]/(agent)/agent/settings/knowledge/page.tsx>) | А | Ф261-262,432 Д71 | directoryQuery → listKbArticlesPage → kbListTx. Поле q ищет все слова в заголовке одной версии решения (text). Для числа из 1-12 цифр дополнительно проверяется точный номер, с префиксом # или № проверяется только номер. Фильтры state, space, lang и verify действуют до LIMIT. resultPage разбивает порцию до 200 записей на страницы по 10, затем используется курсор after. В Preference отдельный поиск по строкам списка разрешённых доменов. |
| [p056](<../../src/app/[locale]/(agent)/agent/settings/search/page.tsx>) | А | Ф281-282,427,432 Д38,70-71 | В каждом RuleEditor компонент FindInView ищет по строкам текущего текста через matchingLines. В SearchSettings администратор выбирает коллекцию вне формы и подтверждает переиндексацию в Д38. Ф281 запускает синхронизацию отдельно. |
| [p057](<../../src/app/[locale]/(agent)/agent/settings/hrm/page.tsx>) | А | Ф257-260 | hrmSettingsView → directory. Поле find отбирает по имени name, роли text, почте и employeeId literal до подсчётов, фильтра и вкладки people, week или kpi. Ввод employeeId для привязки не служит поиском. |
| [p058](<../../src/app/[locale]/(agent)/agent/settings/ai/page.tsx>) | А | Ф224,427,432 Д30-31,70-71 | AiTabForm для вкладок AI. Локальный фильтр matchesSetting по доступным настройкам. Есть Select модели по назначению, triageFieldsOff, лимиты, темы и ConfirmDialog. Поиска людей нет. |
| [p059](<../../src/app/[locale]/(agent)/agent/settings/agents/page.tsx>) | А | Ф221-223,428,432 | Поле find формы GET → listAgentTokens → directory. Поиск text по name до подсчётов и отбора по view. При issue=1 доступен поиск инструментов в TokenForm. Поле chatId относится к настройке чата. |
| [p060](<../../src/app/[locale]/(agent)/agent/settings/agents/[id]/page.tsx>) | А | Ф221,427,432 Д28-29,70 | readAgentToken по id. До отзыва ключа доступен поиск инструментов в TokenForm. Подтверждения через ConfirmDialog, журнал с Pagination. Свободного поиска по ключу нет. |
| [p061](<../../src/app/[locale]/(agent)/agent/settings/macros/page.tsx>) | А | Ф264-265,432 Д71 | Поиск find по имени, сводке и деталям действий в macroDirectory на результате listMacros. Текст внутренней заметки исключён из деталей. Фильтр kind по виду действия применяется до счётчиков и отбора по состоянию state. |
| [p062](<../../src/app/[locale]/(agent)/agent/settings/macros/[macroId]/page.tsx>) | А | Ф263,427,432 Д33,70-71 | readMacro → macroEditorProps → MacroEditor и rules/ActionRows с actionValues, ConfirmDialog для удаления. |
| [p063](<../../src/app/[locale]/(agent)/agent/settings/macros/new/page.tsx>) | А | Ф263,432 Д71 | macroEditorProps → пустой MacroEditor. Строки ActionRows создаются динамически, значения зависят от вида действия. |
| [p064](<../../src/app/[locale]/(agent)/agent/settings/mail/page.tsx>) | А | Ф266-270 | На вкладке limits компонент AddressLimits ищет подстроку адреса без учёта регистра отдельно в полученных списках listBlockedSenders и listSuppressions. Адреса поддержки и расписание настраиваются отдельно. Очередь открывается на p066. |
| [p065](<../../src/app/[locale]/(agent)/agent/settings/channels/page.tsx>) | С, care/admin | Ф226-254,432,434 Д71 | В GroupsSection поле find ищет по названию группы и организации, binding ограничивает список непривязанными группами. Поле gq вызывает searchOrganizations, показаны первые десять результатов с выбором orgId. Для admin в ChannelDirectory доступны поиск по названию, виду, профилю и признаку основного канала, фильтры kind и state. В телефонии ExtensionDirectory ищет по имени и внутреннему номеру. |
| [p066](<../../src/app/[locale]/(agent)/agent/settings/mail/queue/page.tsx>) | А | Ф271,427,432 Д34,70-71 | #queue-q, template и channel → listOutbox. hdn/core/mail-queue.ts outboxPageTx до LIMIT использует containsText по recipient или recipientUserId из findUserIds. Для inbound поля нет. |
| [p067](<../../src/app/[locale]/(agent)/agent/settings/rules/page.tsx>) | А | Ф278-280,432 Д71 | В ruleDirectory поле find ищет по названию, сводке, событиям и приоритетам (text), по pcode (literal). Фильтр event учитывает основное и дополнительные события. Счётчики вычисляются до отбора по state и группировки по событиям. |
| [p068](<../../src/app/[locale]/(agent)/agent/settings/rules/[ruleId]/page.tsx>) | А | Ф276-277,427,432 Д36-37,70-71 | readRule → RuleEditor, searchRuleOrgsAction, множественные условия и ActionRows. Журнал listRuleRuns листается по cursor. |
| [p069](<../../src/app/[locale]/(agent)/agent/settings/rules/new/page.tsx>) | А | Ф276,432 Д71 | RuleEditor нового правила. Поиск организаций через searchRuleOrgsAction, известные ID и подписи хранятся отдельно. Действия зависят от события. |
| [p070](<../../src/app/[locale]/(agent)/agent/settings/servers/page.tsx>) | А | Ф291-292,428,432 | Поле find в форме GET → filterFields на результате listServers. Название text, код и baseUrl literal. Затем view отбирает по состоянию или результату проверки. Отдельная форма проверяет подключение с сохранением find и view. |
| [p071](<../../src/app/[locale]/(agent)/agent/settings/servers/[code]/page.tsx>) | А | Ф283-290,427 Д39-41,70 | getServer по code → ServerForm, WidgetForm и PushForm. Поля адресов и ключей служат настройке подключения. |
| [p072](<../../src/app/[locale]/(agent)/agent/settings/servers/new/page.tsx>) | А | Ф286 | ServerForm нового сервера с mode, code, baseUrl, issuer, roleMap и реквизитами. Справочника поиска нет. |
| [p073](<../../src/app/[locale]/(agent)/agent/settings/sla/page.tsx>) | А | Ф293-297,427,432,434 Д42,70-71 | loadSlaConfig и четыре вкладки. SlaPoliciesForm, CategoryForm и NumbersForm задают сроки, WeekEditor и HolidaysForm календарь, SlaRecalc пересчитывает сроки открытых обращений. Списки category, timeZone, kind и clock, даты и интервалы, общего текстового поиска нет. |
| [p074](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx>) | А | Ф298-311,427,432-433,435-436 Д70-72 | DirectoryToolbar → directory. filterFields по имени name, переводу роли и пометке руководителя text, видимой почте и приглашению literal до byRole, flag, scope и подсчётов. У pending нет flag. |
| [p075](<../../src/app/[locale]/(agent)/agent/settings/tags/page.tsx>) | А | Ф312-314,427,432 Д43,70-71 | TagFilters find → listTags → tagDirectory. text по имени до color, подсчётов, usage и сортировки sort. В TagEditor цвет выбирается переключателем. MergePanel выбирает тег to для слияния. Удаление через ConfirmDialog. |
| [p076](<../../src/app/[locale]/(agent)/agent/settings/templates/page.tsx>) | А | Ф316,432 Д71 | listAllTemplates → templateList. Ввод q ищет подстроку без учёта регистра в коде, заголовке и ответах ru, uz, en. Код допускает начальный /. Фильтры module и translation применяются до подсчётов, затем state. Без пагинации. В списке есть и выключенные шаблоны. |
| [p077](<../../src/app/[locale]/(agent)/agent/settings/templates/[templateId]/page.tsx>) | А | Ф315,432 Д71 | readTemplate → TemplateForm с shortcut, title, moduleId и isEnabled. listModuleOptions учитывает текущий модуль. |
| [p078](<../../src/app/[locale]/(agent)/agent/settings/templates/new/page.tsx>) | А | Ф315,432 Д71 | TemplateForm нового шаблона с listModuleOptions. В копии код пустой, шаблон выключен. Из активных модулей выбирается исходный, скрытый не наследуется. moduleId использует SearchSelect для длинного списка. |
| [p079](<../../src/app/[locale]/(agent)/agent/settings/webhooks/page.tsx>) | А | Ф321,428,432 | find по разрешённому listWebhooks перед выводом. Название и переводы событий text, URL и коды событий literal. Секрет и тело запросов не используются. |
| [p080](<../../src/app/[locale]/(agent)/agent/settings/webhooks/[endpointId]/page.tsx>) | А | Ф317-320,427 Д44-46,70 | readWebhook → WebhookForm с событиями и URL, RotateSecret, журнал listWebhookDeliveries и ConfirmDialog. |
| [p081](<../../src/app/[locale]/(agent)/agent/settings/webhooks/new/page.tsx>) | А | Ф320 | WebhookForm нового обработчика, выбор events, имя, URL и isEnabled. Внешнего каталога адресов нет. |
| [p082](<../../src/app/[locale]/(agent)/agent/solutions/page.tsx>) | С | Нет | Адрес прежнего списка. requireStaffActor → redirect на /agent/kb с тем же отбором: space, section, lang, verify, tag, module, state и q. Поиск и фильтры показывает p089, показатели статей p176. |
| [p083](<../../src/app/[locale]/(agent)/agent/solutions/[number]/page.tsx>) | С, права версии | Ф85-89,91,121,322-336,427,432 Д47-49,70-71,73 | solutionEditorState → SolutionWorkspace, TagsPicker, ContextBindingsForm, reviewersFor, глоссарий. Д49 ReusablePicker показывает исходную порцию. По вводу через 250 мс searchBlocksAction повторно проверяет сессию, статью, язык, право правки и архив. Имя text, только active с аудиторией не уже статьи до LIMIT 200. Для сохранённого документа documentBlockNames отдельно получает разрешённые подписи по ID под RLS без чтения содержимого блоков. Права и блокировка проверяются и при записи. |
| [p084](<../../src/app/[locale]/(agent)/agent/solutions/[number]/preview/page.tsx>) | С, права версии | Нет | solutionEditorState → DocView. Недоступный номер или состояние дают notFound, самостоятельного списка нет. |
| [p085](<../../src/app/[locale]/(agent)/agent/solutions/new/page.tsx>) | С | Нет | redirect в /agent/kb/new с параметрами, отдельной формы нет. |
| [p086](<../../src/app/[locale]/(agent)/agent/kb/spaces/page.tsx>) | С, KB_LEVEL_MAX | Ф432 | Доступ к listSpaces определяется по уровню KB_LEVEL_MAX до filterFields. Поиск find по коду literal и переводам text перед таблицей. Нулевое совпадение оставляет поле и сброс, отсутствие прав закрывает страницу. Новую базу создаёт p177. |
| [p087](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/page.tsx>) | С, KB_LEVEL_MAX | Ф90,124-136,142-143,432 Д71 | spaceDetail проверяет уровень данного кода. LevelsTable, SectionsTree, PolicyForm, HelpSiteForm и DomainForm с userId, role, level, parentId и finalRoles. У базы вида "Документация API" есть переход на p178. |
| [p088](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/sections/[number]/page.tsx>) | С, sectionArticles | Ф144-146 | Схема кода и номера → sectionArticles. В строках перемещение number/direction. Свободного поля отбора нет. |
| [p089](<../../src/app/[locale]/(agent)/agent/kb/page.tsx>) | С | Ф83-84,432 Д71 | KbFilters q → listKbArticlesPage. hdk/core/kb-list.ts отбирает номер или слова заголовка. Отдельные space, section, owner, язык, статус и BulkBar. Создание от author. |
| [p090](<../../src/app/[locale]/(agent)/agent/kb/new/page.tsx>) | С, KB author | Ф115,432 Д71 | NewArticleForm получает writable spaces. sectionId переинициализируется ключом spaceCode. Есть locale, type, moduleId, templateId, aiSource, aiTickets и aiRelease. |
| [p091](<../../src/app/[locale]/(agent)/agent/kb/blocks/page.tsx>) | С, KB reader | Ф99,432 Д71 | visibleSections и listBlocks под RLS. Название блока, видимое название пространства и перевод аудитории text, коды пространства и аудитории literal. Для каждого слова подбираются разрешённые пространства и аудитории. В blocksTx отбор до LIMIT 200, сортировка modifiedOn и blockId. Содержимое версий не ищется. Создание только при уровне author. |
| [p092](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/page.tsx>) | С, права блока | Ф93-98,432 Д71 | blockDetail → BlockDraftForm и BlockReviewPanel. Редактирование активного блока от author. reviewerId, nextReviewerId и canPublish проверяются отдельно. |
| [p093](<../../src/app/[locale]/(agent)/agent/kb/media/page.tsx>) | С, KB reader | Ф111-114,432 Д71 | q и space → listMedia. hdk/core/media.ts отбирает fileName и alt до LIMIT. mediaId сужает до файла, загрузка от author. |
| [p094](<../../src/app/[locale]/(agent)/agent/kb/templates/page.tsx>) | С, KB reader | Ф153,432 Д71 | listTemplates → SearchField find → filterList text по name, type, locale. Форма создания только при KB_LEVEL_MAX. |
| [p095](<../../src/app/[locale]/(agent)/agent/kb/templates/[id]/page.tsx>) | С, templateDetail | Ф152 | UUID → templateDetail. При KB_LEVEL_MAX есть TemplateForm, иначе DocView. Отдельного списка нет. |
| [p096](<../../src/app/[locale]/(agent)/agent/kb/tasks/page.tsx>) | С | Ф150-151,432 Д71 | TaskFilters → myTasks с q и lang. hdk/core/task-match.ts фильтрует заголовок и номер до LIMIT, для блока номер не применяется. Ограничение по группам и фильтр due отдельные. |
| [p097](<../../src/app/[locale]/(agent)/agent/kb/comments/page.tsx>) | С, доступные пространства | Ф90,100,432,439 | SearchField find → listPendingComments → hdk/core/comments.ts по номеру, автору и телу до COMMENTS_PAGE_LIMIT. Есть форма модерации. |
| [p098](<../../src/app/[locale]/(agent)/agent/kb/review/[number]/page.tsx>) | С, reviewPage | Ф85-89,91,121-123,432 Д71 | По номеру и языку открывается reviewPage, FlowBar, BlockDiff и ReviewNotes. reviewersFor и nextReviewerId зависят от этапа. |
| [p099](<../../src/app/[locale]/(agent)/agent/kb/gaps/page.tsx>) | С, gapRights | Ф101-104,432 Д71 | SearchField find → hdk/api/gaps.ts listGaps. Поиск по теме, источнику и номеру статьи до GAPS_LIST_MAX, совместно со статусом, сроком и модулем. |
| [p100](<../../src/app/[locale]/(agent)/agent/kb/translations/page.tsx>) | С, видимое пространство | Ф154,432 Д71 | SearchField find → listTranslationWork. hdk/core/kb-list.ts применяет taskMatch к исходному заголовку перед ограничением, выбор kind, space и lang. |
| [p101](<../../src/app/[locale]/(agent)/agent/kb/glossary/page.tsx>) | С, KB reader | Ф90,105-106 | #glossary-q → hdk/api/glossary.ts listGlossary → glossaryTermsTx → matches, подстрока glossaryKey всех terms, allowed, forbidden и note. Единый словарь, правка при KB_LEVEL_MAX хотя бы в одном пространстве. |
| [p102](<../../src/app/[locale]/(agent)/agent/kb/links/page.tsx>) | С, KB reader | Ф110,432 Д71 | SearchField find → listBrokenLinks → hdk/core/link-checks.ts по номеру, заголовку, URL и языку до LIMIT. Отдельный space. |
| [p103](<../../src/app/[locale]/(agent)/agent/kb/attention/page.tsx>) | С, KB author | Ф92,432 Д71 | SearchField find → listAttention по номеру, названию и языку, с reason, space и mine. На странице found.slice(0, ATTENTION_LIST_MAX). |
| [p104](<../../src/app/[locale]/(agent)/agent/kb/imports/page.tsx>) | С, kbImportSpaces | Ф107-109,432 Д71 | ImportForm с spaceCode, sectionId, source и файлом, на странице выбор locale. listKbImports и getKbImport по run, свободного фильтра запусков нет. |
| [p105](<../../src/app/[locale]/(agent)/agent/releases/page.tsx>) | С, product/admin | Ф160,162,217-220,432 Д71 | canEditReleases → ReleaseTable q/state и listEditorReleases. hdk/api/release-list.ts проверяет версию, title, intro и элементы перед LIMIT/OFFSET. Отдельно ReleaseSuggestions. |
| [p106](<../../src/app/[locale]/(agent)/agent/tickets/[number]/page.tsx>) | С, права обращения | Ф15,34-41,44,68,337-370,432 Д27,50-60,71 | readAgentTicket, TicketWorkspace → FindInView. В Composer есть MentionPicker для заметки, шаблоны и ArticlePicker. composer-mentions.ts исключает себя и неразличимых тёзок, ранжирует name. Отдельны MacroMenu, TransferDialog и выбор проблемы. |
| [p107](<../../src/app/[locale]/(agent)/agent/tickets/new/page.tsx>) | Л | Ф371-372,432 Д71 | Организация через searchOrganizations. StaffTicketForm и loadMoreAuthors по 200 активных участников, до четырёх порций за вызов с next. matchingAuthors по имени name, подстроке email и видимым цифрам телефона. IME не подтверждает выбор, после смены организации старый ответ отбрасывается. |
| [p108](<../../src/app/[locale]/(auth)/confirm-email/page.tsx>) | Г, ссылка | Ф374 | confirmEmailAction получает token и показывает состояние подтверждения. Подбора адресатов нет. |
| [p109](<../../src/app/[locale]/(auth)/invite/page.tsx>) | Г, приглашение | Ф375-376 | describeInvitation по токену, signOutForInvitationAction и acceptInvitationAction с именем. Списка пользователей нет. |
| [p110](<../../src/app/[locale]/(auth)/login/page.tsx>) | Г | Ф377-378,380-381 | LoginLinkForm email, ServerAddressForm address, describeLoginServer и forgetServerAction. Вход по реквизитам, без поиска людей. |
| [p111](<../../src/app/[locale]/(auth)/login/link/page.tsx>) | Г, ссылка | Ф379 | completeLoginLinkAction получает token и next. Нет каталога выбора. |
| [p112](<../../src/app/[locale]/(auth)/login/tg/page.tsx>) | Г, ссылка | Ф382 | completeTelegramLoginAction с token. Поля поиска нет. |
| [p113](<../../src/app/[locale]/(auth)/rate/page.tsx>) | Г, ссылка | Ф383,432 Д71 | rateByLinkAction, score, #rate-reason из REASONS, comment. Фиксированные причины вместо справочника людей. |
| [p114](<../../src/app/[locale]/(auth)/ai-answer/page.tsx>) | Г, ссылка | Ф373 | aiLinkInfo и aiAnswerAction по token, отдельный выбор ответа без поиска. |
| [p115](<../../src/app/[locale]/(auth)/staff/login/page.tsx>) | Г, вход сотрудника | Ф377,384-385 | StaffLoginForm и LoginLinkForm с email, password, step и code. Общего поиска сотрудника нет. |
| [p116](<../../src/app/[locale]/(auth)/staff/setup/page.tsx>) | Г, приглашение | Ф386 | describeStaffInvitation → StaffSetupForm с token, email, name и паролем. Свободного каталога сотрудников нет. |
| [p117](<../../src/app/[locale]/(dev)/dev/editor/page.tsx>) | Д | Нет | showcaseEnabled → TrialEditor и DocView для демонстрационного документа. Рабочего списка материалов нет. |
| [p118](<../../src/app/[locale]/(dev)/dev/ui/page.tsx>) | Д | Ф387-389,427-428,432,434,440 Д61-62,70-71 | showcaseEnabled → SearchField, demoQuery, filterList sample и Select demo, Sheet, ConfirmDialog, ListToolbar. |
| [p119](<../../src/app/[locale]/(dev)/dev/error/page.tsx>) | Д | Нет | showcaseEnabled → DevErrorPage, fail=1 вызывает контрольную ошибку. Списка и поиска нет. |
| [p120](<../../src/app/[locale]/(embed)/embed/report/page.tsx>) | В | Ф432,446 Д71 | WidgetFrame report → ReportView, описание, #widget-module, замеченные ошибки и /api/suggest. Черновик привязан к draftScope. |
| [p121](<../../src/app/[locale]/(embed)/embed/help/page.tsx>) | В | Нет | HelpView #widget-help-search, ввод до 200 символов, с двух после задержки идёт /api/embed/help с q. История открытых статей хранится в компоненте. |
| [p122](<../../src/app/[locale]/(public)/embed/site-search/page.tsx>) | Г | Ф437 | Публичная группа, SearchBox и SearchResults с zone=site и embedded. Подсказки /api/kb/search отправляются без cookies. |
| [p123](<../../src/app/[locale]/(public)/embed/site-chat/page.tsx>) | Г, виджет сайта | Ф432,442-443 Д69 | SiteChat → FindInView adjacent при наличии turns либо chat.messages. Имя и телефон служат контактными полями. |
| [p124](<../../src/app/[locale]/(embed)/embed/chat/page.tsx>) | В | Ф432,445,447 Д69 | ChatTab → /api/chat/messages. Активный чат открывает TicketView с FindInView, иначе форма первого сообщения либо ветка disabled. |
| [p125](<../../src/app/[locale]/(embed)/embed/tickets/page.tsx>) | В | Нет | TicketsView → MatchingTickets, q и cursor в /api/embed/tickets. Задержка 250 мс с учётом IME, от трёх символов кроме цифр. Проверка токена и повторов относится к отдельному сценарию виджета. |
| [p126](<../../src/app/[locale]/(embed)/embed/tickets/[number]/page.tsx>) | В | Ф432,447 Д69 | Разбор номера → TicketView с FindInView adjacent при наличии сообщений. Неверный номер даёт notFound. |
| [p127](<../../src/app/[locale]/(embed)/m/report/page.tsx>) | В, мобильный | Ф432,445-447 Д69,71 | MobileApp обменивает контекстный токен и передаёт draftScope в представления виджета, включая ReportView. |
| [p128](<../../src/app/[locale]/(gate)/no-organization/page.tsx>) | К без выбранной организации | Ф441 | requireSignedInClient и listMyOrganizations. При появлении членства перенаправление, иначе подсказка поддержки и SignOutForm. |
| [p129](<../../src/app/[locale]/(gate)/select-organization/page.tsx>) | К без выбранной организации | Ф390,441 | listMyOrganizations(userId) → кнопки orgs.map с orgId и next в selectOrganizationAction. Поискового поля в page.tsx нет. |
| [p130](<../../src/app/[locale]/(gate)/welcome/page.tsx>) | К | Ф391-392,431 | Форма подтверждения политики, email, next и ReauthNotice. Отдельного поиска нет. |
| [p131](<../../src/app/[locale]/(portal)/(home)/page.tsx>) | К | Ф393-395,438 | DescribeBox → Suggestions → suggestAction с текстом и sessionId, без moduleId. Есть переход к поиску справки и выбор канала. Последние обращения ограничены тремя. |
| [p132](<../../src/app/[locale]/(portal)/help/(home)/page.tsx>) | К | Ф437 | clientHelpHome, clientHelpLatest, SearchSlot и SearchBox внутри кабинета. Отдельны популярные запросы и секции. |
| [p133](<../../src/app/[locale]/(portal)/help/s/[ref]/page.tsx>) | К | Ф432,437 Д71 | clientHelpSection по ref, PortalSearchBox, дочерние разделы и статьи. Отсутствие и перенос раздела обработаны отдельно. |
| [p134](<../../src/app/[locale]/(portal)/help/a/[ref]/page.tsx>) | К | Ф432,437,439-440 Д71 | clientHelpArticle, clientSolutionPage, ReturnToResults и похожие статьи через searchKb(client.actor) с исключением текущей. Отдельны отзывы и комментарии. |
| [p135](<../../src/app/[locale]/(portal)/help/a/[ref]/print/page.tsx>) | К | Нет | clientHelpArticle и PrintArticle формируют один документ с разрешёнными ссылками, поисковой формы нет. |
| [p136](<../../src/app/[locale]/(portal)/help/search/page.tsx>) | К | Ф437 | PortalSearchBox и SearchResults zone=portal, запросы /api/kb/search и /api/kb/answer. Шаблоны состояния и возврата находятся в общих компонентах. |
| [p137](<../../src/app/[locale]/(portal)/ideas/page.tsx>) | К | Ф403,432 Д71 | #ideas-q, #ideas-module, tab → boardFilters → listIdeas → hdi/core/board.ts boardTx. Статусы вкладки, автор mine, модуль и кандидаты либо доступный заголовок до LIMIT. boardQuery переносит after в cursor карточки. |
| [p138](<../../src/app/[locale]/(portal)/ideas/[number]/page.tsx>) | К | Ф398,400-401 | readIdea по номеру, boardQuery восстанавливает фильтры и cursor. VoteButton, подписка, авторские действия зависят от полномочий. |
| [p139](<../../src/app/[locale]/(portal)/ideas/[number]/edit/page.tsx>) | К, canEdit | Ф399,432 Д71 | ideaPage → EditIdeaForm и listActiveModules. moduleId, текст и подтверждение, без отдельного поиска похожих на странице. |
| [p140](<../../src/app/[locale]/(portal)/ideas/cycles/page.tsx>) | К | Нет | clientCycleArchive отображает завершённые циклы и ссылки на идеи. Поля поиска нет. |
| [p141](<../../src/app/[locale]/(portal)/ideas/new/page.tsx>) | К | Ф402,432 Д71 | NewIdeaForm принимает исходные q и активный moduleId. SimilarIdeas запрашивает /api/ideas/similar по text и locale с AbortController. |
| [p142](<../../src/app/[locale]/(portal)/notifications/page.tsx>) | К | Ф430,432 | SearchField find, show и before → listNotifications(client.actor). moreHrefOf переносит строку поиска, Segmented использует отдельный notificationFilter. |
| [p143](<../../src/app/[locale]/(portal)/notifications/[id]/page.tsx>) | К | Нет | openNoticeAndGo с актором клиента открывает уведомление по id с переходом. Отдельного списка нет. |
| [p144](<../../src/app/[locale]/(portal)/org/page.tsx>) | К, client_admin | Ф404-408,427 Д63,70 | #field-member-q mq → pageMembers с after и повтором без курсора при отказе. Приглашения listInvitations загружаются отдельно, InviteForm и подтверждения меняют состав. |
| [p145](<../../src/app/[locale]/(portal)/announcements/page.tsx>) | К | Ф432 | announcementArchive получает доступные объявления в архивном интервале. SearchField find → filterList text по title/body. |
| [p146](<../../src/app/[locale]/(portal)/problems/page.tsx>) | К | Ф409,432 | listPublicProblems → SearchField find, filterList text по number, publicTitle, publicBody и workaround. Отдельная форма с problemNumber. |
| [p147](<../../src/app/[locale]/(portal)/settings/page.tsx>) | К | Ф410-416,426-427,431,433 Д70,72 | EmailSection, ClientChannelsForm, SessionsList и подтверждение отзыва. Загружаются свои контакты и сеансы. Отдельного поиска участников нет. |
| [p148](<../../src/app/[locale]/(portal)/chat/page.tsx>) | К | Ф396 | clientChatEnabled и chatView. Активный чат перенаправляется в /tickets/SUP-[номер], иначе ChatStart. q передаётся как начальный текст. |
| [p149](<../../src/app/[locale]/(portal)/tickets/(list)/page.tsx>) | К | Ф417,432 Д71 | #filter-q, mine/org, status, type и cursor → listTickets. Есть searchTooShort и searchLimited. href сбрасывает cursor при смене параметров. |
| [p150](<../../src/app/[locale]/(portal)/tickets/[number]/page.tsx>) | К | Ф418-424,427,432,444 Д64-66,69-70 | readTicket с shown, FindInView по размеченной истории, ChatHistory и ReplyForm. findTicketInOtherOrganizations используется для отдельного перехода. |
| [p151](<../../src/app/[locale]/(portal)/tickets/new/page.tsx>) | К | Ф425,432 Д71 | NewTicketForm, ModulePicker по searchRank(label) с сохранением выбранного и недавних, Suggestions по тексту, sessionId и moduleId. |
| [p152](<../../src/app/[locale]/(public)/legal/privacy/page.tsx>) | Г | Нет | getPolicy по локали, статический документ и notFound при отсутствии. Поле поиска не предусмотрено. |
| [p153](<../../src/app/[locale]/(public)/kb/page.tsx>) | Г | Ф437 | SearchBox zone=site, популярные запросы с q, SectionGrid и VisitorAsk. Анонсы на главной ограничены RELEASES_ON_HOME. |
| [p154](<../../src/app/[locale]/(public)/kb/s/[ref]/page.tsx>) | Г | Ф437 | Публичный раздел через load(ref). При found.site есть SiteBand с SearchBox zone=site и кодом сайта. |
| [p155](<../../src/app/[locale]/(public)/kb/a/[ref]/page.tsx>) | Г | Ф437,440 | Публичная статья через load, publicSimilarKb с site, publicArticleLinks, SiteBand с SearchBox. Отдельно VisitorAsk и отзыв. |
| [p156](<../../src/app/[locale]/(public)/kb/a/[ref]/print/page.tsx>) | Г | Нет | PrintArticle и publicArticleLinks для одного опубликованного материала. Поля поиска нет. |
| [p157](<../../src/app/[locale]/(public)/kb/search/page.tsx>) | Г | Нет | q и site → publicSearchPage на сервере, readSearchPayload → SearchResults. Подсказки обслуживает общий SearchBox. |
| [p158](<../../src/app/[locale]/(public)/kb/[...rest]/page.tsx>) | Г | Ф437 | siteOf, publicRedirect либо SiteHome из kb/_site с SearchBox zone=site, site.code и publicPopular. Неизвестный адрес даёт notFound. |
| [p159](<../../src/app/[locale]/[...rest]/page.tsx>) | Г | Нет | Общий маршрут неизвестного адреса вызывает notFound. Собственного поиска нет. |
| [p160](<../../src/app/[locale]/(agent)/agent/client-care/prevention/page.tsx>) | С, доступ preventionDesk | Ф18-20,432 Д71 | preventionDesk, warningQuality и Trends. Есть исторический период, FeedForm и настройка правил, canExport отдельно. |
| [p161](<../../src/app/[locale]/(agent)/agent/client-care/preview/page.tsx>) | А | Ф432 Д71 | previewCare и сортировка по флагам и имени. Доступ только admin, хотя стартовая роль листа «Руководитель». Отдельного поля запроса нет. |
| [p162](<../../src/app/[locale]/(agent)/agent/client-care/report/page.tsx>) | С, доступ отчёта | Ф21-22,432 Д71 | lossReport либо monthReport по period и уточнениям. Одновременные loss и delays отклоняются, MonthImport только admin. |
| [p163](<../../src/app/[locale]/(agent)/agent/contacts/page.tsx>) | С, доступ contactBoard | Ф27-67,432 Д10-12,71 | Filters search → hdt/api/contacts.ts по name организации или точному номеру в allowedOrgs. Кампании и отчёт требуют board.manager, библиотека board.team. ScriptDirectory фильтрует до slice. В CampaignBuilder есть OrganizationChoices. |
| [p164](<../../src/app/[locale]/(agent)/agent/metrics/api/page.tsx>) | С, KB уровень 5 | Ф155,157-160,162,432 Д71 | ContentReport → contentAccess.api, importReview(page) либо вкладка ApiComparison. Отбор версий для сравнения отделён от постраничного отчёта. |
| [p165](<../../src/app/[locale]/(agent)/agent/metrics/documents/page.tsx>) | С, KB уровень 2 | Ф155,157-160,162,432 Д71 | ContentReport → contentAccess.documents. documentReview получает type, filter, spaceCode, mine, page. Есть inventory и rules при canSeeBreakdown. |
| [p166](<../../src/app/[locale]/(agent)/agent/metrics/releases/page.tsx>) | С, product/admin | Ф155,157-160,162,432 Д71 | ContentReport → contentAccess.releases через canEditReleases, releaseReview с page и status. Отдельная работа с источником публикации. |
| [p167](<../../src/app/[locale]/(agent)/agent/queues/shift/page.tsx>) | С, care/admin | Ф209-212,432 Д71 | shiftBoard и topicReport. В разделе limits только admin выбирает userId, source и capacity. Поле terms служит настройке темы. |
| [p168](<../../src/app/[locale]/(dev)/games/page.tsx>) | Д, локальный адрес | Д69 | showcaseEnabled и проверка localhost/127.0.0.1, GameRoom, язык и тема. Предметного поиска нет. |
| [p169](<../../src/app/[locale]/(agent)/agent/kb/read/page.tsx>) | С | Ф116-117 | staffKbHome и KbReadPage. Поле q уходит формой GET на p173 по кнопке. На странице доступные базы и последние статьи, слева дерево staffKbTree. |
| [p170](<../../src/app/[locale]/(agent)/agent/kb/read/a/[ref]/page.tsx>) | С | Ф116-117 | staffKbArticle по номеру и языку, перенесённая статья даёт redirect, недоступная notFound. Поле q ведёт на p173. Своего списка нет. |
| [p171](<../../src/app/[locale]/(agent)/agent/kb/read/b/[code]/page.tsx>) | С | Ф116-118 | staffKbSpace по коду, недоступная база даёт notFound. Поле q ведёт на p173. Кнопка новой статьи при canEdit. |
| [p172](<../../src/app/[locale]/(agent)/agent/kb/read/s/[ref]/page.tsx>) | С | Ф116-118 | staffKbSection по номеру, перенесённый раздел даёт redirect. Поле q ведёт на p173. Подразделы и статьи без отбора. |
| [p173](<../../src/app/[locale]/(agent)/agent/kb/read/search/page.tsx>) | С | Ф116-117 | q и space → staffKbSearch → searchKb от имени сотрудника, предел частоты на пользователя. Короткий запрос и предел названы на странице. База выбирается ссылками FilterChips только из видимых. |
| [p174](<../../src/app/[locale]/(agent)/agent/kb/read/releases/page.tsx>) | С | Ф116-117 | staffKbReleases → releaseListTx, опубликованные релизы, внутренние тоже. Своего отбора нет, поле q ведёт на p173. |
| [p175](<../../src/app/[locale]/(agent)/agent/kb/read/releases/[version]/page.tsx>) | С | Ф116-117 | Проверка PRODUCT_VERSION_PATTERN → staffKbRelease, неизвестная версия даёт notFound. Поле q ведёт на p173. |
| [p176](<../../src/app/[locale]/(agent)/agent/kb/report/page.tsx>) | С, видимые базы | Ф120,432 Д71 | SearchField find → listSolutions вместе с period, status, module, space, section, tag, lang. Показатели articleMetrics считаются для первых METRICS_ARTICLES_MAX статей. |
| [p177](<../../src/app/[locale]/(agent)/agent/kb/spaces/new/page.tsx>) | А | Ф90 | canCreateSpace, иначе notFound. createSpaceAction с названием, аудиторией, видом и адресом. Поиска и выбора из справочника нет. |
| [p178](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/api/page.tsx>) | С, API_DOCS_LEVEL | Ф137-141,432 Д71 | apiDocsPage только для базы вида api. UploadForm с файлом и выбором locale, выбор рецензента из переданного списка, releaseId из черновиков релизов при праве их править. Свободного поиска нет. |
| [p179](<../../src/app/[locale]/(agent)/agent/kb/tags/page.tsx>) | С, уровень manager | Ф147-149,432 | SearchField find → filterFields по всем переводам имени, text, после listTags без LIMIT. Сохранение и удаление тега отдельными формами. |
| [p180](<../../src/app/[locale]/(agent)/agent/kb/redirects/page.tsx>) | А | Ф90,119,432 | SearchField find → redirectsPage → redirectsTx: прежний адрес и цель literal, заголовок статьи text, до LIMIT. Листание по after. Добавление через KeptForm. |
| [p181](<../../src/app/[locale]/(agent)/agent/settings/functions/page.tsx>) | А | Ф255-256,427,432 Д32,70-71 | Вкладки портала и организаций. FunctionCard с выбором value у функций с вариантами. listOrgFunctions постранично, поиска по организациям нет. |
| [p182](<../../src/app/[locale]/(agent)/agent/settings/system/page.tsx>) | А | Нет | systemStatus и состояние очереди писем только для чтения. Полей ввода нет. |
| [p183](<../../src/app/[locale]/(agent)/agent/settings/modules/page.tsx>) | А | Ф274,427,432 Д35,70 | SearchField find → moduleDirectory: filterList по name.ru, uz, en и коду после listModuleDirectory без LIMIT, затем вид active, hidden или untranslated. Перемещение доступно без поиска. |
| [p184](<../../src/app/[locale]/(agent)/agent/settings/modules/new/page.tsx>) | А | Ф272,432 Д71 | ModuleForm, выбор родителя parentId из parentChoices без скрытых модулей. Параметры find и view сохраняются для возврата. |
| [p185](<../../src/app/[locale]/(agent)/agent/settings/modules/import/page.tsx>) | А | Ф273 | ImportForm с файлом, режимом загрузки и проверкой до применения. Поля поиска нет. |
| [p186](<../../src/app/[locale]/(agent)/agent/settings/modules/[moduleId]/page.tsx>) | А | Ф272,432 Д71 | listModuleDirectory по moduleId, неизвестный даёт notFound. ModuleForm с parentId, сам модуль и вложенные в него исключены. |

## Поля в формах и диалогах

Для каждого места из реестра сопоставлены исходный файл и строка. В синтаксическом дереве TSX внутри формы или диалога найдены элементы Select и select, видимые input и Input с type=search или именем запроса, а также именованные компоненты подбора и подсказок. Один элемент может встречаться в форме и её диалоге. Составные части, вызванные в другом компоненте, перечислены в следующей таблице.

- [SearchField](../../src/ui/components/SearchField.tsx) передаёт GET после паузы 250 мс, сбрасывает page, cursor, after и before. Профиль и порядок фильтрации зависят от реализации в строке страницы.
- [Select](../../src/ui/components/select.tsx) проверяет доступность поля, подписи, настройку pickers и более восьми доступных option, включая optgroup и фрагменты. [SearchSelect](../../src/ui/components/SearchSelect.tsx) отбирает доступные option.label до показа первых 40, пропускает disabled, hidden, скрытые и отключённые группы, повторно проверяет доступность перед выбором. ID меняется при выборе. Неполный набор, уже переданный сервером, не расширяется.
- «Имя» применяется к name либо id с assignee, org, staff, user, employee, person, author, owner. Остальные поля используют «текст». «Условно» означает вычисляемый атрибут или необходимость проверить фактический ID и размер списка. «Нат.» отмечает обычный select или ограниченный статический набор. «Особ.» означает явный hasOwnSearch у автора p107, модуля p151, организации p022 и полей получателя p163. Остальные длинные списки moduleId используют общий диалог.
- Д67 относится к [палитре](../../src/ui/agent/CommandPalette.tsx) сотрудника. В режиме без исправлений сервер повторно отбирает записи до ограничения выдачи. Подпись продолжения привязана к режиму. При частичной выдаче очереди продолжение выполняется через POST, отдельно доступен переход ко всем обращениям без фильтров. Для точного номера за пределами первых 50 обращений или 200 статей выполняется дополнительная проверка того же API по номеру без повтора на следующих страницах. Если за курсором лишь уже показанный точный номер, кнопка продолжения скрывается. Управление командами локальное. Д68 показывает подсказки клавиш. Ф5 и Д2, форма и подтверждение оболочки звонка, их доступ зависит от состояния звонка.
- Подбор шаблона, статьи и упоминания в Ф342 зависит от прав на текущее обращение. Поиск по открытой части страницы FindInView применим к уже показанному содержимому. Отдельные контексты автора, организации, справки, идей и виджета указаны по коду страницы выше.

| Место | Компонент | Группа | Атрибут и применимый профиль либо отдельный компонент |
|---|---|---|---|
| Ф3 | [ReviewRowForm](<../../src/app/[locale]/(agent)/agent/ai-review/ReviewRowForm.tsx#L35>) | С | result (текст) |
| Ф4 | [AiReviewPage](<../../src/app/[locale]/(agent)/agent/ai-review/page.tsx#L69>) | С | ввод find, reason (текст), decision (нат.) |
| Ф12 | [CallsPage](<../../src/app/[locale]/(agent)/agent/calls/page.tsx#L84>) | Л | ввод q, direction (нат.), days (нат.) |
| Ф13 | [CandidateFilters](<../../src/app/[locale]/(agent)/agent/candidates/CandidateFilters.tsx#L36>) | С | ввод q |
| Ф15 | [AvailabilityForm](<../../src/app/[locale]/(agent)/agent/chats/AvailabilityForm.tsx#L34>) | Л, С | status (текст) |
| Ф17 | [CarePage](<../../src/app/[locale]/(agent)/agent/client-care/page.tsx#L125>) | С | ввод q, status (текст), orgId (имя), category, signal в фильтрах |
| Ф18 | [FeedForm](<../../src/app/[locale]/(agent)/agent/client-care/prevention/FeedForm.tsx#L52>) | С | kind (текст) |
| Ф23 | [CodeFilters](<../../src/app/[locale]/(agent)/agent/code-knowledge/CodeFilters.tsx#L29>) | З | ввод q |
| Ф24 | [DirectorySearch](<../../src/app/[locale]/(agent)/agent/code-knowledge/DirectorySearch.tsx#L14>) | З | ввод find |
| Ф27 | [CampaignBuilder](<../../src/app/[locale]/(agent)/agent/contacts/CampaignBuilder.tsx#L24>) | С | OrganizationChoices, distribution, success |
| Ф29 | [ContactLab](<../../src/app/[locale]/(agent)/agent/contacts/ContactLab.tsx#L39>) | С | language при создании |
| Ф31 | [ContactLab](<../../src/app/[locale]/(agent)/agent/contacts/ContactLab.tsx#L72>) | С | value.{key}, reason.{key} при оценке |
| Ф32 | [ContactLab](<../../src/app/[locale]/(agent)/agent/contacts/ContactLab.tsx#L96>) | С | value.{key}, reason.{key} при повторной оценке |
| Ф36 | [Conversation](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L237>) | С | reply для шага staff, identityMethod, recording для звонка, feedback, agreementMessage для подтверждения |
| Ф38 | [Conversation](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L402>) | С | outcome, careReason, {name}type и {name}owner для действий, ownerId (имя) |
| Ф41 | [Conversation](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx#L472>) | С | ownerId (имя) при передаче |
| Ф43 | [Filters](<../../src/app/[locale]/(agent)/agent/contacts/Filters.tsx#L49>) | С | ввод search, orgId, ownerId (имя), goal, channel, category, status, contactLanguage, result |
| Ф46 | [Campaigns](<../../src/app/[locale]/(agent)/agent/contacts/Management.tsx#L74>) | С | ввод find, purpose, source, member |
| Ф49 | [Quality](<../../src/app/[locale]/(agent)/agent/contacts/Quality.tsx#L265>) | С | {k}.messageId, messageId, speaker, language при оценке или споре |
| Ф51 | [QualityQueue](<../../src/app/[locale]/(agent)/agent/contacts/QualityQueue.tsx#L48>) | С | ввод find, channel, reviewStatus, sample, orgId, team, agentId, goal, outcome |
| Ф52 | [ScriptDirectory](<../../src/app/[locale]/(agent)/agent/contacts/ScriptDirectory.tsx#L60>) | С | ввод find, categoryGoal, medium, state |
| Ф54 | [CreateTask](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L35>) | С | TaskRecipient, ownerId (имя) при создании |
| Ф56 | [Tasks](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L128>) | С | scope при блокировке |
| Ф59 | [Tasks](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L224>) | С | Participant в существующей задаче, только её организация |
| Ф65 | [Tasks](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L266>) | С | outcome при фиксации попытки |
| Ф66 | [Tasks](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx#L280>) | С | ownerId (имя) при назначении |
| Ф68 | [StatusEditor](<../../src/app/[locale]/(agent)/agent/dev-tasks/StatusEditor.tsx#L23>) | С | status (текст) |
| Ф69 | [TaskFilters](<../../src/app/[locale]/(agent)/agent/dev-tasks/TaskFilters.tsx#L31>) | С | ввод q |
| Ф71 | [TaskPanel](<../../src/app/[locale]/(agent)/agent/dev-tasks/TaskPanel.tsx#L143>) | С | ввод find |
| Ф73 | [DigestsPage](<../../src/app/[locale]/(agent)/agent/digests/page.tsx#L52>) | С | ввод find, kind (текст), days (текст) |
| Ф78 | [AgentIdeaPage](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx#L325>) | С | moduleId (текст) |
| Ф82 | [AgentIdeasPage](<../../src/app/[locale]/(agent)/agent/ideas/page.tsx#L98>) | С | ввод q, status (текст), module (текст), order (текст) |
| Ф83 | [KbFilters](<../../src/app/[locale]/(agent)/agent/kb/KbFilters.tsx#L68>) | С | ввод q, space (текст), section (текст), отборы state, type, lang, owner, module, tag |
| Ф84 | [BulkBar](<../../src/app/[locale]/(agent)/agent/kb/_flow/BulkBar.tsx#L91>) | С | action (текст), spaceCode (текст), sectionId (текст), ownerId (имя), tagId (текст) |
| Ф85 | [FlowBar](<../../src/app/[locale]/(agent)/agent/kb/_flow/FlowBar.tsx#L51>) | С | reviewerId (текст) |
| Ф92 | [KbAttentionPage](<../../src/app/[locale]/(agent)/agent/kb/attention/page.tsx#L72>) | С | space (текст), reason (текст) |
| Ф93 | [BlockReviewPanel](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/BlockReviewPanel.tsx#L88>) | С | nextReviewerId (текст) |
| Ф95 | [BlockReviewPanel](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/BlockReviewPanel.tsx#L131>) | С | reviewerId (текст) |
| Ф96 | [KbBlockPage](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/page.tsx#L137>) | С | audience (текст) |
| Ф99 | [KbBlocksPage](<../../src/app/[locale]/(agent)/agent/kb/blocks/page.tsx#L124>) | С | spaceCode (текст), audience (текст), locale (текст) |
| Ф101 | [KbGapsPage](<../../src/app/[locale]/(agent)/agent/kb/gaps/page.tsx#L81>) | С | source (текст), module (текст), period (текст), status (текст) |
| Ф105 | [KbGlossaryPage](<../../src/app/[locale]/(agent)/agent/kb/glossary/page.tsx#L104>) | С | ввод q |
| Ф107 | [ImportForm](<../../src/app/[locale]/(agent)/agent/kb/imports/ImportForm.tsx#L34>) | С | spaceCode (текст), sectionId (текст), source (текст) |
| Ф110 | [KbLinksPage](<../../src/app/[locale]/(agent)/agent/kb/links/page.tsx#L55>) | С | space (текст) |
| Ф113 | [MediaUpload](<../../src/app/[locale]/(agent)/agent/kb/media/MediaUpload.tsx#L43>) | С | spaceCode (текст) |
| Ф114 | [KbMediaPage](<../../src/app/[locale]/(agent)/agent/kb/media/page.tsx#L73>) | С | space (текст), ввод q |
| Ф115 | [NewArticleForm](<../../src/app/[locale]/(agent)/agent/kb/new/NewArticleForm.tsx#L99>) | С | spaceCode (текст), sectionId (текст), type (текст), locale (текст), moduleId (текст), templateId (текст), aiRelease (текст) |
| Ф117 | [KbReadPage](<../../src/app/[locale]/(agent)/agent/kb/read/_view/KbReadPage.tsx#L78>) | С | ввод q |
| Ф120 | [KbReportPage](<../../src/app/[locale]/(agent)/agent/kb/report/page.tsx#L192>) | С | period (текст), status (текст), module (текст), space (текст), section (текст), tag (текст), lang (текст) |
| Ф123 | [KbReviewPage](<../../src/app/[locale]/(agent)/agent/kb/review/[number]/page.tsx#L118>) | С | nextReviewerId (текст) |
| Ф127 | [HelpSiteForm](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/HelpSiteForm.tsx#L56>) | С | accent (текст) |
| Ф128 | [LevelsTable](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/LevelsTable.tsx#L78>) | С | level (текст) |
| Ф129 | [LevelsTable](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/LevelsTable.tsx#L112>) | С | level (текст) |
| Ф130 | [LevelsTable](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/LevelsTable.tsx#L132>) | С | userId (имя), level (текст) |
| Ф131 | [PolicyForm](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/PolicyForm.tsx#L58>) | С | steps (текст) |
| Ф132 | [SectionEditPanel](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/SectionEditPanel.tsx#L117>) | С | parentId (текст) |
| Ф141 | [KbApiDocsPage](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/api/page.tsx#L200>) | С | releaseId (текст) |
| Ф142 | [KbSpacePage](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/page.tsx#L113>) | С | maxAudience (текст) |
| Ф150 | [TaskFilters](<../../src/app/[locale]/(agent)/agent/kb/tasks/TaskFilters.tsx#L33>) | С | ввод q |
| Ф153 | [KbTemplatesPage](<../../src/app/[locale]/(agent)/agent/kb/templates/page.tsx#L116>) | С | type (текст), locale (текст) |
| Ф154 | [KbTranslationsPage](<../../src/app/[locale]/(agent)/agent/kb/translations/page.tsx#L78>) | С | space (текст), lang (текст) |
| Ф155 | [ReportBody](<../../src/app/[locale]/(agent)/agent/metrics/_view/ContentReport.tsx#L121>) | С | type (текст), filter (текст) |
| Ф156 | [KnowledgeDashboard](<../../src/app/[locale]/(agent)/agent/metrics/_view/KnowledgeDashboard.tsx#L98>) | С | module (текст), language (текст), source (нат.) |
| Ф157 | [controls](<../../src/app/[locale]/(agent)/agent/metrics/_view/MetricsShell.tsx#L144>) | С | period (текст), line (текст) |
| Ф161 | [TezDashboard](<../../src/app/[locale]/(agent)/agent/metrics/_view/TezDashboard.tsx#L94>) | С | module (текст), channel (текст), language (текст) |
| Ф162 | [VersionPicker](<../../src/app/[locale]/(agent)/agent/metrics/_view/VersionPicker.tsx#L22>) | С | base (текст), catalog (текст) |
| Ф167 | [PilotMetricsPage](<../../src/app/[locale]/(agent)/agent/metrics/pilot/page.tsx#L68>) | С | period (текст) |
| Ф169 | [OrgFilters](<../../src/app/[locale]/(agent)/agent/organizations/OrgFilters.tsx#L37>) | С | ввод q |
| Ф176 | [Timeline](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgChannels.tsx#L59>) | С | ввод memberQuery, person для общей истории, channel, kind, owner, outcome |
| Ф177 | [Timeline](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgChannels.tsx#L153>) | С | person (имя), basis (текст) |
| Ф179 | [OrgPeople](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx#L99>) | С | ввод mq |
| Ф183 | [OrgSettings](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSettings.tsx#L63>) | С | category (текст) |
| Ф191 | [PlaybooksPage](<../../src/app/[locale]/(agent)/agent/playbooks/page.tsx#L112>) | С | moduleId (текст), type (текст) |
| Ф193 | [ProblemFilters](<../../src/app/[locale]/(agent)/agent/problems/ProblemFilters.tsx#L35>) | С | ввод q |
| Ф199 | [TicketDesk](<../../src/app/[locale]/(agent)/agent/problems/[number]/TicketDesk.tsx#L85>) | С | ввод find |
| Ф200 | [headerActions](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx#L119>) | С | status (текст) |
| Ф202 | [signaturesCard](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx#L206>) | С | signature (текст) |
| Ф206 | [toolbar](<../../src/app/[locale]/(agent)/agent/queues/page.tsx#L193>) | С | ввод q, sort (текст), priority (текст), status (текст), assignee (имя), channel (текст), ввод orgq, tag (текст) |
| Ф208 | [QueuesPage](<../../src/app/[locale]/(agent)/agent/queues/page.tsx#L425>) | С | audience (текст) |
| Ф211 | [Shift](<../../src/app/[locale]/(agent)/agent/queues/shift/page.tsx#L76>) | С | userId (имя), source (текст) |
| Ф214 | [BindPanel](<../../src/app/[locale]/(agent)/agent/queues/unidentified/BindPanel.tsx#L74>) | С | ввод q |
| Ф218 | [ReleaseForm](<../../src/app/[locale]/(agent)/agent/releases/ReleaseForm.tsx#L112>) | С | по месту (условно), ReleaseSuggestions |
| Ф219 | [ReleaseTable](<../../src/app/[locale]/(agent)/agent/releases/ReleaseTable.tsx#L41>) | С | ввод q |
| Ф221 | [Editor](<../../src/app/[locale]/(agent)/agent/settings/agents/TokenForm.tsx#L70>) | А | ввод без имени (data-tool-search), поиск по подписи и коду инструмента |
| Ф222 | [AgentsSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/agents/page.tsx#L77>) | А | ввод find (текст) |
| Ф225 | [AuditToolbar](<../../src/app/[locale]/(agent)/agent/settings/audit/AuditToolbar.tsx#L48>) | А | ввод object (точный), author (имя), type (текст), ActionFields |
| Ф226 | [ChannelDirectory](<../../src/app/[locale]/(agent)/agent/settings/channels/ChannelDirectory.tsx#L67>) | А | ввод find, kind (текст) |
| Ф237 | [GroupsSection](<../../src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx#L71>) | С, care/admin | ввод find |
| Ф238 | [GroupsSection](<../../src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx#L116>) | С, care/admin | lang (текст) |
| Ф240 | [GroupsSection](<../../src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx#L155>) | С, care/admin | ввод gq для поиска организации |
| Ф242 | [ProfileForm](<../../src/app/[locale]/(agent)/agent/settings/channels/ProfileForm.tsx#L25>) | А | purpose (текст), queue (текст), helpSiteId (текст) |
| Ф256 | [FunctionCard](<../../src/app/[locale]/(agent)/agent/settings/functions/FunctionCard.tsx#L62>) | А | value (текст) |
| Ф260 | [HrmSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/hrm/page.tsx#L119>) | А | ввод find, вкладки, фильтр связи, сброс |
| Ф261 | [Preference](<../../src/app/[locale]/(agent)/agent/settings/knowledge/Preference.tsx#L86>) | А | FindInView в поле allowed-domains при kind=links |
| Ф262 | [KnowledgeSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/knowledge/page.tsx#L86>) | А | ввод q, state (нат.), space (текст), lang (нат.), флажок verify |
| Ф263 | [MacroEditor](<../../src/app/[locale]/(agent)/agent/settings/macros/MacroEditor.tsx#L76>) | А | ActionRows, условные значения действий |
| Ф264 | [MacrosSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/macros/page.tsx#L89>) | А | ввод find, kind (текст) |
| Ф271 | [MailQueuePage](<../../src/app/[locale]/(agent)/agent/settings/mail/queue/page.tsx#L162>) | А | ввод q, template (текст) |
| Ф272 | [ModuleFields](<../../src/app/[locale]/(agent)/agent/settings/modules/ModuleFields.tsx#L37>) | А | parentId (текст) |
| Ф275 | [SettingsPage](<../../src/app/[locale]/(agent)/agent/settings/page.tsx#L79>) | А | ввод q |
| Ф276 | [RuleEditor](<../../src/app/[locale]/(agent)/agent/settings/rules/RuleEditor.tsx#L321>) | А | rule-event (текст), {labels.match} (нат.), {`${rowName}: ${labels.field}`} (условно), {`${rowName}: ${labels.operator}`} (условно), по месту (условно), OrgPick, MultiPick, ActionRows |
| Ф278 | [RulesSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/rules/page.tsx#L173>) | А | ввод find, event (текст) |
| Ф281 | [RuleEditor](<../../src/app/[locale]/(agent)/agent/settings/search/RuleEditor.tsx#L81>) | А | FindInView |
| Ф291 | [ServersPage](<../../src/app/[locale]/(agent)/agent/settings/servers/page.tsx#L45>) | А | ввод find |
| Ф293 | [CategoryForm](<../../src/app/[locale]/(agent)/agent/settings/sla/CategoryForm.tsx#L45>) | А | {`${priority}.kind`} (нат.) |
| Ф296 | [SlaPoliciesForm](<../../src/app/[locale]/(agent)/agent/settings/sla/SlaPoliciesForm.tsx#L164>) | А | {`${p}.kind`} (нат.), {`${p}.clock`} (нат.) |
| Ф297 | [WeekEditor](<../../src/app/[locale]/(agent)/agent/settings/sla/WeekEditor.tsx#L36>) | А | timeZone (текст) |
| Ф298 | [DirectoryToolbar](<../../src/app/[locale]/(agent)/agent/settings/staff/DirectoryToolbar.tsx#L52>) | А | ввод find, byRole, flag (текст), вкладки |
| Ф299 | [InviteStaffForm](<../../src/app/[locale]/(agent)/agent/settings/staff/InviteStaffForm.tsx#L15>) | А | role (текст) |
| Ф309 | [StaffSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/staff/page.tsx#L335>) | А | RoleFields, role (текст) |
| Ф312 | [MergePanel](<../../src/app/[locale]/(agent)/agent/settings/tags/MergePanel.tsx#L43>) | А | to (текст) |
| Ф314 | [TagFilters](<../../src/app/[locale]/(agent)/agent/settings/tags/TagFilters.tsx#L21>) | А | ввод find, color, sort (нат.) |
| Ф315 | [Editor](<../../src/app/[locale]/(agent)/agent/settings/templates/TemplateFields.tsx#L78>) | А | moduleId (текст) |
| Ф316 | [TemplatesSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/templates/page.tsx#L91>) | А | ввод q, module (текст), translation (нат.), состояние по ссылкам |
| Ф321 | [WebhooksSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/webhooks/page.tsx#L56>) | А | ввод find, адрес и код события без исправлений |
| Ф322 | [ContextBindingsForm](<../../src/app/[locale]/(agent)/agent/solutions/[number]/ContextBindingsForm.tsx#L72>) | С | {`${baseId}-module-${row.id}`} (условно), {`${baseId}-screen-${row.id}`} (условно) |
| Ф327 | [PlanPanel](<../../src/app/[locale]/(agent)/agent/solutions/[number]/_parts/PlanPanel.tsx#L34>) | С | ownerId (имя) |
| Ф340 | [AutoSaveSelect](<../../src/app/[locale]/(agent)/agent/tickets/[number]/AutoSaveSelect.tsx#L84>) | С | {name} (условно) |
| Ф343 | [Composer](<../../src/app/[locale]/(agent)/agent/tickets/[number]/Composer.tsx#L457>) | С | MentionPicker composer-mentions, TemplatePicker composer-templates, channelThreadId (текст), resolution (текст), ArticlePicker |
| Ф344 | [body](<../../src/app/[locale]/(agent)/agent/tickets/[number]/DevTaskBlock.tsx#L78>) | С | status (текст) |
| Ф347 | [FlagAiAnswer](<../../src/app/[locale]/(agent)/agent/tickets/[number]/FlagAiAnswer.tsx#L33>) | С | reason (текст) |
| Ф349 | [FreeAnswerBlock](<../../src/app/[locale]/(agent)/agent/tickets/[number]/FreeAnswerBlock.tsx#L95>) | С | reason (текст) |
| Ф355 | [PriorityField](<../../src/app/[locale]/(agent)/agent/tickets/[number]/PriorityField.tsx#L77>) | С | priority (текст) |
| Ф356 | [SnoozeControl](<../../src/app/[locale]/(agent)/agent/tickets/[number]/SnoozeControl.tsx#L36>) | С | preset (текст) |
| Ф360 | [TeamBody](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TeamBody.tsx#L108>) | С | {t.message} (нат.) |
| Ф371 | [StaffTicketForm](<../../src/app/[locale]/(agent)/agent/tickets/new/StaffTicketForm.tsx#L301>) | Л | ввод new-author, authorId (особ.), assigneeId (имя) |
| Ф372 | [NewTicketForClientPage](<../../src/app/[locale]/(agent)/agent/tickets/new/page.tsx#L113>) | Л | ввод q |
| Ф383 | [RatePage](<../../src/app/[locale]/(auth)/rate/page.tsx#L63>) | Г | reason (текст) |
| Ф394 | [DescribeBox](<../../src/app/[locale]/(portal)/DescribeBox.tsx#L65>) | К | Suggestions |
| Ф399 | [EditIdeaForm](<../../src/app/[locale]/(portal)/ideas/[number]/edit/EditIdeaForm.tsx#L59>) | К | moduleId (текст) |
| Ф402 | [Fields](<../../src/app/[locale]/(portal)/ideas/new/NewIdeaForm.tsx#L147>) | К | moduleId (текст), SimilarIdeas |
| Ф403 | [ClientIdeasPage](<../../src/app/[locale]/(portal)/ideas/page.tsx#L96>) | К | ввод q, module (текст) |
| Ф406 | [OrgPage](<../../src/app/[locale]/(portal)/org/page.tsx#L142>) | К | ввод mq |
| Ф417 | [ClientTicketsPage](<../../src/app/[locale]/(portal)/tickets/(list)/page.tsx#L95>) | К | ввод q, status (текст), type (текст) |
| Ф425 | [Fields](<../../src/app/[locale]/(portal)/tickets/new/NewTicketForm.tsx#L233>) | К | Suggestions, ModulePicker |
| Ф428 | [FilterBar](<../../src/ui/components/FilterBar.tsx#L86>) | А, Д | ввод {name} |
| Ф432 | [SearchField](<../../src/ui/components/SearchField.tsx#L96>) | А, В, Г, Д, З, К, Л, С | ввод {name} |
| Ф437 | [SearchBox](<../../src/ui/kb/SearchBox.tsx#L170>) | Г, К | ввод q |
| Ф446 | [ReportView](<../../src/ui/widget/ReportView.tsx#L319>) | В | widget-module (текст) |
| Д49 | [ReusablePicker](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/ReusablePicker.tsx#L67>) | С | ввод {searchId} |
| Д50 | [ArticlePicker](<../../src/app/[locale]/(agent)/agent/tickets/[number]/ArticlePicker.tsx#L104>) | С | ввод {listId} |
| Д51 | [Composer](<../../src/app/[locale]/(agent)/agent/tickets/[number]/Composer.tsx#L777>) | С | resolution (текст) |
| Д60 | [TransferDialog](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TransferDialog.tsx#L70>) | С | reason (текст) |
| Д67 | [CommandPalette](<../../src/ui/agent/CommandPalette.tsx#L94>) | С, оболочка | ввод palette-list |
| Д71 | [SearchSelect](<../../src/ui/components/SearchSelect.tsx#L46>) | А, В, Г, Д, З, К, Л, С | ввод {id} |

**Остальные места.** В 307 формах и 67 диалогах, панелях и подтверждениях при таком обходе нет прямого элемента поиска или выбора. Для них исключён только прямой ввод в самом месте. Подключаемые компоненты, права на действия, формы редактирования и условные ветки требуют отдельной сверки.

Ф1-2,5-11,14,16,19-22,25-26,28,30,33-35,37,39-40,42,44-45,47-48,50,53,55,57-58,60-64,67,70,72,74-77,79-81,86-91,94,97-98,100,102-104,106,108-109,111-112,116,118-119,121-122,124-126,133-140,143-149,151-152,158-160,163-166,168,170-175,178,180-182,184-190,192,194-198,201,203-205,207,209-210,212-213,215-217,220,223-224,227-236,239,241,243-255,257-259,265-270,273-274,277,279-280,282-290,292,294-295,300-308,310-311,313,317-320,323-326,328-339,341-342,345-346,348,350-354,357-359,361-370,373-382,384-393,395-398,400-401,404-405,407-416,418-424,426-427,429-431,433-436,438-445,447 Д1-48,52-59,61-66,68-70,72-73

## Элементы в отдельных компонентах

Эти вызовы находятся за пределами самой JSX-разметки перечисленных мест. Ссылка ведёт к первому элементу в компоненте. Для Select действуют те же условия открытия диалога. Повторное использование общего компонента не увеличивает число форм.

| Компонент | Коды страниц по импортам | Группа | Поля или вызовы |
|---|---|---|---|
| [fields](<../../src/app/[locale]/(agent)/agent/announcements/page.tsx#L87>) | p026 | С | kind (текст), audience (текст), serverId (текст), moduleId (текст) |
| [AgentAnnouncementsPage](<../../src/app/[locale]/(agent)/agent/announcements/page.tsx#L158>) | p026 | С | SearchField find |
| [choice](<../../src/app/[locale]/(agent)/agent/candidates/CandidateFilters.tsx#L28>) | p027 | С | {name} (условно), module, lang, focus, sort |
| [AgentCandidatePage](<../../src/app/[locale]/(agent)/agent/candidates/[id]/page.tsx#L267>) | p032 | С | reason (текст) |
| [controls](<../../src/app/[locale]/(agent)/agent/chats/ChatInbox.tsx#L72>) | p028, p106 | Л, С | ввод по месту, по месту (условно) |
| [QuickFilters](<../../src/app/[locale]/(agent)/agent/client-care/CareControls.tsx#L45>) | p023, p022 | С | ownerId (имя) |
| [OrgPicker](<../../src/app/[locale]/(agent)/agent/client-care/CareControls.tsx#L79>) | p023, p022 | С | ввод по месту, orgId (особ., имя) |
| [CarePage](<../../src/app/[locale]/(agent)/agent/client-care/page.tsx#L104>) | p022 | С | OrgPicker, reason, ownerId для дежурного |
| [Choice](<../../src/app/[locale]/(agent)/agent/client-care/view.tsx#L47>) | p030, p023, p022, p160, p161, p162, p163, p048, p047, p106 | А, Л, С | {name} (условно) |
| [choice](<../../src/app/[locale]/(agent)/agent/code-knowledge/CodeFilters.tsx#L21>) | p035 | З | {name} (условно), module, kind, change |
| [CodeEntryPage](<../../src/app/[locale]/(agent)/agent/code-knowledge/[key]/page.tsx#L195>) | p036 | З | kind (текст) |
| [CampaignSource](<../../src/app/[locale]/(agent)/agent/contacts/CampaignControls.tsx#L45>) | p163 | С | mode (текст), goal (текст), scriptId (текст) |
| [DialogueEditor](<../../src/app/[locale]/(agent)/agent/contacts/Dialogue.tsx#L47>) | p163, p048, p047 | С | focus (нат.), speaker (нат.) |
| [OrganizationChoices](<../../src/app/[locale]/(agent)/agent/contacts/Form.tsx#L61>) | p030, p163, p048, p047, p106 | Л, С | ввод по месту |
| [Participant](<../../src/app/[locale]/(agent)/agent/contacts/Participant.tsx#L58>) | p163 | С | ввод personSearch, personId (особ., имя) |
| [TaskRecipient](<../../src/app/[locale]/(agent)/agent/contacts/Participant.tsx#L108>) | p163 | С | ввод по месту, orgId (особ., имя), Participant при выборе организации |
| [ScriptChoice](<../../src/app/[locale]/(agent)/agent/contacts/ScriptChoices.tsx#L18>) | p030, p163, p048, p047, p106 | Л, С | choice (текст) |
| [Replacement](<../../src/app/[locale]/(agent)/agent/contacts/ScriptChoices.tsx#L41>) | p030, p163, p048, p047, p106 | Л, С | goal (текст), manualScriptId (текст) |
| [ChecklistRules](<../../src/app/[locale]/(agent)/agent/contacts/ScriptEditor.tsx#L224>) | p163 | С | {check_ + key} (условно) |
| [ScriptEditor](<../../src/app/[locale]/(agent)/agent/contacts/ScriptEditor.tsx#L413>) | p163 | С | по месту (условно), {step.key+.+answer} (условно), {k} (условно) |
| [choice](<../../src/app/[locale]/(agent)/agent/dev-tasks/TaskFilters.tsx#L23>) | p040 | С | {name} (условно), scope, tracker |
| [Choice](<../../src/app/[locale]/(agent)/agent/kb/KbFilters.tsx#L27>) | p089 | С | {name} (условно), state, type, lang, owner, module, tag |
| [KbAttentionPage](<../../src/app/[locale]/(agent)/agent/kb/attention/page.tsx#L65>) | p103 | С | SearchField find |
| [KbBlocksPage](<../../src/app/[locale]/(agent)/agent/kb/blocks/page.tsx#L62>) | p091 | С | SearchField find |
| [KbCommentsPage](<../../src/app/[locale]/(agent)/agent/kb/comments/page.tsx#L60>) | p097 | С | SearchField find |
| [KbGapsPage](<../../src/app/[locale]/(agent)/agent/kb/gaps/page.tsx#L76>) | p099 | С | SearchField find |
| [KbImportsPage](<../../src/app/[locale]/(agent)/agent/kb/imports/page.tsx#L68>) | p104 | С | locale (текст) |
| [KbLinksPage](<../../src/app/[locale]/(agent)/agent/kb/links/page.tsx#L52>) | p102 | С | SearchField find |
| [KbSpacesPage](<../../src/app/[locale]/(agent)/agent/kb/spaces/page.tsx#L48>) | p086 | С | SearchField find |
| [choice](<../../src/app/[locale]/(agent)/agent/kb/tasks/TaskFilters.tsx#L26>) | p096 | С | {name} (условно), group, priority, state, lang, sort |
| [KbTemplatesPage](<../../src/app/[locale]/(agent)/agent/kb/templates/page.tsx#L58>) | p094 | С | SearchField find |
| [KbTranslationsPage](<../../src/app/[locale]/(agent)/agent/kb/translations/page.tsx#L60>) | p100 | С | SearchField find |
| [ApiComparison](<../../src/app/[locale]/(agent)/agent/metrics/_view/ApiComparison.tsx#L79>) | p164, p165, p166, p105 | С | VersionPicker |
| [ReleaseDashboard](<../../src/app/[locale]/(agent)/agent/metrics/_view/ReleaseDashboard.tsx#L149>) | p164, p165, p166, p105 | С | reason (текст) |
| [FollowUp](<../../src/app/[locale]/(agent)/agent/metrics/_view/ReleaseDashboard.tsx#L213>) | p164, p165, p166, p105 | С | outcome (текст) |
| [RepeatPanel](<../../src/app/[locale]/(agent)/agent/metrics/_view/RepeatPanel.tsx#L108>) | p012 | С | verdict (текст) |
| [fields](<../../src/app/[locale]/(agent)/agent/metrics/_view/ReviewWorkspace.tsx#L63>) | p164, p165, p166 | С | checks (текст) |
| [outcome](<../../src/app/[locale]/(agent)/agent/metrics/_view/ReviewWorkspace.tsx#L69>) | p164, p165, p166 | С | outcome (текст) |
| [workspace](<../../src/app/[locale]/(agent)/agent/metrics/_view/ReviewWorkspace.tsx#L107>) | p164, p165, p166 | С | moduleId (текст), type (текст) в проверке документов, только manager |
| [workspace](<../../src/app/[locale]/(agent)/agent/metrics/_view/ReviewWorkspace.tsx#L187>) | p164, p165, p166 | С | space (текст), audience (нат.) в проверке API |
| [SupportingMaterials](<../../src/app/[locale]/(agent)/agent/metrics/_view/SupportingMaterials.tsx#L223>) | p164, p165, p166 | С | checks (текст) |
| [StaffTable](<../../src/app/[locale]/(agent)/agent/metrics/staff/StaffTable.tsx#L29>) | p015 | С | ввод по месту |
| [StaffNotificationsPage](<../../src/app/[locale]/(agent)/agent/notifications/page.tsx#L34>) | p044 | С | SearchField find |
| [OrgFilters.picker](<../../src/app/[locale]/(agent)/agent/organizations/OrgFilters.tsx#L26>) | p046 | С | {field} (условно), server, category, people, sort |
| [RecentTickets.picker](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/RecentTickets.tsx#L118>) | p048, p047 | С | {`recent-${key}`} (условно), status, source |
| [RecentTickets](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/RecentTickets.tsx#L118>) | p048, p047 | С | ввод по месту |
| [GuideLibrary](<../../src/app/[locale]/(agent)/agent/playbooks/GuideLibrary.tsx#L90>) | p049 | С | ввод guide-query, guide-scope (текст), guide-type (текст), по месту (условно) |
| [choice](<../../src/app/[locale]/(agent)/agent/problems/ProblemFilters.tsx#L27>) | p039 | С | {name} (условно), module, kind, visibility, sort |
| [OutageTab](<../../src/app/[locale]/(agent)/agent/problems/[number]/OutageTab.tsx#L62>) | p041 | С | kind (текст), severity (текст), serverId (текст) |
| [AgentProblemPage](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx#L340>) | p041 | С | moduleId (текст) |
| [AgentProblemsPage](<../../src/app/[locale]/(agent)/agent/problems/page.tsx#L92>) | p039 | С | moduleId (текст) |
| [BulkControls](<../../src/app/[locale]/(agent)/agent/queues/BulkBar.tsx#L187>) | p050 | С | action (текст), assigneeId (имя), reason (текст) |
| [ThanksPage](<../../src/app/[locale]/(agent)/agent/queues/thanks/page.tsx#L38>) | p051 | С | SearchField find |
| [UnidentifiedPage](<../../src/app/[locale]/(agent)/agent/queues/unidentified/page.tsx#L64>) | p052 | С | SearchField find |
| [choice](<../../src/app/[locale]/(agent)/agent/releases/ReleaseTable.tsx#L31>) | p105 | С | {field} (условно), audience, moduleId, kind |
| [ReleaseWorkPanel](<../../src/app/[locale]/(agent)/agent/releases/ReleaseWorkPanel.tsx#L85>) | p105 | С | ввод по месту |
| [SettingsGroupSelect](<../../src/app/[locale]/(agent)/agent/settings/SettingsGroupSelect.tsx#L9>) | p053 | А | group (текст) |
| [AiTabForm](<../../src/app/[locale]/(agent)/agent/settings/ai/AiTabForm.tsx#L124>) | p058 | А | локальный фильтр настроек, data-ai-filter |
| [AiSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/ai/page.tsx#L380>) | p058 | А | freeMode (текст), {purpose} (условно) |
| [ExtensionDirectory](<../../src/app/[locale]/(agent)/agent/settings/channels/ExtensionDirectory.tsx#L22>) | p065 | А | ввод по имени (текст) и внутреннему номеру (literal) |
| [AddressLimits](<../../src/app/[locale]/(agent)/agent/settings/mail/AddressLimits.tsx#L33>) | p064 | А | ввод по адресу, ID зависит от списка |
| [ActionRows](<../../src/app/[locale]/(agent)/agent/settings/rules/ActionRows.tsx#L145>) | p062, p063, p068, p069 | А | выбор вида действия с динамическим ID при sequence, два условных выбора значения |
| [MultiPick](<../../src/app/[locale]/(agent)/agent/settings/rules/RuleEditor.tsx#L151>) | p068, p069 | А | по месту (условно) |
| [OrgPick](<../../src/app/[locale]/(agent)/agent/settings/rules/RuleEditor.tsx#L210>) | p068, p069 | А | ввод по месту |
| [SearchSettings](<../../src/app/[locale]/(agent)/agent/settings/search/SearchSettings.tsx#L130>) | p056 | А | collection (нат.), шесть коллекций из SEARCH_COLLECTIONS. Выбор доступен при включённом Typesense и доступной очереди, пока нет обновления статуса и активной задачи переиндексации. ConfirmDialog передаёт выбранную коллекцию в indexAction. |
| [ReviewPanel](<../../src/app/[locale]/(agent)/agent/solutions/[number]/ReviewPanel.tsx#L334>) | p083 | С | publish-urgent-reviewer (текст) |
| [WorkspaceBody](<../../src/app/[locale]/(agent)/agent/solutions/[number]/SolutionWorkspace.tsx#L1068>) | p083 | С | ReusablePicker, MediaPicker |
| [PropertiesPanel](<../../src/app/[locale]/(agent)/agent/solutions/[number]/_parts/PropertiesPanel.tsx#L29>) | p083 | С | TagsPicker |
| [Header](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/Header.tsx#L55>) | p083 | С | solution-module (текст), solution-type (текст), solution-space (текст), solution-section (текст) |
| [History](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/History.tsx#L234>) | p083 | С | rollback-follow-up (текст), compare-from (текст), compare-to (текст) |
| [MediaPicker](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/MediaPicker.tsx#L53>) | p083 | С | ввод media-picker-search |
| [MacroMenuContent](<../../src/app/[locale]/(agent)/agent/tickets/[number]/MacroMenuContent.tsx#L46>) | p106 | С | ввод по месту |
| [resolveForm](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketHeaderActions.tsx#L72>) | p106 | С | resolution (текст) |
| [ThreadHistory](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketWorkspace.tsx#L53>) | p106 | С | FindInView |
| [select](<../../src/app/[locale]/(agent)/agent/tickets/new/StaffTicketForm.tsx#L260>) | p107 | Л | {name} (условно), type, impact, priority, moduleId, visibility, locale |
| [intake](<../../src/app/[locale]/(agent)/agent/tickets/new/StaffTicketForm.tsx#L276>) | p107 | Л | intakeChannel (текст) |
| [sections](<../../src/app/[locale]/(dev)/dev/ui/page.tsx#L133>) | p118 | Д | SearchField {search- + zone}, demo (текст) |
| [AnnouncementsPage](<../../src/app/[locale]/(portal)/announcements/page.tsx#L32>) | p145 | К | SearchField find |
| [HelpHomePage](<../../src/app/[locale]/(portal)/help/(home)/page.tsx#L43>) | p132 | К | SearchBox |
| [PortalSearchBox](<../../src/app/[locale]/(portal)/help/_reader/HelpJourney.tsx#L39>) | p132, p134, p133, p136 | К | SearchBox |
| [ClientReleasesPage](<../../src/app/[locale]/(portal)/help/releases/page.tsx#L28>) | p003 | К | SearchField find |
| [ClientNotificationsPage](<../../src/app/[locale]/(portal)/notifications/page.tsx#L30>) | p142 | К | SearchField find |
| [ProblemsPage](<../../src/app/[locale]/(portal)/problems/page.tsx#L40>) | p146 | К | SearchField find |
| [history](<../../src/app/[locale]/(portal)/tickets/[number]/page.tsx#L364>) | p150 | К | FindInView |
| [ModulePicker](<../../src/app/[locale]/(portal)/tickets/new/ModulePicker.tsx#L56>) | p151 | К | ввод по месту, moduleId (особ.) |
| [SiteSearchPage](<../../src/app/[locale]/(public)/embed/site-search/page.tsx#L19>) | p122 | Г | SearchBox |
| [SiteHome](<../../src/app/[locale]/(public)/kb/_site/SiteHome.tsx#L51>) | p158, p153 | Г | SearchBox |
| [KbArticlePage](<../../src/app/[locale]/(public)/kb/a/[ref]/page.tsx#L108>) | p155 | Г | SearchBox |
| [KbLayout](<../../src/app/[locale]/(public)/kb/layout.tsx#L26>) | Оболочка | Г | SearchBox |
| [KbHomePage](<../../src/app/[locale]/(public)/kb/page.tsx#L77>) | p153 | Г | SearchBox |
| [KbSectionPage](<../../src/app/[locale]/(public)/kb/s/[ref]/page.tsx#L65>) | p154 | Г | SearchBox |
| [ReleasesPage](<../../src/app/[locale]/(public)/releases/page.tsx#L25>) | p001 | Г | SearchField find |
| [FindInView](<../../src/ui/components/FindInView.tsx#L90>) | p055, p056, p106, p124, p126, p127, p150, p123 | А, В, Г, К, С | ввод по месту |
| [ExportControls](<../../src/ui/reader/ExportControls.tsx#L80>) | p087, p083, p134, p133 | К, С | {selectId} (условно) |
| [SiteChat](<../../src/ui/site-chat/SiteChat.tsx#L453>) | p123 | Г | FindInView |
| [HelpContent](<../../src/ui/widget/HelpView.tsx#L134>) | p121, p127 | В | ввод widget-help-search |
| [TicketView](<../../src/ui/widget/TicketView.tsx#L348>) | p124, p126, p127 | В | FindInView |
| [TicketsView](<../../src/ui/widget/TicketsView.tsx#L38>) | p125, p127 | В | ввод по месту |
| [CareDetail](<../../src/app/[locale]/(agent)/agent/client-care/[caseId]/page.tsx#L222>) | p023 | С, care/admin | channel, reason при контакте, ownerId при назначении, outcome при исключении |
| [Report](<../../src/app/[locale]/(agent)/agent/contacts/Report.tsx#L74>) | p163 | С, manager | orgId, ownerId, campaignId |
| [Параметры контакта](<../../src/app/[locale]/(agent)/agent/contacts/view.tsx#L51>) | p030, p163, p048, p047, p106 | Л, С | contactLanguage, goal |
| [ActionFields](<../../src/app/[locale]/(agent)/agent/settings/audit/ActionFields.tsx#L39>) | p054 | А | group ограничивает доступные action |
| [HolidaysForm](<../../src/app/[locale]/(agent)/agent/settings/sla/HolidaysForm.tsx#L76>) | p073 | А | {id}-kind (нат.), только в строках календаря |
| [FilterSelect](<../../src/app/[locale]/(agent)/agent/settings/staff/FilterSelect.tsx#L11>) | p074 | А | byRole, flag с отправкой формы, flag скрыт при pending |
| [RoleFields](<../../src/app/[locale]/(agent)/agent/settings/staff/RoleFields.tsx#L33>) | p074 | А | role при редактировании, доступные роли задаёт сервер |
| [TicketSidebar](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketSidebar.tsx#L208>) | p106 | С | AutoSaveSelect для assigneeId (имя), type и moduleId, при доступном изменении |
| [KbRedirectsPage](<../../src/app/[locale]/(agent)/agent/kb/redirects/page.tsx#L52>) | p180 | А | SearchField find |
| [KbReportPage](<../../src/app/[locale]/(agent)/agent/kb/report/page.tsx#L188>) | p176 | С | SearchField find |
| [KbApiDocsPage](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/api/page.tsx#L185>) | p178 | С | locale (текст) |
| [ReviewerSelect](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/api/page.tsx#L229>) | p178 | С | {name} (условно) |
| [KbTagsPage](<../../src/app/[locale]/(agent)/agent/kb/tags/page.tsx#L57>) | p179 | С | SearchField find |
| [ModulesSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/modules/page.tsx#L114>) | p183 | А | SearchField find |
| [SlaPoliciesForm](<../../src/app/[locale]/(agent)/agent/settings/sla/SlaPoliciesForm.tsx#L281>) | p073 | А | sla-preview-category (текст) |
| [moreSections](<../../src/app/[locale]/(dev)/dev/ui/more-sections.tsx#L89>) | p118 | Д | SearchInput find, FilterBar, kind (текст) |
| [SearchInput](<../../src/ui/components/SearchInput.tsx#L21>) | p059, p070, p079, p118 | А, Д | ввод по месту |
| [SectionsTree](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/SectionsTree.tsx#L153>) | p087 | С | parentId (текст) внутри KeptForm |

**Граница проверки.** Инвентаризация не определяет все элементы, создаваемые в рантайме, доступность по состоянию записи, полноту данных из API и фактические значения динамических атрибутов. Отметки о прохождении отдельных тестов относятся только к перечисленным сценариям. Проверка всех вложенных веток остаётся открытой.

## Условные ветки повторной проверки

Единица проверки здесь одна операция поиска или выбора на отдельной странице и в определённой ветке. Строка ввода и список одного подбора составляют одну операцию. Изменение прав, пустая выдача и сброс проверяют ту же операцию. После дополнительного ревью в набор входят 37 операций на 23 страницах. До расширения было 31 на 22 страницах. Добавлены две операции на каждой из p083, p089 и p090. Проверки имени и номера в p057 и скрытого модуля в p077 уточняют уже учтённые операции. Это проверяемый объём этого набора, без переноса результата на другие строки реестра. Связанные прогоны фиксируются в [листе приёмки](SRCH1-acceptance.md) и [протоколе](SRCH1-report.md).

### Выбор модуля

В исходниках 14 вхождений с именем moduleId, включая вызовы обёрток. Одна разметка TemplateFields используется на двух страницах. Получаются 15 веток. Для 14 обычных списков [pickBeyondFirstPage](../../tests/e2e/helpers/srch1-picker.ts) в [проверках списков](../../tests/e2e/srch1-lists.spec.ts) проверяет отсутствие постороннего отключённого модуля, ноль совпадений, отбор по подписи до первых 40 строк, прежний ID до Enter, затем выбранные подпись и ID в FormData. После повторного открытия проверяются пустая строка, Escape и возврат исходного ID. У p151 отдельный сценарий. Профиль text действует на переданные подписи. Этот набор проверяет один реальный ID за первой порцией на каждую ветку, сохранение в БД отдельно оговорено.

| Страница | Компонент и поле | Роль, условие и граница данных | Начало сценария |
|---|---|---|---|
| p010 | AgentIdeaPage, #edit-module | Администратор раскрывает редактирование идеи на модерации. Первая линия без этой формы. Только активные модули. | p010 |
| p026 | AgentAnnouncementsPage, #ann-module | Администратор выбирает аудиторию module, затем all. Поле скрыто вне выбора модуля. | p039 |
| p039 | AgentProblemsPage, #problem-new-module | Вторая линия создаёт проблему. У первой линии нет формы создания. | p039 |
| p041 | AgentProblemPage, #problem-module | Администратор редактирует описание проблемы. Первая линия может только читать карточку. | p010 |
| p049 | PlaybooksPage, #regulation-module | Администратор с canKeepPlaybooks. В привязке видны только активные модули. | p039 |
| p077 | Editor в TemplateFields, moduleId | Администратор открывает шаблон. listModuleOptions допускает текущий неактивный модуль. Проверяется подпись «скрыт» у текущего модуля, исключение второго неактивного, выбор активного и возврат к исходному ID в FormData. | p010 |
| p078 | Editor в TemplateFields, #tpl-new-module | Администратор открывает новый шаблон без прежнего модуля. Случай копирования см. отдельно в дополнении для p076. | p039 |
| p090 | NewArticleForm, #kb-new-module | Автор базы знаний на первой линии открывает новую статью в доступном пространстве. | p039 |
| p105 | ReleaseTable, #release-moduleId | Администратор раскрывает условия фильтрации. Список активных модулей независим от порции релизов. | p010 |
| p106 | TicketSidebar, #ctl-module | Первая линия в обращении с правом записи. Сохранение и сброс сверяются в БД и после перезагрузки. | p106 |
| p107 | StaffTicketForm, #new-module | Первая линия раскрывает дополнительные поля. Поле автора остаётся пустым. | p039 |
| p139 | EditIdeaForm, #idea-module | Клиент редактирует собственную идею до завершения модерации. | p010 |
| p141 | Fields, #idea-module | Клиент открывает новую идею с действующим справочником. | p039 |
| p151 | ModulePicker, #field-module | Клиент ищет по всем полученным активным модулям до группировки недавних. Выбранное сохраняется при нуле, сброс убирает его, очистка возвращает список. Общего диалога и порции 40 здесь нет. | p039 |
| p165 | workspace, ReviewForm 1, moduleId | Проверка документов, управление языками и процессами. Только при уровне manager у пространства, закрытое пространство исключено. На p164 и p166 эта часть общей разметки не вызывается. | p086 |

### Другие поля

Здесь ещё 22 операции. Сценарии с номером страницы начинаются в [списках](../../tests/e2e/srch1-lists.spec.ts), кроме явно указанных ссылок. Проверка запрета для настроек выполняется отдельным входом первой линии.

| Страница | Поле или операция | Профиль, граница, выбор и сброс | Сценарий |
|---|---|---|---|
| p022 | OrgPicker, orgId | Удержание, разрешённые организации. Имя name, внешний код буквальной подстрокой. Ноль и очистка до выбора, отправка обращения по удержанию. | [RET1](../../tests/e2e/ret1-care.spec.ts) |
| p057 | find | Администратор. Имя name, роль text, почта и номер сотрудника literal до фильтра и подсчётов. Вкладка people, имя, роль, адрес, буквальный employeeId, ошибочный номер с лишней цифрой, ноль и очистка. | p057 |
| p073 | WeekEditor, timeZone | Администратор. text до первых 40 зон Intl, выбор дальней зоны, FormData, сброс без записи календаря. | p073 |
| p074 | find | Администратор. Перевод роли text до фильтра и вкладок. Возврат из истории, ноль и очистка. | p074 |
| p074 | byRole | Нативный выбор роли, отправка GET, исключение второй линии, сохранение на вкладке приглашений и сброс. | p074 |
| p074 | flag | Нативный выбор, проверка GET, переход в pending убирает флаг. При возврате фильтр пуст. | p074 |
| p083 | ContextBindingsForm, moduleCode | Автор статьи. По коду отсортированы активные модули moduleCatalog. Подбор text по локальной подписи до первых 40. Скрытый модуль исключён. Выбранный код после отправки проверяется перезагрузкой. | [Привязки](../../tests/e2e/kb-context-bindings.spec.ts) |
| p083 | ContextBindingsForm, screenCode | До выбора модуля недоступен. Подбор text до первых 40 экранов только выбранного модуля. Сохранение кода и смена родителя с очисткой проверены отдельными отправками и перезагрузками. Поля передают код из состояния строки, без FormData. | [Привязки](../../tests/e2e/kb-context-bindings.spec.ts) |
| p089 | BulkBar, ownerId | Автор отмечает три статьи. Только в действии owner. listStaffDirectory даёт активных сотрудников, name до первых 40, отключённый исключён. Выбор в FormData, смена действия убирает ID. | [Массовая операция](../../tests/e2e/kb-bulk.spec.ts) |
| p089 | BulkBar, tagId | Только в действии tag. listTags в границах прав на теги. text до первых 40, ноль и выбор в FormData. Возврат к тегам сбрасывает ID. Перед переносом нет ни ownerId, ни tagId. | [Массовая операция](../../tests/e2e/kb-bulk.spec.ts) |
| p089 | #kb-space | Вторая линия, управляет двумя пространствами. Недоступного значения нет, смена пространства сбрасывает раздел. | p086 |
| p089 | #kb-section | text внутри разрешённой группы до первых 40. Проверка ID в форме, Escape, сброс родительским выбором. | p086 |
| p090 | templateId | Автор статьи. listTemplates даёт доступные шаблоны. Локальный отбор по виду и языку, затем text до первых 40. После явного выбора ID в FormData смена вида или языка исключает прежнее значение. | [p090](../../tests/e2e/srch1-lists.spec.ts) |
| p090 | aiRelease | С включённой настройкой подготовки черновиков и источником release. publishedReleaseSources отдаёт опубликованные версии с заголовком. В пространстве clients внутренний релиз исключён. Версия за первой порцией, ноль, FormData, сброс, скрытие при смене источника. Форма не отправляется в модель. | [p090](../../tests/e2e/srch1-lists.spec.ts) |
| p090 | #kb-new-space | Выбор доступного для записи пространства. Третье пространство недоступно. | p086 |
| p090 | #kb-new-section | text до первых 40, при смене родителя остаётся пустое значение. | p086 |
| p106 | MacroMenuContent | Первая линия. text до отображения разрешённых макросов. Проверяются слова, раскладка, ноль и сброс. Исполнение макроса вне проверки. | [p106](../../tests/e2e/srch1.spec.ts) |
| p118 | demo | Локальная витрина. Доступность проверяется до показа и при выборе. В открытом подборе при изменении 9, 8, 9 вариантов сохраняется выбранный ID. | [p118](../../tests/e2e/srch1.spec.ts) |
| p163 | OrganizationChoices, ids | Администратор с доступом к кампании. name по разрешённым организациям до 50. Отмеченная строка остаётся в FormData, затем снимается. | [CC1](../../tests/e2e/helpers/srch1-contacts.ts) |
| p163 | TaskRecipient, orgId | Новая задача. name в пределах доступных организаций. Проверены чужая организация, порядок слов, сброс, смена получателя. | [CC1](../../tests/e2e/helpers/srch1-contacts.ts) |
| p163 | TaskRecipient, personId | Новая задача. Серверный поиск по участникам выбранной организации до 50, проверка чужого участника и ID за первой порцией, сброс при смене организации. | [CC1](../../tests/e2e/helpers/srch1-contacts.ts) |
| p163 | Tasks, setPerson | Существующая задача. До назначения сотрудник care без права выбора. После назначения доступ есть у владельца и руководителя. Поиск до 50, ноль, сброс и запись ID. После назначения участника выбор скрыт у обоих. | [CC1](../../tests/e2e/helpers/srch1-contacts.ts) |

**Что исключено из 37 операций.** В p057 привязка employeeId меняет запись. Её отдельный [сценарий Verifix](../../tests/e2e/int1-staff-kpi.spec.ts) проверяет привязку, номер и вкладки. В week и kpi при отсутствии связей строка поиска скрыта. На p073 даты и время задают часы работы, kind и clock выбирают из фиксированных единиц и режимов. Для них нет длинного справочника. У приглашений p074 отсутствует flag, поскольку состояния сотрудника у приглашения ещё нет. Редактирование role отдельная операция управления доступом. В p163 завершённая задача, активный контакт, установленный участник, начатый набор и статус verify исключают выбор setPerson. Эти ограничения проверяются по исходнику, в браузере здесь охвачены отсутствие владельца и наличие участника. Динамические ветки вне набора не засчитываются через импорт или общее поле.

### Дополнение после обновления тегов

При исходной проверке 31 операции нового интерфейса p075 ещё не было, поэтому его изменения учитываются отдельно. В локальной main после изменения p075 добавилась одна форма. Вместо общего SearchField и формы с выбором цвета в текущей нумерации используются Ф312 TagEditor с переключателями цвета и Ф313 TagFilters с полями find, color, sort. Номера последующих форм сдвинулись на единицу. Предыдущая сверка дала 415 форм и 453 вхождения. Считать новые поля проверенными по прежнему прогону нельзя.

[Проверка p075](../../tests/e2e/srch1-lists.spec.ts) открывает таблицу под администратором, сравнивает записи с разными цветами, проверяет поиск и возврат из истории, пустой результат, сохранение строки и цвета при выборе popular и очистку трёх параметров. [Сценарий настроек тегов](../../tests/e2e/settings-tags.spec.ts) отдельно проверяет цвет в редакторе, сохранение фильтра при правке и удаление с подтверждением.

### Дополнение после обновления шаблонов

В следующем изменении p076 к поиску по строке добавились два поля выбора. В реестре осталось 168 страниц, 416 форм и 67 диалогов. Число вхождений увеличилось с 454 до 456. Порядок кодов и номера Ф и Д сохранены. Дополнительный сценарий проверяется на версии с обновлёнными шаблонами, отдельно от предыдущего набора 37 операций.

- Поле q на p076 доступно администратору, когда есть шаблоны. [Сценарии настроек](../../tests/e2e/settings-templates.spec.ts) проверяют поиск по заголовку, коду и содержимому перевода, пустой результат, правку, копирование, фильтр недостающего перевода и сохранение состояния off. В списке показывается фрагмент найденного перевода.
- Поле module на p076 не совпадает по назначению с moduleId в редакторе. Для отбора listModuleOptions даёт активные модули и скрытые, уже используемые шаблонами. [Сценарий p076](../../tests/e2e/srch1-lists.spec.ts) сверяет видимость используемого скрытого и отсутствие постороннего. Подбор text по подписи идёт до первых 40. Проверяются ноль, выбор ID через Enter, данные формы и сброс. Отдельное значение shared предназначено для шаблонов без модуля.
- Поле translation на p076 задаёт одно из условий full, uz, en либо отсутствие ограничения. Быстрый подбор не требуется для четырёх значений. В p076 проверяются совместный отбор с модулем и строкой, выдача выключенного шаблона без перевода uz и общий сброс. При переходе к p078 через копирование шаблона со скрытым модулем этот модуль недоступен и ID пуст. Сохранение обычной копии проверяет отдельный сценарий настроек.

### Дополнение после обновления настроек

В реестре обновлены формы и ссылки на p061, p064, p065, p067 и p070. Подбор организации на p065 в Ф239 отмечен вручную по полю gq. В автоматический подсчёт ниже оно не входит, поскольку это обычный Input без type=search. Сверка разметки не подтверждает прохождение новых сценариев в браузере.

На p059 и p060 ссылка на Ф431 возникает по импорту usePendingSearch в DirectoryLink. Само поле find находится в Ф221 на p059. В Ф220 на обеих страницах [matchesTool](<../../src/app/[locale]/(agent)/agent/settings/agents/directory.ts>) ищет подстроку без учёта регистра в группах чтения и записи. Фильтр выбранных инструментов и строка поиска скрывают лишние флажки, сохраняя выбор при отправке формы.

### Дополнение 25.12.2026: новые страницы

После работ HDK3, HDC2 и HDR2 добавлены 18 страниц, коды p169-p186. Список решений p082 стал переадресацией на p089, показатели статей переехали на p176, создание базы на p177. Строки новых страниц составлены по коду. В [обход маршрутов](SRCH1-routes.md) и в браузерные проверки SRCH1 эти страницы не входили.

Номера Ф и Д перенесены на новую нумерацию по файлу, компоненту и действию. Сопоставлено 473 из 489 прежних мест, исчезло 16, добавлено 46. Документы, составленные раньше, ссылаются на прежние номера.

## Вхождения по компонентам

В [проверке](../../tests/unit/srch1-fields.test.ts) у каждого элемента есть файл, компонент, ближайшая форма или диалог и место в порядке обхода. Здесь нумерация начинается с единицы внутри файла для каждого типа контейнера. KeptForm и ReviewForm обозначают место передачи полей через children. Их внутренние формы учтены в общем реестре. Вызовы choice, picker и select и компоненты обёрток перечислены отдельно от мест, где создаётся сам элемент.

На 25.12.2026 учтено файлов: 210, вхождений: 490, групп: 262. Из них мест вывода Select, select или поискового Input: 313, вызовов Choice, FilterSelect, AutoSaveSelect и вспомогательных функций: 112, вызовов других составных компонентов: 65. Внутри контейнеров: 328, непосредственно в компонентах: 162. Без постоянного имени или ID остались места без атрибута: 74, с выражением: 39. Повторы учитываются по одному разу на каждое место в исходнике. Число элементов на экране зависит от данных и условий. Один ввод может иметь и вызов обёртки, и реализацию. Для результатов в браузере используются отдельные сценарии [листа приёмки](SRCH1-acceptance.md).

| Компонент | Ближайший контейнер или компонент | Элементы в порядке записи |
|---|---|---|
| [ReviewRowForm](<../../src/app/[locale]/(agent)/agent/ai-review/ReviewRowForm.tsx>) | Форма 1 | Select(result) |
| [AiReviewPage](<../../src/app/[locale]/(agent)/agent/ai-review/page.tsx>) | Форма 1 | Input(find), Select(reason), Select(decision) |
| [fields](<../../src/app/[locale]/(agent)/agent/announcements/page.tsx>) | в компоненте | Select(kind), Select(audience), Select(serverId), Select(moduleId) |
| [AgentAnnouncementsPage](<../../src/app/[locale]/(agent)/agent/announcements/page.tsx>) | в компоненте | SearchField(find) |
| [CallsPage](<../../src/app/[locale]/(agent)/agent/calls/page.tsx>) | Форма 1 | Input(q), Select(direction), Select(days) |
| [choice](<../../src/app/[locale]/(agent)/agent/candidates/CandidateFilters.tsx>) | в компоненте | Select({name}) |
| [CandidateFilters](<../../src/app/[locale]/(agent)/agent/candidates/CandidateFilters.tsx>) | Форма 1 | Input(q), вызов choice(module), вызов choice(lang), вызов choice(focus), вызов choice(sort) |
| [AgentCandidatePage](<../../src/app/[locale]/(agent)/agent/candidates/[id]/page.tsx>) | Подтверждение 3 | Select(reason) |
| [AvailabilityForm](<../../src/app/[locale]/(agent)/agent/chats/AvailabilityForm.tsx>) | Форма 1 | Select(status) |
| [ChatInbox](<../../src/app/[locale]/(agent)/agent/chats/ChatInbox.tsx>) | в компоненте | Input(без имени), Select(без имени) |
| [QuickFilters](<../../src/app/[locale]/(agent)/agent/client-care/CareControls.tsx>) | в компоненте | Select(ownerId) |
| [OrgPicker](<../../src/app/[locale]/(agent)/agent/client-care/CareControls.tsx>) | в компоненте | Input(без имени), Select(orgId) |
| [DetailPage](<../../src/app/[locale]/(agent)/agent/client-care/[caseId]/page.tsx>) | в компоненте | Choice(channel), Choice(reason), Choice(ownerId), Choice(outcome) |
| [CarePage](<../../src/app/[locale]/(agent)/agent/client-care/page.tsx>) | в компоненте | OrgPicker(без имени), Choice(reason), Choice(ownerId) |
| [CarePage](<../../src/app/[locale]/(agent)/agent/client-care/page.tsx>) | Форма 1 | Input(q), Select(status), Choice(orgId), Choice(category), Choice(signal) |
| [FeedForm](<../../src/app/[locale]/(agent)/agent/client-care/prevention/FeedForm.tsx>) | Форма 1 | Select(kind) |
| [Choice](<../../src/app/[locale]/(agent)/agent/client-care/view.tsx>) | в компоненте | Select({name}) |
| [choice](<../../src/app/[locale]/(agent)/agent/code-knowledge/CodeFilters.tsx>) | в компоненте | Select({name}) |
| [CodeFilters](<../../src/app/[locale]/(agent)/agent/code-knowledge/CodeFilters.tsx>) | Форма 1 | Input(q), вызов choice(module), вызов choice(kind), вызов choice(change) |
| [DirectorySearch](<../../src/app/[locale]/(agent)/agent/code-knowledge/DirectorySearch.tsx>) | Форма 1 | Input(find) |
| [CodeEntryPage](<../../src/app/[locale]/(agent)/agent/code-knowledge/[key]/page.tsx>) | в компоненте | Select(kind) |
| [CodeModulesPage](<../../src/app/[locale]/(agent)/agent/code-knowledge/modules/page.tsx>) | в компоненте | DirectorySearch(без имени) |
| [CodeScansPage](<../../src/app/[locale]/(agent)/agent/code-knowledge/scans/page.tsx>) | в компоненте | DirectorySearch(без имени) |
| [CampaignBuilder](<../../src/app/[locale]/(agent)/agent/contacts/CampaignBuilder.tsx>) | Форма 1 | OrganizationChoices(без имени), Choice(distribution), Choice(success) |
| [CampaignSource](<../../src/app/[locale]/(agent)/agent/contacts/CampaignControls.tsx>) | в компоненте | Select(mode), Select(goal), Select(scriptId) |
| [ContactLab](<../../src/app/[locale]/(agent)/agent/contacts/ContactLab.tsx>) | Форма 1 | Choice(language) |
| [ContactLab](<../../src/app/[locale]/(agent)/agent/contacts/ContactLab.tsx>) | Форма 3 | Choice({'value.'+key}), Choice({'reason.'+key}) |
| [ContactLab](<../../src/app/[locale]/(agent)/agent/contacts/ContactLab.tsx>) | Форма 4 | Choice({'value.' + key}), Choice({'reason.' + key}) |
| [Conversation](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx>) | Форма 3 | Choice(reply), Choice(identityMethod), Choice(recording), Choice(feedback), Choice(agreementMessage) |
| [Conversation](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx>) | Форма 5 | Choice(outcome), Choice(careReason), Choice({name + 'type'}), Choice({name + 'owner'}), Choice(ownerId) |
| [Conversation](<../../src/app/[locale]/(agent)/agent/contacts/Conversation.tsx>) | Форма 8 | Choice(ownerId) |
| [DialogueEditor](<../../src/app/[locale]/(agent)/agent/contacts/Dialogue.tsx>) | в компоненте | select(focus), select(speaker) |
| [Filters](<../../src/app/[locale]/(agent)/agent/contacts/Filters.tsx>) | Форма 1 | Input(search), Choice(orgId), Choice(ownerId), Choice(goal), Choice(channel), Choice(category), Choice(status), Choice(contactLanguage), Choice(result) |
| [OrganizationChoices](<../../src/app/[locale]/(agent)/agent/contacts/Form.tsx>) | в компоненте | Input(без имени) |
| [Campaigns](<../../src/app/[locale]/(agent)/agent/contacts/Management.tsx>) | Форма 1 | Input(find), Choice(purpose), Choice(source), Choice(member) |
| [Participant](<../../src/app/[locale]/(agent)/agent/contacts/Participant.tsx>) | в компоненте | Input(personSearch), Select(personId) |
| [TaskRecipient](<../../src/app/[locale]/(agent)/agent/contacts/Participant.tsx>) | в компоненте | Input(без имени), Select(orgId), Participant(без имени) |
| [Quality](<../../src/app/[locale]/(agent)/agent/contacts/Quality.tsx>) | в компоненте | Choice({k + '.messageId'}), Choice(messageId), Choice(speaker), Choice(language), Choice(messageId) |
| [QualityQueue](<../../src/app/[locale]/(agent)/agent/contacts/QualityQueue.tsx>) | Форма 1 | Input(find), Choice(channel), Choice(reviewStatus), Choice(sample), Choice(orgId), Choice(team), Choice(agentId), Choice(goal), Choice(outcome) |
| [Report](<../../src/app/[locale]/(agent)/agent/contacts/Report.tsx>) | в компоненте | Choice(orgId), Choice(ownerId), Choice(campaignId) |
| [ScriptChoice](<../../src/app/[locale]/(agent)/agent/contacts/ScriptChoices.tsx>) | в компоненте | Select(choice) |
| [Replacement](<../../src/app/[locale]/(agent)/agent/contacts/ScriptChoices.tsx>) | в компоненте | Select(goal), Select(manualScriptId) |
| [ScriptDirectory](<../../src/app/[locale]/(agent)/agent/contacts/ScriptDirectory.tsx>) | Форма 1 | Input(find), Choice(categoryGoal), Choice(medium), Choice(state) |
| [ChecklistRules](<../../src/app/[locale]/(agent)/agent/contacts/ScriptEditor.tsx>) | в компоненте | Select({'check_' + key}) |
| [ScriptEditor](<../../src/app/[locale]/(agent)/agent/contacts/ScriptEditor.tsx>) | в компоненте | Select(без имени), Select(без имени), Select(без имени), Select({step.key+'.'+answer}), Select({k}) |
| [CreateTask](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx>) | Форма 1 | TaskRecipient(без имени), Choice(ownerId) |
| [Tasks](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx>) | Форма 3 | Choice(scope) |
| [Tasks](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx>) | Форма 6 | Participant(без имени) |
| [Tasks](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx>) | Форма 12 | Choice(outcome) |
| [Tasks](<../../src/app/[locale]/(agent)/agent/contacts/Tasks.tsx>) | Форма 13 | Choice(ownerId) |
| [TaskSettings](<../../src/app/[locale]/(agent)/agent/contacts/view.tsx>) | в компоненте | Choice(contactLanguage) |
| [Goal](<../../src/app/[locale]/(agent)/agent/contacts/view.tsx>) | в компоненте | Choice(goal) |
| [StatusEditor](<../../src/app/[locale]/(agent)/agent/dev-tasks/StatusEditor.tsx>) | Форма 1 | Select(status) |
| [choice](<../../src/app/[locale]/(agent)/agent/dev-tasks/TaskFilters.tsx>) | в компоненте | Select({name}) |
| [TaskFilters](<../../src/app/[locale]/(agent)/agent/dev-tasks/TaskFilters.tsx>) | Форма 1 | Input(q), вызов choice(scope), вызов choice(tracker) |
| [TaskPanel](<../../src/app/[locale]/(agent)/agent/dev-tasks/TaskPanel.tsx>) | Форма 1 | Input(find) |
| [DigestsPage](<../../src/app/[locale]/(agent)/agent/digests/page.tsx>) | Форма 1 | Input(find), Select(kind), Select(days) |
| [AgentIdeaPage](<../../src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx>) | Форма 3 | Select(moduleId) |
| [AgentIdeasPage](<../../src/app/[locale]/(agent)/agent/ideas/page.tsx>) | Форма 1 | Input(q), Select(status), Select(module), Select(order) |
| [Choice](<../../src/app/[locale]/(agent)/agent/kb/KbFilters.tsx>) | в компоненте | Select({name}) |
| [KbFilters](<../../src/app/[locale]/(agent)/agent/kb/KbFilters.tsx>) | Форма 1 | Input(q), Choice(state), Select(space), Select(section), Choice(type), Choice(lang), Choice(owner), Choice(module), Choice(tag) |
| [BulkBar](<../../src/app/[locale]/(agent)/agent/kb/_flow/BulkBar.tsx>) | Форма 1 | Select(action), Select(spaceCode), Select(sectionId), Select(ownerId), Select(tagId) |
| [FlowBar](<../../src/app/[locale]/(agent)/agent/kb/_flow/FlowBar.tsx>) | Форма 1 | Select(reviewerId) |
| [KbAttentionPage](<../../src/app/[locale]/(agent)/agent/kb/attention/page.tsx>) | в компоненте | SearchField(find) |
| [KbAttentionPage](<../../src/app/[locale]/(agent)/agent/kb/attention/page.tsx>) | Форма 1 | Select(space), Select(reason) |
| [BlockReviewPanel](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/BlockReviewPanel.tsx>) | Форма 1 | Select(nextReviewerId) |
| [BlockReviewPanel](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/BlockReviewPanel.tsx>) | Форма 3 | Select(reviewerId) |
| [KbBlockPage](<../../src/app/[locale]/(agent)/agent/kb/blocks/[id]/page.tsx>) | Форма 1 | Select(audience) |
| [KbBlocksPage](<../../src/app/[locale]/(agent)/agent/kb/blocks/page.tsx>) | в компоненте | SearchField(find) |
| [KbBlocksPage](<../../src/app/[locale]/(agent)/agent/kb/blocks/page.tsx>) | Форма 1 | Select(spaceCode), Select(audience), Select(locale) |
| [KbCommentsPage](<../../src/app/[locale]/(agent)/agent/kb/comments/page.tsx>) | в компоненте | SearchField(find) |
| [KbGapsPage](<../../src/app/[locale]/(agent)/agent/kb/gaps/page.tsx>) | в компоненте | SearchField(find) |
| [KbGapsPage](<../../src/app/[locale]/(agent)/agent/kb/gaps/page.tsx>) | Форма 1 | Select(source), Select(module), Select(period), Select(status) |
| [KbGlossaryPage](<../../src/app/[locale]/(agent)/agent/kb/glossary/page.tsx>) | Форма 1 | Input(q) |
| [ImportForm](<../../src/app/[locale]/(agent)/agent/kb/imports/ImportForm.tsx>) | Форма 1 | Select(spaceCode), Select(sectionId), Select(source) |
| [KbImportsPage](<../../src/app/[locale]/(agent)/agent/kb/imports/page.tsx>) | в компоненте | Select(locale) |
| [KbLinksPage](<../../src/app/[locale]/(agent)/agent/kb/links/page.tsx>) | в компоненте | SearchField(find) |
| [KbLinksPage](<../../src/app/[locale]/(agent)/agent/kb/links/page.tsx>) | Форма 1 | Select(space) |
| [MediaUpload](<../../src/app/[locale]/(agent)/agent/kb/media/MediaUpload.tsx>) | Форма 1 | Select(spaceCode) |
| [KbMediaPage](<../../src/app/[locale]/(agent)/agent/kb/media/page.tsx>) | Форма 1 | Select(space), Input(q) |
| [NewArticleForm](<../../src/app/[locale]/(agent)/agent/kb/new/NewArticleForm.tsx>) | Форма 1 | Select(spaceCode), Select(sectionId), Select(type), Select(locale), Select(moduleId), Select(templateId), Select(aiRelease) |
| [KbReadPage](<../../src/app/[locale]/(agent)/agent/kb/read/_view/KbReadPage.tsx>) | Форма 1 | Input(q) |
| [KbRedirectsPage](<../../src/app/[locale]/(agent)/agent/kb/redirects/page.tsx>) | в компоненте | SearchField(find) |
| [KbReportPage](<../../src/app/[locale]/(agent)/agent/kb/report/page.tsx>) | в компоненте | SearchField(find) |
| [KbReportPage](<../../src/app/[locale]/(agent)/agent/kb/report/page.tsx>) | Форма 1 | Select(period), Select(status), Select(module), Select(space), Select(section), Select(tag), Select(lang) |
| [KbReviewPage](<../../src/app/[locale]/(agent)/agent/kb/review/[number]/page.tsx>) | Форма 2 | Select(nextReviewerId) |
| [HelpSiteForm](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/HelpSiteForm.tsx>) | Форма 1 | Select(accent) |
| [LevelsTable](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/LevelsTable.tsx>) | Форма 1 | Select(level) |
| [LevelsTable](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/LevelsTable.tsx>) | Форма 2 | Select(level) |
| [LevelsTable](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/LevelsTable.tsx>) | Форма 3 | Select(userId), Select(level) |
| [PolicyForm](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/PolicyForm.tsx>) | Форма 1 | Select(steps) |
| [SectionEditPanel](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/SectionEditPanel.tsx>) | Форма 1 | Select(parentId) |
| [SectionsTree](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/SectionsTree.tsx>) | KeptForm 1 | Select(parentId) |
| [KbApiDocsPage](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/api/page.tsx>) | в компоненте | Select(locale) |
| [KbApiDocsPage](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/api/page.tsx>) | Форма 4 | Select(releaseId) |
| [ReviewerSelect](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/api/page.tsx>) | в компоненте | Select({name}) |
| [KbSpacePage](<../../src/app/[locale]/(agent)/agent/kb/spaces/[code]/page.tsx>) | Форма 1 | Select(maxAudience) |
| [KbSpacesPage](<../../src/app/[locale]/(agent)/agent/kb/spaces/page.tsx>) | в компоненте | SearchField(find) |
| [KbTagsPage](<../../src/app/[locale]/(agent)/agent/kb/tags/page.tsx>) | в компоненте | SearchField(find) |
| [choice](<../../src/app/[locale]/(agent)/agent/kb/tasks/TaskFilters.tsx>) | в компоненте | Select({name}) |
| [TaskFilters](<../../src/app/[locale]/(agent)/agent/kb/tasks/TaskFilters.tsx>) | Форма 1 | Input(q), вызов choice(group), вызов choice(priority), вызов choice(state), вызов choice(lang), вызов choice(sort) |
| [KbTemplatesPage](<../../src/app/[locale]/(agent)/agent/kb/templates/page.tsx>) | в компоненте | SearchField(find) |
| [KbTemplatesPage](<../../src/app/[locale]/(agent)/agent/kb/templates/page.tsx>) | Форма 1 | Select(type), Select(locale) |
| [KbTranslationsPage](<../../src/app/[locale]/(agent)/agent/kb/translations/page.tsx>) | в компоненте | SearchField(find) |
| [KbTranslationsPage](<../../src/app/[locale]/(agent)/agent/kb/translations/page.tsx>) | Форма 1 | Select(space), Select(lang) |
| [ApiComparison](<../../src/app/[locale]/(agent)/agent/metrics/_view/ApiComparison.tsx>) | в компоненте | VersionPicker(без имени) |
| [ReportBody](<../../src/app/[locale]/(agent)/agent/metrics/_view/ContentReport.tsx>) | Форма 1 | Select(type), Select(filter) |
| [KnowledgeDashboard](<../../src/app/[locale]/(agent)/agent/metrics/_view/KnowledgeDashboard.tsx>) | Форма 1 | Select(module), Select(language), Select(source) |
| [PeriodBlock](<../../src/app/[locale]/(agent)/agent/metrics/_view/MetricsShell.tsx>) | Форма 1 | Select(period), Select(line) |
| [ReleaseDashboard](<../../src/app/[locale]/(agent)/agent/metrics/_view/ReleaseDashboard.tsx>) | ReviewForm 1 | Select(reason) |
| [FollowUp](<../../src/app/[locale]/(agent)/agent/metrics/_view/ReleaseDashboard.tsx>) | ReviewForm 2 | Select(outcome) |
| [RepeatPanel](<../../src/app/[locale]/(agent)/agent/metrics/_view/RepeatPanel.tsx>) | ReviewForm 1 | Select(verdict) |
| [fields](<../../src/app/[locale]/(agent)/agent/metrics/_view/ReviewWorkspace.tsx>) | в компоненте | Select(checks) |
| [outcome](<../../src/app/[locale]/(agent)/agent/metrics/_view/ReviewWorkspace.tsx>) | в компоненте | Select(outcome) |
| [workspace](<../../src/app/[locale]/(agent)/agent/metrics/_view/ReviewWorkspace.tsx>) | ReviewForm 1 | Select(moduleId), Select(type) |
| [workspace](<../../src/app/[locale]/(agent)/agent/metrics/_view/ReviewWorkspace.tsx>) | ReviewForm 4 | Select(space), Select(audience) |
| [SupportingMaterials](<../../src/app/[locale]/(agent)/agent/metrics/_view/SupportingMaterials.tsx>) | ReviewForm 1 | Select(checks) |
| [TezDashboard](<../../src/app/[locale]/(agent)/agent/metrics/_view/TezDashboard.tsx>) | Форма 1 | Select(module), Select(channel), Select(language) |
| [VersionPicker](<../../src/app/[locale]/(agent)/agent/metrics/_view/VersionPicker.tsx>) | Форма 1 | Select(base), Select(catalog) |
| [PilotMetricsPage](<../../src/app/[locale]/(agent)/agent/metrics/pilot/page.tsx>) | Форма 1 | Select(period) |
| [StaffTable](<../../src/app/[locale]/(agent)/agent/metrics/staff/StaffTable.tsx>) | в компоненте | Input(без имени) |
| [StaffNotificationsPage](<../../src/app/[locale]/(agent)/agent/notifications/page.tsx>) | в компоненте | SearchField(find) |
| [picker](<../../src/app/[locale]/(agent)/agent/organizations/OrgFilters.tsx>) | в компоненте | Select({field}) |
| [OrgFilters](<../../src/app/[locale]/(agent)/agent/organizations/OrgFilters.tsx>) | Форма 1 | Input(q), вызов picker(server), вызов picker(category), вызов picker(people), вызов picker(sort) |
| [Timeline](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgChannels.tsx>) | Форма 1 | Choice(person), Input(memberQuery), Choice(channel), Choice(kind), Choice(owner), Choice(outcome) |
| [Timeline](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgChannels.tsx>) | Форма 2 | Select(person), Select(basis) |
| [OrgPeople](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx>) | Форма 2 | Input(mq) |
| [OrgSettings](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSettings.tsx>) | Форма 1 | Select(category) |
| [picker](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/RecentTickets.tsx>) | в компоненте | Select({`recent-${key}`}) |
| [RecentTickets](<../../src/app/[locale]/(agent)/agent/organizations/[orgId]/RecentTickets.tsx>) | в компоненте | Input(без имени), вызов picker(status), вызов picker(source) |
| [GuideLibrary](<../../src/app/[locale]/(agent)/agent/playbooks/GuideLibrary.tsx>) | в компоненте | Input(guide-query), Select(guide-scope), Select(guide-type), Select(без имени) |
| [PlaybooksPage](<../../src/app/[locale]/(agent)/agent/playbooks/page.tsx>) | Форма 1 | Select(moduleId), Select(type) |
| [choice](<../../src/app/[locale]/(agent)/agent/problems/ProblemFilters.tsx>) | в компоненте | Select({name}) |
| [ProblemFilters](<../../src/app/[locale]/(agent)/agent/problems/ProblemFilters.tsx>) | Форма 1 | Input(q), вызов choice(module), вызов choice(kind), вызов choice(visibility), вызов choice(sort) |
| [OutageTab](<../../src/app/[locale]/(agent)/agent/problems/[number]/OutageTab.tsx>) | KeptForm 1 | Select(kind), Select(severity) |
| [OutageTab](<../../src/app/[locale]/(agent)/agent/problems/[number]/OutageTab.tsx>) | KeptForm 2 | Select(serverId) |
| [TicketDesk](<../../src/app/[locale]/(agent)/agent/problems/[number]/TicketDesk.tsx>) | Форма 2 | Input(find) |
| [AgentProblemPage](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx>) | Форма 1 | Select(status) |
| [AgentProblemPage](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx>) | Форма 3 | Select(signature) |
| [AgentProblemPage](<../../src/app/[locale]/(agent)/agent/problems/[number]/page.tsx>) | KeptForm 1 | Select(moduleId) |
| [AgentProblemsPage](<../../src/app/[locale]/(agent)/agent/problems/page.tsx>) | KeptForm 1 | Select(moduleId) |
| [BulkControls](<../../src/app/[locale]/(agent)/agent/queues/BulkBar.tsx>) | в компоненте | Select(action), Select(assigneeId), Select(reason) |
| [QueuesPage](<../../src/app/[locale]/(agent)/agent/queues/page.tsx>) | Форма 1 | Input(q), Select(sort), Select(priority), Select(status), Select(assignee), Select(channel), Select(tag) |
| [QueuesPage](<../../src/app/[locale]/(agent)/agent/queues/page.tsx>) | Форма 3 | Select(audience) |
| [Shift](<../../src/app/[locale]/(agent)/agent/queues/shift/page.tsx>) | Форма 3 | Select(userId), Select(source) |
| [ThanksPage](<../../src/app/[locale]/(agent)/agent/queues/thanks/page.tsx>) | в компоненте | SearchField(find) |
| [BindPanel](<../../src/app/[locale]/(agent)/agent/queues/unidentified/BindPanel.tsx>) | Форма 2 | Input(q) |
| [UnidentifiedPage](<../../src/app/[locale]/(agent)/agent/queues/unidentified/page.tsx>) | в компоненте | SearchField(find) |
| [ReleaseForm](<../../src/app/[locale]/(agent)/agent/releases/ReleaseForm.tsx>) | Форма 1 | Select(без имени), Select(без имени), Select(без имени), ReleaseSuggestions(без имени) |
| [choice](<../../src/app/[locale]/(agent)/agent/releases/ReleaseTable.tsx>) | в компоненте | Select({field}) |
| [ReleaseTable](<../../src/app/[locale]/(agent)/agent/releases/ReleaseTable.tsx>) | Форма 1 | Input(q), вызов choice(audience), вызов choice(moduleId), вызов choice(kind) |
| [ReleaseWorkPanel](<../../src/app/[locale]/(agent)/agent/releases/ReleaseWorkPanel.tsx>) | в компоненте | Input(без имени) |
| [SettingsGroupSelect](<../../src/app/[locale]/(agent)/agent/settings/SettingsGroupSelect.tsx>) | в компоненте | Select(group) |
| [Editor](<../../src/app/[locale]/(agent)/agent/settings/agents/TokenForm.tsx>) | Форма 1 | Input(без имени) |
| [AgentsSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/agents/page.tsx>) | в компоненте | FilterBar(без имени) |
| [AiTabForm](<../../src/app/[locale]/(agent)/agent/settings/ai/AiTabForm.tsx>) | в компоненте | Input(без имени) |
| [AiSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/ai/page.tsx>) | в компоненте | Select(freeMode), Select({purpose}) |
| [ActionFields](<../../src/app/[locale]/(agent)/agent/settings/audit/ActionFields.tsx>) | в компоненте | Select(group), Select(action) |
| [AuditToolbar](<../../src/app/[locale]/(agent)/agent/settings/audit/AuditToolbar.tsx>) | Форма 1 | Input(object), Select(author), Select(type) |
| [ChannelDirectory](<../../src/app/[locale]/(agent)/agent/settings/channels/ChannelDirectory.tsx>) | Форма 1 | Input(find), Select(kind) |
| [ExtensionDirectory](<../../src/app/[locale]/(agent)/agent/settings/channels/ExtensionDirectory.tsx>) | в компоненте | Input(без имени) |
| [GroupsSection](<../../src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx>) | Форма 1 | Input(find) |
| [GroupsSection](<../../src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx>) | Форма 2 | Select(lang) |
| [ProfileForm](<../../src/app/[locale]/(agent)/agent/settings/channels/ProfileForm.tsx>) | Форма 1 | Select(purpose), Select(queue), Select(helpSiteId) |
| [FunctionCard](<../../src/app/[locale]/(agent)/agent/settings/functions/FunctionCard.tsx>) | Форма 2 | Select(value) |
| [HrmSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/hrm/page.tsx>) | Форма 2 | Input(find) |
| [Preference](<../../src/app/[locale]/(agent)/agent/settings/knowledge/Preference.tsx>) | Форма 1 | FindInView(без имени) |
| [KnowledgeSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/knowledge/page.tsx>) | Форма 1 | Input(q), Select(state), Select(space), Select(lang) |
| [MacroEditor](<../../src/app/[locale]/(agent)/agent/settings/macros/MacroEditor.tsx>) | Форма 1 | ActionRows(без имени) |
| [MacrosSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/macros/page.tsx>) | Форма 1 | Input(find), Select(kind) |
| [AddressLimits](<../../src/app/[locale]/(agent)/agent/settings/mail/AddressLimits.tsx>) | в компоненте | Input({id + '-q'}) |
| [MailQueuePage](<../../src/app/[locale]/(agent)/agent/settings/mail/queue/page.tsx>) | Форма 1 | Input(q), Select(template) |
| [ModuleFields](<../../src/app/[locale]/(agent)/agent/settings/modules/ModuleFields.tsx>) | Форма 1 | Select(parentId) |
| [ModulesSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/modules/page.tsx>) | в компоненте | SearchField(find) |
| [SettingsPage](<../../src/app/[locale]/(agent)/agent/settings/page.tsx>) | Форма 1 | Input(q) |
| [ActionRows](<../../src/app/[locale]/(agent)/agent/settings/rules/ActionRows.tsx>) | в компоненте | Select({sequence ? 'action-kind-' + row.key : undefined}), Select(без имени), Select(без имени) |
| [MultiPick](<../../src/app/[locale]/(agent)/agent/settings/rules/RuleEditor.tsx>) | в компоненте | Select(без имени) |
| [OrgPick](<../../src/app/[locale]/(agent)/agent/settings/rules/RuleEditor.tsx>) | в компоненте | Input(без имени) |
| [RuleEditor](<../../src/app/[locale]/(agent)/agent/settings/rules/RuleEditor.tsx>) | Форма 1 | Select(rule-event), Select(без имени), Select(без имени), Select(без имени), OrgPick(без имени), MultiPick(без имени), Select(без имени), ActionRows(без имени) |
| [RulesSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/rules/page.tsx>) | Форма 1 | Input(find), Select(event) |
| [RuleEditor](<../../src/app/[locale]/(agent)/agent/settings/search/RuleEditor.tsx>) | Форма 1 | FindInView(без имени) |
| [SearchSettings](<../../src/app/[locale]/(agent)/agent/settings/search/SearchSettings.tsx>) | в компоненте | Select(collection) |
| [ServersPage](<../../src/app/[locale]/(agent)/agent/settings/servers/page.tsx>) | в компоненте | FilterBar(без имени) |
| [CategoryForm](<../../src/app/[locale]/(agent)/agent/settings/sla/CategoryForm.tsx>) | Форма 1 | Select({`${priority}.kind`}) |
| [HolidaysForm](<../../src/app/[locale]/(agent)/agent/settings/sla/HolidaysForm.tsx>) | в компоненте | Select({id + '-kind'}) |
| [SlaPoliciesForm](<../../src/app/[locale]/(agent)/agent/settings/sla/SlaPoliciesForm.tsx>) | Форма 1 | Select({`${p}.kind`}), Select({`${p}.clock`}) |
| [SlaPoliciesForm](<../../src/app/[locale]/(agent)/agent/settings/sla/SlaPoliciesForm.tsx>) | в компоненте | Select(sla-preview-category) |
| [WeekEditor](<../../src/app/[locale]/(agent)/agent/settings/sla/WeekEditor.tsx>) | Форма 1 | Select(timeZone) |
| [DirectoryToolbar](<../../src/app/[locale]/(agent)/agent/settings/staff/DirectoryToolbar.tsx>) | Форма 1 | Input(find), FilterSelect(byRole), FilterSelect(flag) |
| [FilterSelect](<../../src/app/[locale]/(agent)/agent/settings/staff/FilterSelect.tsx>) | в компоненте | Select({name}) |
| [RoleFields](<../../src/app/[locale]/(agent)/agent/settings/staff/RoleFields.tsx>) | в компоненте | Select(role) |
| [MergePanel](<../../src/app/[locale]/(agent)/agent/settings/tags/MergePanel.tsx>) | Форма 1 | Select(to) |
| [TagFilters](<../../src/app/[locale]/(agent)/agent/settings/tags/TagFilters.tsx>) | Форма 1 | Input(find), Select(color), Select(sort) |
| [Editor](<../../src/app/[locale]/(agent)/agent/settings/templates/TemplateFields.tsx>) | Форма 1 | Select(moduleId) |
| [TemplatesSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/templates/page.tsx>) | Форма 1 | Input(q), Select(module), Select(translation) |
| [WebhooksSettingsPage](<../../src/app/[locale]/(agent)/agent/settings/webhooks/page.tsx>) | в компоненте | FilterBar(без имени) |
| [ContextBindingsForm](<../../src/app/[locale]/(agent)/agent/solutions/[number]/ContextBindingsForm.tsx>) | Форма 1 | Select({`${baseId}-module-${row.id}`}), Select({`${baseId}-screen-${row.id}`}) |
| [ReviewPanel](<../../src/app/[locale]/(agent)/agent/solutions/[number]/ReviewPanel.tsx>) | в компоненте | Select(publish-urgent-reviewer) |
| [WorkspaceBody](<../../src/app/[locale]/(agent)/agent/solutions/[number]/SolutionWorkspace.tsx>) | в компоненте | ReusablePicker(без имени), MediaPicker(без имени) |
| [PlanPanel](<../../src/app/[locale]/(agent)/agent/solutions/[number]/_parts/PlanPanel.tsx>) | Форма 1 | Select(ownerId) |
| [PropertiesPanel](<../../src/app/[locale]/(agent)/agent/solutions/[number]/_parts/PropertiesPanel.tsx>) | в компоненте | TagsPicker(без имени) |
| [Header](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/Header.tsx>) | в компоненте | Select(solution-module), Select(solution-type), Select(solution-space), Select(solution-section) |
| [History](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/History.tsx>) | в компоненте | Select(rollback-follow-up), Select(compare-from), Select(compare-to) |
| [MediaPicker](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/MediaPicker.tsx>) | в компоненте | Input(media-picker-search) |
| [ReusablePicker](<../../src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/ReusablePicker.tsx>) | Диалог 1 | Input({searchId}) |
| [ArticlePicker](<../../src/app/[locale]/(agent)/agent/tickets/[number]/ArticlePicker.tsx>) | Диалог 1 | Input(без имени) |
| [AutoSaveSelect](<../../src/app/[locale]/(agent)/agent/tickets/[number]/AutoSaveSelect.tsx>) | Форма 1 | Select({name}) |
| [Composer](<../../src/app/[locale]/(agent)/agent/tickets/[number]/Composer.tsx>) | Форма 1 | MentionPicker(composer-mentions), TemplatePicker(composer-templates), Select(channelThreadId), ArticlePicker(без имени) |
| [Composer](<../../src/app/[locale]/(agent)/agent/tickets/[number]/Composer.tsx>) | Диалог 1 | Select(resolution) |
| [DevTaskBlock](<../../src/app/[locale]/(agent)/agent/tickets/[number]/DevTaskBlock.tsx>) | Форма 1 | Select(status) |
| [FlagAiAnswer](<../../src/app/[locale]/(agent)/agent/tickets/[number]/FlagAiAnswer.tsx>) | Форма 1 | Select(reason) |
| [FreeAnswerBlock](<../../src/app/[locale]/(agent)/agent/tickets/[number]/FreeAnswerBlock.tsx>) | Форма 2 | Select(reason) |
| [MacroMenuContent](<../../src/app/[locale]/(agent)/agent/tickets/[number]/MacroMenuContent.tsx>) | в компоненте | Input(без имени) |
| [PriorityField](<../../src/app/[locale]/(agent)/agent/tickets/[number]/PriorityField.tsx>) | Форма 1 | Select(priority) |
| [SnoozeControl](<../../src/app/[locale]/(agent)/agent/tickets/[number]/SnoozeControl.tsx>) | Форма 1 | Select(preset) |
| [TeamBody](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TeamBody.tsx>) | Форма 1 | select(без имени) |
| [TicketHeaderActions](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketHeaderActions.tsx>) | в компоненте | Select(resolution) |
| [TicketSidebar](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketSidebar.tsx>) | в компоненте | AutoSaveSelect(assigneeId), AutoSaveSelect(type), AutoSaveSelect(moduleId) |
| [ThreadHistory](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TicketWorkspace.tsx>) | в компоненте | FindInView(без имени) |
| [TransferDialog](<../../src/app/[locale]/(agent)/agent/tickets/[number]/TransferDialog.tsx>) | Диалог 1 | Select(reason) |
| [select](<../../src/app/[locale]/(agent)/agent/tickets/new/StaffTicketForm.tsx>) | в компоненте | Select({name}) |
| [StaffTicketForm](<../../src/app/[locale]/(agent)/agent/tickets/new/StaffTicketForm.tsx>) | в компоненте | Select(intakeChannel) |
| [StaffTicketForm](<../../src/app/[locale]/(agent)/agent/tickets/new/StaffTicketForm.tsx>) | Форма 1 | Input(без имени), Select(authorId), вызов select(type), вызов select(impact), вызов select(priority), вызов select(moduleId), вызов select(visibility), вызов select(locale), Select(assigneeId) |
| [NewTicketForClientPage](<../../src/app/[locale]/(agent)/agent/tickets/new/page.tsx>) | Форма 1 | Input(q) |
| [RatePage](<../../src/app/[locale]/(auth)/rate/page.tsx>) | Форма 1 | Select(reason) |
| [moreSections](<../../src/app/[locale]/(dev)/dev/ui/more-sections.tsx>) | в компоненте | SearchInput(find), FilterBar({`bar-${zone}`}), Select(kind) |
| [ShowcasePage](<../../src/app/[locale]/(dev)/dev/ui/page.tsx>) | в компоненте | SearchField({'search-' + zone}), Select(demo) |
| [DescribeBox](<../../src/app/[locale]/(portal)/DescribeBox.tsx>) | Форма 1 | Suggestions(без имени) |
| [AnnouncementsPage](<../../src/app/[locale]/(portal)/announcements/page.tsx>) | в компоненте | SearchField(find) |
| [HelpHomePage](<../../src/app/[locale]/(portal)/help/(home)/page.tsx>) | в компоненте | SearchBox(без имени) |
| [PortalSearchBox](<../../src/app/[locale]/(portal)/help/_reader/HelpJourney.tsx>) | в компоненте | SearchBox(без имени) |
| [ClientReleasesPage](<../../src/app/[locale]/(portal)/help/releases/page.tsx>) | в компоненте | SearchField(find) |
| [EditIdeaForm](<../../src/app/[locale]/(portal)/ideas/[number]/edit/EditIdeaForm.tsx>) | Форма 1 | Select(moduleId) |
| [Fields](<../../src/app/[locale]/(portal)/ideas/new/NewIdeaForm.tsx>) | Форма 1 | Select(moduleId), SimilarIdeas(без имени) |
| [ClientIdeasPage](<../../src/app/[locale]/(portal)/ideas/page.tsx>) | Форма 1 | Input(q), Select(module) |
| [ClientNotificationsPage](<../../src/app/[locale]/(portal)/notifications/page.tsx>) | в компоненте | SearchField(find) |
| [OrgPage](<../../src/app/[locale]/(portal)/org/page.tsx>) | Форма 2 | Input(mq) |
| [ProblemsPage](<../../src/app/[locale]/(portal)/problems/page.tsx>) | в компоненте | SearchField(find) |
| [ClientTicketsPage](<../../src/app/[locale]/(portal)/tickets/(list)/page.tsx>) | Форма 1 | Input(q), Select(status), Select(type) |
| [TicketPage](<../../src/app/[locale]/(portal)/tickets/[number]/page.tsx>) | в компоненте | FindInView(без имени) |
| [ModulePicker](<../../src/app/[locale]/(portal)/tickets/new/ModulePicker.tsx>) | в компоненте | Input(без имени), Select(moduleId) |
| [Fields](<../../src/app/[locale]/(portal)/tickets/new/NewTicketForm.tsx>) | Форма 1 | Suggestions(без имени), ModulePicker(без имени) |
| [SiteSearchPage](<../../src/app/[locale]/(public)/embed/site-search/page.tsx>) | в компоненте | SearchBox(без имени) |
| [SiteHome](<../../src/app/[locale]/(public)/kb/_site/SiteHome.tsx>) | в компоненте | SearchBox(без имени) |
| [KbArticlePage](<../../src/app/[locale]/(public)/kb/a/[ref]/page.tsx>) | в компоненте | SearchBox(без имени) |
| [KbLayout](<../../src/app/[locale]/(public)/kb/layout.tsx>) | в компоненте | SearchBox(без имени) |
| [KbHomePage](<../../src/app/[locale]/(public)/kb/page.tsx>) | в компоненте | SearchBox(без имени) |
| [KbSectionPage](<../../src/app/[locale]/(public)/kb/s/[ref]/page.tsx>) | в компоненте | SearchBox(без имени) |
| [ReleasesPage](<../../src/app/[locale]/(public)/releases/page.tsx>) | в компоненте | SearchField(find) |
| [CommandPalette](<../../src/ui/agent/CommandPalette.tsx>) | Диалог 1 | Input(без имени) |
| [FilterBar](<../../src/ui/components/FilterBar.tsx>) | Форма 1 | SearchInput({name}) |
| [FindInView](<../../src/ui/components/FindInView.tsx>) | в компоненте | Input(без имени) |
| [SearchField](<../../src/ui/components/SearchField.tsx>) | Форма 1 | Input({name}) |
| [SearchInput](<../../src/ui/components/SearchInput.tsx>) | в компоненте | Input(без имени) |
| [SearchSelect](<../../src/ui/components/SearchSelect.tsx>) | Диалог 1 | Input(без имени) |
| [SearchBox](<../../src/ui/kb/SearchBox.tsx>) | Форма 1 | Input(q) |
| [ExportControls](<../../src/ui/reader/ExportControls.tsx>) | в компоненте | Select({selectId}) |
| [SiteChat](<../../src/ui/site-chat/SiteChat.tsx>) | в компоненте | FindInView(без имени) |
| [HelpContent](<../../src/ui/widget/HelpView.tsx>) | в компоненте | Input(widget-help-search) |
| [ReportView](<../../src/ui/widget/ReportView.tsx>) | Форма 1 | Select(widget-module) |
| [TicketView](<../../src/ui/widget/TicketView.tsx>) | в компоненте | FindInView(без имени) |
| [TicketsView](<../../src/ui/widget/TicketsView.tsx>) | в компоненте | Input(без имени) |
