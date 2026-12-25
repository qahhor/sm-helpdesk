# Решения: индекс

Файл собирает `node scripts/docs/decisions-index.mjs`, руками он не правится. Новое решение: следующий свободный
номер (`ls docs/decisions`), файл `NNNN-имя.md` с заголовком `# NNNN. Название` и датой в первых строках, затем
пересборка индекса. Правила: `CONTRIBUTING.md`, раздел 6.

Всего решений: 499. Номера, занятые дважды: 0126 (ссылку на такое решение давай с именем файла).

| Номер | Решение | Дата | Файл |
|---|---|---|---|
| 0001 | Версии стека и закрепление зависимостей | 20.11.2026 | [0001-stack-pins.md](0001-stack-pins.md) |
| 0002 | Кеш компонентов и оптимизатор изображений выключены | 20.11.2026 | [0002-cache-and-image-optimizer-off.md](0002-cache-and-image-optimizer-off.md) |
| 0003 | База данных: драйвер, роли, миграции, том | 20.11.2026 | [0003-db-driver-roles-and-volume.md](0003-db-driver-roles-and-volume.md) |
| 0004 | withActor появляется в вехе M0 | 20.11.2026 | [0004-with-actor-in-m0.md](0004-with-actor-in-m0.md) |
| 0005 | Тексты интерфейса: языки, пространства имён, проверки | 20.11.2026 | [0005-message-namespaces.md](0005-message-namespaces.md) |
| 0006 | Токены оформления: имена слоёв и поправки контраста | 20.11.2026 | [0006-token-names-and-contrast.md](0006-token-names-and-contrast.md) |
| 0007 | Шрифт: свои файлы WOFF2 из шрифта пакета бренда | 20.11.2026 | [0007-font-woff2.md](0007-font-woff2.md) |
| 0008 | Витрина компонентов и компоненты shadcn/ui | 20.11.2026 | [0008-showcase-flag.md](0008-showcase-flag.md) |
| 0009 | Рабочее место: группы верхней панели и горячие клавиши | 20.11.2026 | [0009-agent-nav-groups.md](0009-agent-nav-groups.md) |
| 0010 | Заголовки безопасности и CSP в режиме отчётов с вехи M0 | 20.11.2026 | [0010-csp-report-only-from-m0.md](0010-csp-report-only-from-m0.md) |
| 0011 | GitHub Actions выключен до готовности проекта | 20.11.2026 | [0011-ci-off-until-ready.md](0011-ci-off-until-ready.md) |
| 0012 | Библиотека входа Better Auth: как она подключена | 20.11.2026 | [0012-auth-library.md](0012-auth-library.md) |
| 0013 | Личность клиента и адрес email | 20.11.2026 | [0013-identity-and-email.md](0013-identity-and-email.md) |
| 0014 | Доступ к таблицам идентичности | 20.11.2026 | [0014-identity-access.md](0014-identity-access.md) |
| 0015 | Как заводят сотрудника и как он входит | 20.11.2026 | [0015-staff-onboarding-and-cli.md](0015-staff-onboarding-and-cli.md) |
| 0016 | Ссылки из писем и почта в M1 | 20.11.2026 | [0016-links-and-mail.md](0016-links-and-mail.md) |
| 0017 | Состав вехи M1 расширен | 20.11.2026 | [0017-m1-scope-extended.md](0017-m1-scope-extended.md) |
| 0018 | Внешние сервисы в M1: проверка "не робот", письма входа, Telegram | 20.11.2026 | [0018-external-services-in-m1.md](0018-external-services-in-m1.md) |
| 0019 | Раздел "Настройки" в M1: доступ администратора, реестр серверов, чтение журнала аудита | 20.11.2026 | [0019-admin-settings-audit-policy.md](0019-admin-settings-audit-policy.md) |
| 0020 | Источник адреса посетителя | 20.11.2026 | [0020-client-ip-source.md](0020-client-ip-source.md) |
| 0021 | Куки входа с приставкой __Host- | 21.11.2026 | [0021-host-cookie-prefix.md](0021-host-cookie-prefix.md) |
| 0022 | Правило ошибок | 21.11.2026 | [0022-error-convention.md](0022-error-convention.md) |
| 0023 | Очистка служебных таблиц до фоновых задач | 21.11.2026 | [0023-cleanup-before-m2.md](0023-cleanup-before-m2.md) |
| 0024 | Dependabot, пока CI выключен | 21.11.2026 | [0024-dependabot-while-ci-off.md](0024-dependabot-while-ci-off.md) |
| 0025 | Исключения из правила withActor и интеграционные тесты в правилах | 21.11.2026 | [0025-claude-md-exceptions.md](0025-claude-md-exceptions.md) |
| 0026 | Обращения клиента в вехе M2 | 21.11.2026 | [0026-client-tickets.md](0026-client-tickets.md) |
| 0027 | Хранилище вложений и загрузка файлов | 21.11.2026 | [0027-file-storage-and-uploads.md](0027-file-storage-and-uploads.md) |
| 0028 | Фоновый процесс на pg-boss | 21.11.2026 | [0028-worker-pgboss.md](0028-worker-pgboss.md) |
| 0029 | Испорченные адреса страниц | 21.11.2026 | [0029-malformed-addresses.md](0029-malformed-addresses.md) |
| 0030 | Текст пользователя без невидимых знаков | 21.11.2026 | [0030-clean-user-text.md](0030-clean-user-text.md) |
| 0031 | Рабочее место агента | 21.11.2026 | [0031-agent-workspace.md](0031-agent-workspace.md) |
| 0032 | Сроки SLA и рабочий календарь | 21.11.2026 | [0032-sla.md](0032-sla.md) |
| 0033 | Защита от SQL-инъекций и перебора | 22.11.2026 | [0033-injection-and-brute-force.md](0033-injection-and-brute-force.md) |
| 0034 | Уведомления, письма и очередь исходящих | 22.11.2026 | [0034-notifications-outbox.md](0034-notifications-outbox.md) |
| 0035 | Приём писем, неопознанные отправители и гости | 22.11.2026 | [0035-email-intake.md](0035-email-intake.md) |
| 0036 | Уведомления клиентам в Telegram и выбор каналов | 23.11.2026 | [0036-telegram-notices.md](0036-telegram-notices.md) |
| 0037 | Готовность к эксплуатации: волна 0 плана аудита | 23.11.2026 | [0037-ops-readiness.md](0037-ops-readiness.md) |
| 0038 | Запас по нагрузке и защите: волна 1 плана аудита | 23.11.2026 | [0038-capacity-and-hardening.md](0038-capacity-and-hardening.md) |
| 0039 | Рост и восстановление: волна 2 плана аудита | 23.11.2026 | [0039-scale-and-recovery.md](0039-scale-and-recovery.md) |
| 0040 | Требования ТЗ, выполненные частично, и удобство рабочего места: волна 3 | 24.11.2026 | [0040-partial-requirements.md](0040-partial-requirements.md) |
| 0041 | Решения владельца от 24.11.2026: волна 4 | 24.11.2026 | [0041-owner-decisions.md](0041-owner-decisions.md) |
| 0042 | Показатели: что и как считается | 24.11.2026 | [0042-metrics.md](0042-metrics.md) |
| 0043 | Предустановленные правила вместо встроенных уведомлений | 24.11.2026 | [0043-builtin-rules.md](0043-builtin-rules.md) |
| 0044 | Исправления по независимой проверке вехи M8 | 24.11.2026 | [0044-m8-review-fixes.md](0044-m8-review-fixes.md) |
| 0045 | Отбор обращений в пробном прогоне правила | 24.11.2026 | [0045-dry-run-selection.md](0045-dry-run-selection.md) |
| 0046 | Проба редактора решений: Tiptap | 24.11.2026 | [0046-editor-trial.md](0046-editor-trial.md) |
| 0047 | Таблицы знаний и документ решения | 24.11.2026 | [0047-knowledge-tables.md](0047-knowledge-tables.md) |
| 0048 | Редактор решения, версии и список | 24.11.2026 | [0048-solution-editor.md](0048-solution-editor.md) |
| 0049 | Проверка, публикация, архив и страница решения клиента | 24.11.2026 | [0049-solution-publication.md](0049-solution-publication.md) |
| 0050 | Клиент Claude, отбор данных и журнал вызовов | 24.11.2026 | [0050-claude-client.md](0050-claude-client.md) |
| 0051 | Переводы решения | 25.11.2026 | [0051-solution-translations.md](0051-solution-translations.md) |
| 0052 | Черновик решения из обращения | 25.11.2026 | [0052-solution-from-ticket.md](0052-solution-from-ticket.md) |
| 0053 | Векторы и поисковый индекс решений | 25.11.2026 | [0053-search-index.md](0053-search-index.md) |
| 0054 | Гибридный поиск, подсказка решений и исходы | 25.11.2026 | [0054-solution-suggest.md](0054-solution-suggest.md) |
| 0055 | Сигнатуры ошибок | 25.11.2026 | [0055-error-signatures.md](0055-error-signatures.md) |
| 0056 | Показатели знаний и проверочный набор поиска | 25.11.2026 | [0056-knowledge-metrics.md](0056-knowledge-metrics.md) |
| 0057 | Исправления по двум проверкам вехи M5 | 25.11.2026 | [0057-m5-review-fixes.md](0057-m5-review-fixes.md) |
| 0058 | Виджет: реестр, токен контекста, заголовки встраивания | 25.11.2026 | [0058-widget-registry-and-tokens.md](0058-widget-registry-and-tokens.md) |
| 0059 | Виджет: загрузчик, страницы "Сообщить", "Мои обращения" и страница для приложения | 25.11.2026 | [0059-widget-loader-and-pages.md](0059-widget-loader-and-pages.md) |
| 0060 | Виджет: режим B, каналы показателей, демонстрационная страница и сквозные тесты | 25.11.2026 | [0060-widget-mode-b-and-demo-host.md](0060-widget-mode-b-and-demo-host.md) |
| 0061 | Исправления по проверке вехи M6 | 25.11.2026 | [0061-m6-review-fixes.md](0061-m6-review-fixes.md) |
| 0062 | Идеи: таблицы, подача, похожие идеи, модерация и перевод | 25.11.2026 | [0062-ideas-tables-submission-moderation.md](0062-ideas-tables-submission-moderation.md) |
| 0063 | Идеи: доска, рабочее место, комментарии и уведомления | 25.11.2026 | [0063-ideas-board-staff-comments-notices.md](0063-ideas-board-staff-comments-notices.md) |
| 0064 | Идеи: отбор месяца, задача разработки, статусы после выбора | 25.11.2026 | [0064-ideas-monthly-selection-dev-tasks.md](0064-ideas-monthly-selection-dev-tasks.md) |
| 0065 | Исправления по итоговой проверке вехи M7 | 26.11.2026 | [0065-m7-review-fixes.md](0065-m7-review-fixes.md) |
| 0066 | Наблюдение без внешних сервисов и полнота проверки CSP | 26.11.2026 | [0066-observability-and-csp-coverage.md](0066-observability-and-csp-coverage.md) |
| 0067 | Чек-лист ASVS 5.0.0 и исправления пробелов | 26.11.2026 | [0067-asvs-checklist-fixes.md](0067-asvs-checklist-fixes.md) |
| 0068 | Замер на миллионе обращений и проверка копии | 26.11.2026 | [0068-pilot-load-and-restore.md](0068-pilot-load-and-restore.md) |
| 0069 | Команда начальных данных, инструкции и памятки запуска | 26.11.2026 | [0069-seed-pilot-and-guides.md](0069-seed-pilot-and-guides.md) |
| 0070 | Typesense: ответы владельца | 26.11.2026 | [0070-typesense-owner-answers.md](0070-typesense-owner-answers.md) |
| 0080 | Поиск на Typesense: основа, проверки на сервере 30.2 | 26.11.2026 | [0080-typesense-search.md](0080-typesense-search.md) |
| 0081 | Поиск на Typesense: индекс, очередь, сверка и сигналы | 26.11.2026 | [0081-typesense-index-sync.md](0081-typesense-index-sync.md) |
| 0082 | Поиск на Typesense: сотрудник, подсказка, идеи, клиент, языки и пустые подсказки | 26.11.2026 | [0082-typesense-search-paths.md](0082-typesense-search-paths.md) |
| 0083 | Недавний вход считается от проверки личности в сессии | 26.11.2026 | [0083-fresh-auth-per-session.md](0083-fresh-auth-per-session.md) |
| 0084 | Модели по целям, цена по модели, пределы и расходы AI | 26.11.2026 | [0084-ai-models-limits.md](0084-ai-models-limits.md) |
| 0085 | Скрытый текст письма, язык обращения, обязательные темы, вход первой линии | 26.11.2026 | [0085-ai-input-language-topics.md](0085-ai-input-language-topics.md) |
| 0086 | Состояние помощника, передача сотруднику и сроки | 26.11.2026 | [0086-ai-state-handoff-sla.md](0086-ai-state-handoff-sla.md) |
| 0087 | Задача первой линии и сторожевая задача | 26.11.2026 | [0087-first-line-run.md](0087-first-line-run.md) |
| 0088 | Сообщения Теза и кнопки клиента в портале | 26.11.2026 | [0088-tez-messages-portal.md](0088-tez-messages-portal.md) |
| 0089 | Ответ Теза в письме и в Telegram | 26.11.2026 | [0089-tez-email-telegram.md](0089-tez-email-telegram.md) |
| 0090 | Предложения разбора и блок AI у сотрудника | 26.11.2026 | [0090-triage-suggestions-ai-block.md](0090-triage-suggestions-ai-block.md) |
| 0091 | Очереди после AI, разбор неверных ответов и правило на передачу | 26.11.2026 | [0091-after-ai-queues-review.md](0091-after-ai-queues-review.md) |
| 0092 | Перевод сообщения клиента и благодарность с AI | 26.11.2026 | [0092-message-translation-thanks.md](0092-message-translation-thanks.md) |
| 0093 | Показатели AI-помощника | 26.11.2026 | [0093-assistant-metrics.md](0093-assistant-metrics.md) |
| 0094 | Проверочный набор AI-помощника и набор атак | 26.11.2026 | [0094-ai-check-set-attacks.md](0094-ai-check-set-attacks.md) |
| 0095 | Приёмка вехи M5b | 26.11.2026 | [0095-m5b-acceptance.md](0095-m5b-acceptance.md) |
| 0096 | Исправления по независимой проверке M5b | 26.11.2026 | [0096-m5b-review-fixes.md](0096-m5b-review-fixes.md) |
| 0097 | Таблицы известных проблем | 27.11.2026 | [0097-known-problems-schema.md](0097-known-problems-schema.md) |
| 0098 | Ведение известной проблемы | 27.11.2026 | [0098-known-problem-card.md](0098-known-problem-card.md) |
| 0099 | Привязка обращений к известной проблеме | 27.11.2026 | [0099-known-problem-links.md](0099-known-problem-links.md) |
| 0100 | Известная проблема у клиента | 27.11.2026 | [0100-known-problem-client.md](0100-known-problem-client.md) |
| 0101 | Рассылка обновления и закрытие известной проблемы | 27.11.2026 | [0101-known-problem-broadcasts.md](0101-known-problem-broadcasts.md) |
| 0102 | Объявления | 27.11.2026 | [0102-announcements.md](0102-announcements.md) |
| 0103 | Тез: известная проблема и сбой | 27.11.2026 | [0103-tez-known-problem-outage.md](0103-tez-known-problem-outage.md) |
| 0104 | Задача разработки у известной проблемы | 27.11.2026 | [0104-problem-dev-task.md](0104-problem-dev-task.md) |
| 0105 | Кандидаты в решения: черновик и склейка | 27.11.2026 | [0105-solution-candidates.md](0105-solution-candidates.md) |
| 0106 | Очередь кандидатов и решение из кандидата | 27.11.2026 | [0106-candidate-queue.md](0106-candidate-queue.md) |
| 0107 | Показатели известных проблем и кандидатов, меню, долги M5b | 27.11.2026 | [0107-m5c-metrics.md](0107-m5c-metrics.md) |
| 0108 | Приёмка вехи M5c | 27.11.2026 | [0108-m5c-acceptance.md](0108-m5c-acceptance.md) |
| 0109 | Принятые машинные переводы после правки текста оригинала | 27.11.2026 | [0109-stale-translations.md](0109-stale-translations.md) |
| 0110 | Свой обработчик протокола MCP без новой зависимости | 27.11.2026 | [0110-mcp-own-handler.md](0110-mcp-own-handler.md) |
| 0111 | Актор agent, таблицы токенов, журнала вызовов и сводок | 27.11.2026 | [0111-agent-actor.md](0111-agent-actor.md) |
| 0112 | Представления для агента и обезличивание | 27.11.2026 | [0112-agent-views-anonymize.md](0112-agent-views-anonymize.md) |
| 0113 | Учётные записи AI-сотрудников, токены и экран "AI-сотрудники" | 27.11.2026 | [0113-agent-tokens.md](0113-agent-tokens.md) |
| 0114 | AI-сотрудник читает обезличенные внутренние заметки сотрудников | 27.11.2026 | [0114-agent-internal-notes.md](0114-agent-internal-notes.md) |
| 0115 | Инструменты чтения сервера MCP | 27.11.2026 | [0115-agent-read-tools.md](0115-agent-read-tools.md) |
| 0116 | Инструменты записи сервера MCP и пометка записей AI-сотрудника | 27.11.2026 | [0116-agent-write-tools.md](0116-agent-write-tools.md) |
| 0117 | Токен запуска по обращению | 27.11.2026 | [0117-ticket-run-token.md](0117-ticket-run-token.md) |
| 0118 | Всплеск сигнатуры | 27.11.2026 | [0118-signature-spikes.md](0118-signature-spikes.md) |
| 0119 | События для AI-сотрудника | 27.11.2026 | [0119-agent-events.md](0119-agent-events.md) |
| 0120 | Раздел "Сводки" и сообщение в чат команды | 27.11.2026 | [0120-digests-and-chat.md](0120-digests-and-chat.md) |
| 0121 | Приёмка вехи M8b | 27.11.2026 | [0121-m8b-acceptance.md](0121-m8b-acceptance.md) |
| 0122 | Пределы и версии сервера MCP после независимой проверки | 27.11.2026 | [0122-mcp-limits-and-inflight.md](0122-mcp-limits-and-inflight.md) |
| 0123 | Охват обезличивания ответов AI-сотруднику | 27.11.2026 | [0123-agent-redaction-scope.md](0123-agent-redaction-scope.md) |
| 0124 | Токен запуска не шире основного токена | 27.11.2026 | [0124-run-token-follows-parent.md](0124-run-token-follows-parent.md) |
| 0125 | Адрес запроса сервера MCP и доверенный прокси | 27.11.2026 | [0125-mcp-client-ip-trust.md](0125-mcp-client-ip-trust.md) |
| 0126 | Страница обращения сотрудника на ширине 360 | 27.11.2026 | [0126-agent-ticket-narrow-width.md](0126-agent-ticket-narrow-width.md) |
| 0126 | Таблицы знаний из кода и доступ к ним | 27.11.2026 | [0126-code-knowledge-tables.md](0126-code-knowledge-tables.md) |
| 0127 | Вид отчёта о сканировании и правила отклонения | 27.11.2026 | [0127-code-report-rules.md](0127-code-report-rules.md) |
| 0128 | Приём отчёта о сканировании инструментом сервера MCP | 27.11.2026 | [0128-code-scan-intake.md](0128-code-scan-intake.md) |
| 0129 | Очередь "Знания из кода", карточка записи и карта модулей | 27.11.2026 | [0129-code-queue.md](0129-code-queue.md) |
| 0130 | Точные сигнатуры по утверждённым шаблонам | 27.11.2026 | [0130-code-signatures.md](0130-code-signatures.md) |
| 0131 | Блок "Что известно по коду" и решение из записи | 27.11.2026 | [0131-code-ticket-block.md](0131-code-ticket-block.md) |
| 0132 | "Разобрать по коду": запрос, событие, инструменты агента, срок | 27.11.2026 | [0132-code-analysis.md](0132-code-analysis.md) |
| 0133 | Действие правила "Запросить анализ по коду" и приёмка вехи M8c | 27.11.2026 | [0133-m8c-acceptance.md](0133-m8c-acceptance.md) |
| 0134 | Исправления по независимой проверке вехи M8c "Знания из кода" | 27.11.2026 | [0134-m8c-review-fixes.md](0134-m8c-review-fixes.md) |
| 0135 | Перечень требований раздела 7 и проверка fr-coverage | 27.11.2026 | [0135-m9-requirements.md](0135-m9-requirements.md) |
| 0136 | Согласие на AI-обработку и AI новых организаций | 27.11.2026 | [0136-ai-consent.md](0136-ai-consent.md) |
| 0137 | Отметка "откуда пришло" и сводка пилота | 27.11.2026 | [0137-pilot-metrics.md](0137-pilot-metrics.md) |
| 0138 | Срок бездействия сотрудника и завершение всех сессий | 27.11.2026 | [0138-staff-idle-and-revoke.md](0138-staff-idle-and-revoke.md) |
| 0139 | Документы безопасности и защита от загрязнения прототипа | 27.11.2026 | [0139-security-docs.md](0139-security-docs.md) |
| 0140 | Долги сервера MCP перед выпуском токена | 27.11.2026 | [0140-mcp-debts.md](0140-mcp-debts.md) |
| 0141 | Ресурсы сервера без агента хостинга | 27.11.2026 | [0141-host-watch.md](0141-host-watch.md) |
| 0142 | Сценарии проверки сервера, почты и замера по HTTP | 27.11.2026 | [0142-server-checks.md](0142-server-checks.md) |
| 0143 | Черновики юридических текстов | 27.11.2026 | [0143-legal-drafts.md](0143-legal-drafts.md) |
| 0144 | Приёмка части A вехи M9 | 27.11.2026 | [0144-m9-acceptance.md](0144-m9-acceptance.md) |
| 0145 | Обязательное имя сервера и очистка отметок ресурсов | 27.11.2026 | [0145-host-marks-cleanup.md](0145-host-marks-cleanup.md) |
| 0146 | Две доли закрытых помощником в сводке пилота | 27.11.2026 | [0146-pilot-ai-resolved-shares.md](0146-pilot-ai-resolved-shares.md) |
| 0147 | Отметка согласия на AI-обработку ставится при каждом включении | 27.11.2026 | [0147-ai-consent-fresh-mark.md](0147-ai-consent-fresh-mark.md) |
| 0148 | Сотрудник видит на экране всё, что уходит модели и агенту | 28.11.2026 | [0148-markdown-shows-what-model-sees.md](0148-markdown-shows-what-model-sees.md) |
| 0149 | Переписка уходит модели структурой: роль задаёт тег, а не строка | 28.11.2026 | [0149-ai-input-structured-messages.md](0149-ai-input-structured-messages.md) |
| 0150 | Перевод идеи: сверка длины, адресов словами и слов адреса | 28.11.2026 | [0150-idea-translation-extra-checks.md](0150-idea-translation-extra-checks.md) |
| 0151 | Записи агента: проверка на исходный код и очистка до неподвижной точки | 28.11.2026 | [0151-agent-write-text-checks.md](0151-agent-write-text-checks.md) |
| 0152 | Сервер MCP: свободная строка из базы только под ключом untrusted_* | 28.11.2026 | [0152-mcp-untrusted-keys.md](0152-mcp-untrusted-keys.md) |
| 0153 | Заголовок разбора: списки слов и отдельное принятие | 28.11.2026 | [0153-triage-title-separate-accept.md](0153-triage-title-separate-accept.md) |
| 0154 | Совпадение черновика модели с решением считается отдельно от "пригодилось сотрудникам" | 28.11.2026 | [0154-machine-match-counter.md](0154-machine-match-counter.md) |
| 0155 | Находка "фраза, обращённая к AI" в решениях и публичных текстах | 28.11.2026 | [0155-ai-phrase-finding.md](0155-ai-phrase-finding.md) |
| 0156 | search_path функций SECURITY DEFINER оканчивается на pg_temp | 28.11.2026 | [0156-definer-search-path.md](0156-definer-search-path.md) |
| 0157 | Нулевой байт на границе базы и ответ модели, повторяющий системную подсказку | 28.11.2026 | [0157-nul-bytes-and-prompt-echo.md](0157-nul-bytes-and-prompt-echo.md) |
| 0158 | Виджет показывает ответ AI-помощника как ответ AI, а не поддержки | 28.11.2026 | [0158-widget-ai-answer.md](0158-widget-ai-answer.md) |
| 0159 | Пределы частоты подсказки решений и ответов AI-помощника возвращены к ТЗ 14.5 | 28.11.2026 | [0159-rate-limits-back-to-spec.md](0159-rate-limits-back-to-spec.md) |
| 0160 | Язык профиля после входа; часовой пояс дат у клиента остаётся вопросом владельцу | 28.11.2026 | [0160-profile-locale-and-time-zone.md](0160-profile-locale-and-time-zone.md) |
| 0161 | Команда предварительного перевода нового языка интерфейса | 28.11.2026 | [0161-ui-pretranslation-cli.md](0161-ui-pretranslation-cli.md) |
| 0162 | Сроки хранения данных клиентов и обезличивание учётной записи | 28.11.2026 | [0162-retention-and-account-anonymization.md](0162-retention-and-account-anonymization.md) |
| 0163 | Сведения о получателях читаются до транзакции записи; вложенные транзакции ловит тест | 28.11.2026 | [0163-identity-read-before-write-and-nested-transactions.md](0163-identity-read-before-write-and-nested-transactions.md) |
| 0164 | Экраны ошибки, "не найдено" и ожидания: где есть оболочка и где её нет | 28.11.2026 | [0164-error-not-found-and-loading-screens.md](0164-error-not-found-and-loading-screens.md) |
| 0165 | Уведомление в портале о собственном действии создаётся прочитанным | 28.11.2026 | [0165-own-action-notification-read.md](0165-own-action-notification-read.md) |
| 0166 | Мажорные версии typescript и eslint отложены; остальные обновления недели приняты | 28.11.2026 | [0166-typescript-and-eslint-majors-held.md](0166-typescript-and-eslint-majors-held.md) |
| 0167 | Адрес ссылки и картинки и строка после ``` видны сотруднику | 28.11.2026 | [0167-markdown-shows-addresses-and-code-info.md](0167-markdown-shows-addresses-and-code-info.md) |
| 0168 | Перевод сообщения расходует предел сотрудника, который его запустил | 28.11.2026 | [0168-message-translation-counts-on-staff.md](0168-message-translation-counts-on-staff.md) |
| 0169 | Запись \u0000 в параметре JSON убирается на границе базы | 28.11.2026 | [0169-nul-escape-in-json-parameters.md](0169-nul-escape-in-json-parameters.md) |
| 0170 | Название мессенджера в предложенном заголовке: тема проходит, контакт нет | 28.11.2026 | [0170-messenger-in-suggested-title.md](0170-messenger-in-suggested-title.md) |
| 0171 | Пересказ подсказки: восемь слов подряд; перечень номеров подряд не телефон | 28.11.2026 | [0171-prompt-echo-eight-words-and-number-lists.md](0171-prompt-echo-eight-words-and-number-lists.md) |
| 0172 | Отметка словаря корней в версии коллекции поиска | 28.11.2026 | [0172-stem-dictionary-mark-on-collection-version.md](0172-stem-dictionary-mark-on-collection-version.md) |
| 0173 | Рассылка с получателем, который падает всегда | 28.11.2026 | [0173-broadcast-with-a-failing-recipient.md](0173-broadcast-with-a-failing-recipient.md) |
| 0180 | Правки интерфейса по второму проходу проверки: неявная отправка формы, сроки, пустые разделы, точки перелома | 28.11.2026 | [0180-ui-review-pass2-fixes.md](0180-ui-review-pass2-fixes.md) |
| 0181 | Ответы владельца от 28.11.2026 | 28.11.2026 | [0181-owner-answers-2026-11-28.md](0181-owner-answers-2026-11-28.md) |
| 0182 | typescript переведён на ветку 6; typescript 7 и eslint 10 остаются отложенными | 28.11.2026 | [0182-typescript-6-eslint-9-held.md](0182-typescript-6-eslint-9-held.md) |
| 0183 | Еженедельные обновления 28.11.2026: pg-boss 12.39.0 со схемой 47, образы TEI 1.10.0 и ClamAV 1.5.5 | 28.11.2026 | [0183-weekly-deps-2026-11-28-pgboss-schema-47.md](0183-weekly-deps-2026-11-28-pgboss-schema-47.md) |
| 0184 | Второе число решения ТЗ 83: доля вопросов с готовым ответом в знаниях | 28.11.2026 | [0184-rule83-knowledge-share.md](0184-rule83-knowledge-share.md) |
| 0185 | Приёмка волны 9: очередь писем, похожие обращения, AI-сотрудник в показателях, второе число решения 83 | 28.11.2026 | [0185-w9-mail-queue-similar-ai-staff.md](0185-w9-mail-queue-similar-ai-staff.md) |
| 0186 | Повтор отправки из очереди писем: узкое право администратора на hdn_outbox | 28.11.2026 | [0186-w9-outbox-admin-retry.md](0186-w9-outbox-admin-retry.md) |
| 0187 | Выкладка из GitHub Actions по SSH: тег, сборка на сервере, откат на прежний идентификатор образа | 28.11.2026 | [0187-deploy-workflow.md](0187-deploy-workflow.md) |
| 0188 | Ответы владельца 28.11.2026, вечер | 28.11.2026 | [0188-owner-answers-2026-11-28-evening.md](0188-owner-answers-2026-11-28-evening.md) |
| 0189 | Токен контекста страницы мобильного приложения ловится до оживления страницы | 28.11.2026 | [0189-mobile-context-token-before-hydration.md](0189-mobile-context-token-before-hydration.md) |
| 0190 | Актор public и аудитория public (веха K0, задача 1) | 28.11.2026 | [0190-kb-public-actor.md](0190-kb-public-actor.md) |
| 0191 | Пространства, разделы, уровни доступа и статьи в пространствах (веха K0, поток Б) | 28.11.2026 | [0191-kb-spaces-and-levels.md](0191-kb-spaces-and-levels.md) |
| 0192 | Категории и теги статей (веха K0, поток В) | 28.11.2026 | [0192-kb-tags.md](0192-kb-tags.md) |
| 0193 | Экраны пространств, выбор пространства, раздела, вида и тегов (веха K0, задача 5) | 28.11.2026 | [0193-kb-spaces-screens.md](0193-kb-spaces-screens.md) |
| 0194 | Единый формат дат и времени | 28.11.2026 | [0194-unified-date-format.md](0194-unified-date-format.md) |
| 0197 | Lighthouse после входа: вход Playwright, кука заголовком, отдельная задача CI | 28.11.2026 | [0197-lighthouse-after-sign-in.md](0197-lighthouse-after-sign-in.md) |
| 0198 | Задержка отклика: Event Timing API в браузерном тесте вместо INP | 28.11.2026 | [0198-interaction-latency-event-timing.md](0198-interaction-latency-event-timing.md) |
| 0199 | Исправления по независимой проверке серверной части вехи K0 | 28.11.2026 | [0199-kb-review-fixes.md](0199-kb-review-fixes.md) |
| 0200 | Ответы владельца 29.11.2026 после K0 | 29.11.2026 | [0200-owner-answers-2026-11-29.md](0200-owner-answers-2026-11-29.md) |
| 0201 | Полный набор блоков, команда "/", вставка и пределы (веха K1, поток А) | 29.11.2026 | [0201-kb-blocks-and-paste.md](0201-kb-blocks-and-paste.md) |
| 0202 | Версии статьи: "коротко", версия Smartup, явная правка, разница, сравнение, откат | 29.11.2026 | [0202-kb-versions.md](0202-kb-versions.md) |
| 0203 | Блокировка черновика статьи | 29.11.2026 | [0203-kb-draft-locks.md](0203-kb-draft-locks.md) |
| 0204 | Медиатека (веха K1, поток В) | 29.11.2026 | [0204-kb-media.md](0204-kb-media.md) |
| 0205 | Шаблоны статей (веха K1, поток Г) | 29.11.2026 | [0205-kb-templates.md](0205-kb-templates.md) |
| 0206 | Повторно используемые блоки (веха K1, поток Г) | 29.11.2026 | [0206-kb-reusable-blocks.md](0206-kb-reusable-blocks.md) |
| 0207 | Заметки для сотрудников (веха K1, поток Г) | 29.11.2026 | [0207-kb-staff-notes.md](0207-kb-staff-notes.md) |
| 0208 | Персональные данные на снимках (веха K1, поток В) | 29.11.2026 | [0208-kb-screenshot-pii.md](0208-kb-screenshot-pii.md) |
| 0209 | Ответы владельца 30.11.2026 в коде: видео, снятие блокировки, "Коротко" | 30.11.2026 | [0209-k1-owner-answers-applied.md](0209-k1-owner-answers-applied.md) |
| 0210 | Состояния версии, рецензии и уведомления согласования (веха K2, поток А) | 29.11.2026 | [0210-k2-version-states-and-reviews.md](0210-k2-version-states-and-reviews.md) |
| 0211 | Правило пространства, "открыто AI-сотруднику", уровни ролей 18.5 (веха K2, задача 3) | 30.11.2026 | [0211-k2-space-policy-and-levels.md](0211-k2-space-policy-and-levels.md) |
| 0212 | Публикация сразу, по дате и срочной правкой; публичная аудитория; перенос; архив по дате (веха K2, поток В) | 29.11.2026 | [0212-k2-publish-modes-public-moves.md](0212-k2-publish-modes-public-moves.md) |
| 0213 | Актуальность статьи (веха K2, поток В) | 29.11.2026 | [0213-k2-freshness.md](0213-k2-freshness.md) |
| 0214 | Экраны согласования: "Мои задачи", страница рецензии, правило пространства (веха K2, поток Г) | 29.11.2026 | [0214-k2-screens.md](0214-k2-screens.md) |
| 0215 | Массовые действия со статьями (веха K2, поток Г) | 29.11.2026 | [0215-k2-bulk-actions.md](0215-k2-bulk-actions.md) |
| 0216 | Публичный текст только через второго человека: исправления после независимой проверки K1 и K2 | 29.11.2026 | [0216-k2-public-text-second-person.md](0216-k2-public-text-second-person.md) |
| 0217 | Согласование в редакторе и в списках статей (веха K2, поток Д) | 29.11.2026 | [0217-k2-editor-flow-embedding.md](0217-k2-editor-flow-embedding.md) |
| 0218 | Публичная копия равна сборке из версии, ключи медиатеки задаёт база: исправления второго прохода проверки K1 и K2 | 29.11.2026 | [0218-k2-public-copy-build.md](0218-k2-public-copy-build.md) |
| 0219 | Исправления по независимой проверке интерфейса K1 и K2 | 29.11.2026 | [0219-k12-review-fixes.md](0219-k12-review-fixes.md) |
| 0220 | Ответы владельца 30.11.2026 по K1 и K2 | 30.11.2026 | [0220-owner-answers-2026-11-30.md](0220-owner-answers-2026-11-30.md) |
| 0221 | Ответы владельца 30.11.2026 по уровням ролей | 30.11.2026 | [0221-owner-answers-2026-11-30-roles.md](0221-owner-answers-2026-11-30-roles.md) |
| 0222 | Клавиша сразу после щелчка в редакторе и предел времени теста ссылки на статью | 30.11.2026 | [0222-editor-key-after-click.md](0222-editor-key-after-click.md) |
| 0223 | Скорость полного прогона: параллельные тесты с базой, очистка между тестами, один сценарий прогона | 01.12.2026 | [0223-w14-run-speed.md](0223-w14-run-speed.md) |
| 0224 | Волна W15, поток A1: права и база | 01.12.2026 | [0224-w15-a1-rights-and-db.md](0224-w15-a1-rights-and-db.md) |
| 0225 | W15, поток A2: согласование блока публичной статьи, доступ получателя уведомлений, виды уведомлений, срок актуальности | 01.12.2026 | [0225-w15-block-approval-and-notices.md](0225-w15-block-approval-and-notices.md) |
| 0226 | W15, поток B1: интерфейс и скорость | 01.12.2026 | [0226-w15-b1-interface-and-speed.md](0226-w15-b1-interface-and-speed.md) |
| 0227 | Волна W15, поток B2: сквозные SK1 и SK7, миграции на базе пилотного вида, независимость двух браузерных тестов | 01.12.2026 | [0227-w15-b2-tests-and-checks.md](0227-w15-b2-tests-and-checks.md) |
| 0228 | Волна W15: проход исправлений после слияния потоков | 01.12.2026 | [0228-w15-fix-pass.md](0228-w15-fix-pass.md) |
| 0229 | Ответы владельца 01.12.2026 по вехам K3 и K4 | 01.12.2026 | [0229-owner-answers-2026-12-01-k3-k4.md](0229-owner-answers-2026-12-01-k3-k4.md) |
| 0230 | Веха K3, поток А: ядро чтения, адреса и перенаправления | 01.12.2026 | [0230-k3-a-reader-core-and-addresses.md](0230-k3-a-reader-core-and-addresses.md) |
| 0231 | Веха K3, поток Б: страницы справки и адреса | 01.12.2026 | [0231-k3-b-reader-pages-and-addresses.md](0231-k3-b-reader-pages-and-addresses.md) |
| 0232 | Веха K3, поток В: оценки и комментарии | 01.12.2026 | [0232-k3-v-feedback-and-comments.md](0232-k3-v-feedback-and-comments.md) |
| 0233 | Веха K3, поток Г: лента, печать, CdnPurger, заголовки кеша | 01.12.2026 | [0233-k3-g-feed-print-cdn.md](0233-k3-g-feed-print-cdn.md) |
| 0234 | Веха K4, поток А: индекс по частям и поиск по справке | 01.12.2026 | [0234-k4-a-index-parts-and-search.md](0234-k4-a-index-parts-and-search.md) |
| 0235 | Веха K4, поток Б: журнал поиска и пробелы в знаниях | 01.12.2026 | [0235-k4-search-log-and-gaps.md](0235-k4-search-log-and-gaps.md) |
| 0236 | Веха K4, поток В: ответ AI с источниками и защита публичного ответа | 01.12.2026 | [0236-k4-v-answer-and-guard.md](0236-k4-v-answer-and-guard.md) |
| 0237 | Веха K4, поток Г: первая линия, фрагменты для AI, регламенты, статьи в обращении | 01.12.2026 | [0237-k4-first-line-fragments-regulations.md](0237-k4-first-line-fragments-regulations.md) |
| 0238 | Веха K4, поток Д: страницы поиска, блок ответа и настройки ответа | 01.12.2026 | [0238-k4-d-search-pages-and-answer-card.md](0238-k4-d-search-pages-and-answer-card.md) |
| 0239 | Вехи K3 и K4: проход исправлений после проверки | 01.12.2026 | [0239-k34-fix-pass.md](0239-k34-fix-pass.md) |
| 0240 | Веха K5, поток А: перевод рядом с оригиналом, подтверждение, списки и глоссарий во входе перевода | 02.12.2026 | [0240-k5-a-translation-side-by-side.md](0240-k5-a-translation-side-by-side.md) |
| 0241 | Веха K5, поток Б: глоссарий статей | 02.12.2026 | [0241-k5-b-glossary.md](0241-k5-b-glossary.md) |
| 0242 | Веха K5, поток В: проверка качества Claude | 02.12.2026 | [0242-k5-v-quality-check.md](0242-k5-v-quality-check.md) |
| 0243 | Веха K5, поток Г: черновик статьи с Claude, проверка ссылок, снимки из старой версии | 02.12.2026 | [0243-k5-g-ai-draft-links-screenshots.md](0243-k5-g-ai-draft-links-screenshots.md) |
| 0244 | Веха K5: проход исправлений после проверки | 02.12.2026 | [0244-k5-fix-pass.md](0244-k5-fix-pass.md) |
| 0245 | Ответы владельца 02.12.2026 по вехе K5 | 02.12.2026 | [0245-owner-answers-2026-12-02-k5.md](0245-owner-answers-2026-12-02-k5.md) |
| 0246 | Локальный SmartupHUB для ручного тестирования |  | [0246-local-docker-test.md](0246-local-docker-test.md) |
| 0247 | Постановка экспорта справки в очередь | 03.12.2026 | [0247-k7-export-requests.md](0247-k7-export-requests.md) |
| 0248 | Служебная печать PDF | 03.12.2026 | [0248-k7-pdf-print.md](0248-k7-pdf-print.md) |
| 0249 | Выгрузка публикаций и повторяемый импорт | 03.12.2026 | [0249-k7-transfer-processing.md](0249-k7-transfer-processing.md) |
| 0250 | Статьи для модуля и экрана Smartup |  | [0250-k6-context-help.md](0250-k6-context-help.md) |
| 0251 | Черновик пунктов релиза из задач и идей |  | [0251-k6-release-draft.md](0251-k6-release-draft.md) |
| 0252 | Публикация релиза и проверка статей |  | [0252-k6-release-publication.md](0252-k6-release-publication.md) |
| 0253 | Исправления K7 по независимой проверке и разбор стека веток | 04.12.2026 | [0253-k7-review-fixes.md](0253-k7-review-fixes.md) |
| 0254 | Исправления K6 по независимой проверке | 04.12.2026 | [0254-k6-review-fixes.md](0254-k6-review-fixes.md) |
| 0255 | Веха M10: проверка интерфейса и исправления по независимой проверке | 04.12.2026 | [0255-m10-interface-review.md](0255-m10-interface-review.md) |
| 0256 | K8, часть 1: открытые форматы справки и исправления по проверке | 04.12.2026 | [0256-k8-public-discovery.md](0256-k8-public-discovery.md) |
| 0257 | Временный вход по паролю в локальном SmartupHUB | 04.12.2026 | [0257-local-demo-password-window.md](0257-local-demo-password-window.md) |
| 0258 | Имена и почтовые адреса в вопросе посетителя открытой справки не убираются | 05.12.2026 | [0258-visitor-question-names.md](0258-visitor-question-names.md) |
| 0259 | Веха K8, часть 2а: показатели статей и инструменты MCP | 05.12.2026 | [0259-k8-2-metrics-mcp.md](0259-k8-2-metrics-mcp.md) |
| 0260 | Веха KA: приёмка этапа 2 | 05.12.2026 | [0260-ka-stage2-acceptance.md](0260-ka-stage2-acceptance.md) |
| 0261 | Веха C0 "Основа каналов": ответы владельца и решения исполнителя | 05.12.2026 | [0261-c0-channels-foundation.md](0261-c0-channels-foundation.md) |
| 0262 | Веха C1 "Telegram: личный диалог": ответы владельца и решения исполнителя | 06.12.2026 | [0262-c1-telegram-dialog.md](0262-c1-telegram-dialog.md) |
| 0263 | Веха C2 "Telegram: группы": ответы владельца и решения исполнителя | 06.12.2026 | [0263-c2-telegram-groups.md](0263-c2-telegram-groups.md) |
| 0264 | Подключение тестового бота с портала на этой машине | 06.12.2026 | [0264-telegram-local-connect.md](0264-telegram-local-connect.md) |
| 0265 | Ссылки бота на портал, работающий на этой машине | 06.12.2026 | [0265-telegram-local-links.md](0265-telegram-local-links.md) |
| 0266 | Привязка Telegram завершает шаг первого входа | 06.12.2026 | [0266-telegram-link-finishes-welcome.md](0266-telegram-link-finishes-welcome.md) |
| 0267 | Обращение из группы: статус в цепочке и личное уведомление | 06.12.2026 | [0267-group-ticket-personal-notice.md](0267-group-ticket-personal-notice.md) |
| 0268 | Веха C3 "Онлайн-чат": ответы владельца и решения исполнителя | 06.12.2026 | [0268-c3-live-chat.md](0268-c3-live-chat.md) |
| 0269 | Веха C4 "Чат на сайте и чат-бот": ответы владельца и решения исполнителя | 07.12.2026 | [0269-c4-site-chat.md](0269-c4-site-chat.md) |
| 0270 | Веха C5 "WhatsApp": ответы владельца и решения исполнителя | 07.12.2026 | [0270-c5-whatsapp.md](0270-c5-whatsapp.md) |
| 0271 | Веха C6 "Телефония": ответы владельца и решения исполнителя | 07.12.2026 | [0271-c6-telephony.md](0271-c6-telephony.md) |
| 0272 | Веха C7: ответы владельца | 08.12.2026 | [0272-owner-answers-c7.md](0272-owner-answers-c7.md) |
| 0273 | Веха C7, поток А: записи разговоров и машинная расшифровка | 08.12.2026 | [0273-c7-recordings.md](0273-c7-recordings.md) |
| 0274 | Веха C7, поток Б: карточка клиента и вкладка "Все каналы" | 08.12.2026 | [0274-c7-client-card.md](0274-c7-client-card.md) |
| 0275 | Веха C7, поток В: показатели каналов (CH-19) | 08.12.2026 | [0275-c7-channel-metrics.md](0275-c7-channel-metrics.md) |
| 0276 | Веха C7, поток Г: учебная тревога "канал недоступен" на заглушках | 08.12.2026 | [0276-c7-channel-down-drill.md](0276-c7-channel-down-drill.md) |
| 0277 | Веха C7, поток Д: сообщение клиента не теряется при сбое портала | 08.12.2026 | [0277-c7-no-message-loss.md](0277-c7-no-message-loss.md) |
| 0280 | Запасной опрос страницы обращения: проверка изменения до перечитывания | 06.12.2026 | [0280-poll-check-before-refresh.md](0280-poll-check-before-refresh.md) |
| 0281 | Подписи срока SLA: "нарушен" только после срока, клиенту без прошедшего времени | 06.12.2026 | [0281-sla-overdue-labels.md](0281-sla-overdue-labels.md) |
| 0282 | Нарушение срока на линии без руководителя: уведомление администраторам | 06.12.2026 | [0282-sla-breach-fallback-admins.md](0282-sla-breach-fallback-admins.md) |
| 0283 | Поиск в очереди без результата продолжается во всех обращениях | 06.12.2026 | [0283-queue-search-all.md](0283-queue-search-all.md) |
| 0284 | Подтверждения опасных настроек и причина подтверждения приоритета | 06.12.2026 | [0284-confirmations-and-priority-reason.md](0284-confirmations-and-priority-reason.md) |
| 0290 | Экран журнала аудита: виды объектов, группы, чтения, отбор по объекту, выгрузка | 07.12.2026 | [0290-audit-log-screen.md](0290-audit-log-screen.md) |
| 0291 | Страница обращения сотрудника: порядок боковой колонки, загрузка частями, параллельные чтения | 07.12.2026 | [0291-agent-ticket-page-order-and-loading.md](0291-agent-ticket-page-order-and-loading.md) |
| 0292 | Чат с поддержкой в кабинете: ссылкой, без пятого пункта меню | 07.12.2026 | [0292-portal-chat-link.md](0292-portal-chat-link.md) |
| 0293 | Граф кода graphify для Claude Code | 17.12.2026 | [0293-graphify-code-graph.md](0293-graphify-code-graph.md) |
| 0294 | Разбор этапа 3 перед вехой C7: что найдено и исправлено | 08.12.2026 | [0294-stage3-review-fixes.md](0294-stage3-review-fixes.md) |
| 0295 | Проверка переводов, единые узбекские термины и новая запись узбекской латиницы | 08.12.2026 | [0295-translations-and-uz-reform.md](0295-translations-and-uz-reform.md) |
| 0296 | Ответы владельца по сверке ТЗ с реализацией | 08.12.2026 | [0296-owner-answers-tz-coverage.md](0296-owner-answers-tz-coverage.md) |
| 0297 | Веха U1 "Интерфейс": ответы владельца | 08.12.2026 | [0297-u1-owner-answers.md](0297-u1-owner-answers.md) |
| 0298 | Основы дизайн-системы U1-1: шкала, навигация раздела, таблица, метки обращения | 08.12.2026 | [0298-u1-design-system.md](0298-u1-design-system.md) |
| 0299 | Меню рабочего места U1-2а: четыре группы, мегаменю, поиск и шестерёнка, палитра из меню | 08.12.2026 | [0299-u1-staff-menu.md](0299-u1-staff-menu.md) |
| 0300 | Страница обращения сотрудника U1-3: шапка с действиями, три раздела справа, поля без "Применить" | 08.12.2026 | [0300-u1-ticket-page.md](0300-u1-ticket-page.md) |
| 0301 | Dependabot выключен, обновления зависимостей проверяет владелец вручную | 08.12.2026 | [0301-dependabot-off-manual-deps.md](0301-dependabot-off-manual-deps.md) |
| 0302 | Кабинет клиента U1-2б: меню со справкой, профиль под аватаром, главная в две колонки, "чего ждать" | 08.12.2026 | [0302-u1-client-cabinet.md](0302-u1-client-cabinet.md) |
| 0303 | Очереди и списки рабочего места U1-4: ListPage, StatusCounters, отбор в очередях | 08.12.2026 | [0303-u1-lists.md](0303-u1-lists.md) |
| 0304 | Настройка "чат включён для организации" | 08.12.2026 | [0304-org-chat-enabled.md](0304-org-chat-enabled.md) |
| 0305 | Разделы с левой колонкой U1-5: база знаний, настройки, показатели | 08.12.2026 | [0305-u1-sections.md](0305-u1-sections.md) |
| 0306 | Карточки объектов U1-6: RecordPage, "нет сети" и скелетоны в кабинете клиента | 08.12.2026 | [0306-u1-records.md](0306-u1-records.md) |
| 0310 | Ответы владельца по плану вехи CA "Приёмка этапа 3" | 08.12.2026 | [0310-owner-answers-ca.md](0310-owner-answers-ca.md) |
| 0311 | Веха CA, поток А: безопасность, изоляция, тесты | 08.12.2026 | [0311-ca-stream-a.md](0311-ca-stream-a.md) |
| 0312 | Веха CA, поток Б: каналы связи | 08.12.2026 | [0312-ca-stream-b.md](0312-ca-stream-b.md) |
| 0313 | Веха CA, поток В: пояс клиента, встроенные правила, колонтитул печати, "Коротко" в ответе справки | 08.12.2026 | [0313-ca-stream-c.md](0313-ca-stream-c.md) |
| 0314 | Веха CA: итог приёмки этапа 3 | 08.12.2026 | [0314-ca-acceptance.md](0314-ca-acceptance.md) |
| 0315 | Ручной порядок статей в разделе (KB-33) | 09.12.2026 | [0315-kb-article-order.md](0315-kb-article-order.md) |
| 0316 | Третья очередь аудита удобства: экран сроков, особые дни, все сроки на одном экране | 09.12.2026 | [0316-ux3-sla-settings.md](0316-ux3-sla-settings.md) |
| 0317 | Просьба клиента закрыть обращение и срез нарушений сроков | 09.12.2026 | [0317-ux4-close-request-breaches.md](0317-ux4-close-request-breaches.md) |
| 0318 | Срок был нарушен, приглашения сотрудников, права ролей и проверка бота | 09.12.2026 | [0318-ux5-staff-and-breach.md](0318-ux5-staff-and-breach.md) |
| 0319 | Кабинет клиента, виджет и скорость страницы обращения | 09.12.2026 | [0319-ux6-client-widget-speed.md](0319-ux6-client-widget-speed.md) |
| 0320 | Журнал аудита, сроки и мелкая скорость | 10.12.2026 | [0320-ux7-audit-sla-speed.md](0320-ux7-audit-sla-speed.md) |
| 0321 | Рабочее место сотрудника | 10.12.2026 | [0321-ux8-staff-workplace.md](0321-ux8-staff-workplace.md) |
| 0322 | Ответы владельца 10.12.2026: юрист, K8 часть 2б, проверочный набор ответов AI | 10.12.2026 | [0322-owner-answers-legal-k8-eval.md](0322-owner-answers-legal-k8-eval.md) |
| 0323 | Политика обработки данных утверждена и включена | 10.12.2026 | [0323-privacy-policy-approved.md](0323-privacy-policy-approved.md) |
| 0324 | Подсказки бота в группе: только в ответ на адресованное боту (CH-26 в исходном виде не делается) | 10.12.2026 | [0324-no-bot-ticket-suggestions.md](0324-no-bot-ticket-suggestions.md) |
| 0325 | IMP1: поиск на узбекском в любой записи, трудный набор AI, стабильность тестов, замер, вычитка | 11.12.2026 | [0325-imp1-uz-search-eval-flaky-perf.md](0325-imp1-uz-search-eval-flaky-perf.md) |
| 0326 | Открытая справка на домене портала | 25.12.2026 | [0326-public-kb-on-portal-domain.md](0326-public-kb-on-portal-domain.md) |
| 0327 | KB1: открытая справка, первая очередь исправлений | 11.12.2026 | [0327-kb1-public-help-first-fixes.md](0327-kb1-public-help-first-fixes.md) |
| 0328 | IMP2: быстрые действия на странице обращения, вторая очередь справки, узбекский для поисковиков | 11.12.2026 | [0328-imp2-fast-actions-kb-second.md](0328-imp2-fast-actions-kb-second.md) |
| 0329 | MR1: улучшения модуля обращений по разбору | 11.12.2026 | [0329-mr1-tickets-review-fixes.md](0329-mr1-tickets-review-fixes.md) |
| 0330 | MR2: улучшения модуля знаний по разбору | 11.12.2026 | [0330-mr2-knowledge-review-fixes.md](0330-mr2-knowledge-review-fixes.md) |
| 0331 | Ответы владельца 11.12.2026: план EXT1, несколько каналов каждого вида | 11.12.2026 | [0331-owner-answers-ext1-channels.md](0331-owner-answers-ext1-channels.md) |
| 0332 | EXT1-1: адаптивность, матрица экранов и клавиатура телефона | 12.12.2026 | [0332-ext1-1-responsive.md](0332-ext1-1-responsive.md) |
| 0333 | DB1: качество структуры базы, первая очередь исправлений | 11.12.2026 | [0333-db1-schema-quality.md](0333-db1-schema-quality.md) |
| 0334 | DB1-6: срок хранения журнала вызовов AI | 12.12.2026 | [0334-db1-ai-runs-retention.md](0334-db1-ai-runs-retention.md) |
| 0340 | EXT1-2: несколько аккаунтов каждого вида, провайдеры АТС, секреты аккаунта | 12.12.2026 | [0340-ext1-2-multi-accounts.md](0340-ext1-2-multi-accounts.md) |
| 0341 | Ответы владельца 12.12.2026: план EXT1-3, виджеты сайтов и профиль канала | 12.12.2026 | [0341-owner-answers-ext1-3.md](0341-owner-answers-ext1-3.md) |
| 0342 | Виджеты сайтов и профиль канала (EXT1-3) | 12.12.2026 | [0342-ext1-3-site-widgets-profiles.md](0342-ext1-3-site-widgets-profiles.md) |
| 0343 | Перенос данных в миграциях под FORCE RLS (исправление 0320 и 0321) | 12.12.2026 | [0343-migration-data-under-force-rls.md](0343-migration-data-under-force-rls.md) |
| 0344 | Справка под клиента: модули и версия Smartup организации (EXT1-4, шаг 4a, KX-1) | 12.12.2026 | [0344-ext1-4a-client-help-fit.md](0344-ext1-4a-client-help-fit.md) |
| 0345 | Вкладки и колонки в статье, карточки статей раздела (EXT1-4, шаг 4b, KX-3) | 12.12.2026 | [0345-ext1-4b-tabs-columns.md](0345-ext1-4b-tabs-columns.md) |
| 0346 | Правка статьи вдвоём: присутствие, занятый блок, сохранение по блокам (EXT1-4, шаг 4c, KX-5) | 12.12.2026 | [0346-ext1-4c-coedit.md](0346-ext1-4c-coedit.md) |
| 0347 | Несколько справок на основе открытых пространств (EXT1-4, шаг 4d, KX-2) | 12.12.2026 | [0347-ext1-4d-help-sites.md](0347-ext1-4d-help-sites.md) |
| 0348 | Линия и роль "Продажи" (EXT1-5) | 12.12.2026 | [0348-ext1-5-sales-line.md](0348-ext1-5-sales-line.md) |
| 0350 | CMP1: ответы владельца и помощник агента (CMP1-1) | 12.12.2026 | [0350-cmp1-owner-answers-agent-assistant.md](0350-cmp1-owner-answers-agent-assistant.md) |
| 0351 | CMP1-2: рабочее место сотрудника на телефоне (PWA) | 12.12.2026 | [0351-cmp1-2-staff-pwa.md](0351-cmp1-2-staff-pwa.md) |
| 0360 | MR3: улучшения модуля AI по разбору | 12.12.2026 | [0360-mr3-ai-review-fixes.md](0360-mr3-ai-review-fixes.md) |
| 0361 | Перевод ответа сотрудника через фоновый процесс | 12.12.2026 | [0361-reply-translation-worker.md](0361-reply-translation-worker.md) |
| 0380 | U2-1: основа дизайна прототипа v2 | 12.12.2026 | [0380-u2-design-v2-foundation.md](0380-u2-design-v2-foundation.md) |
| 0381 | U2-1 и U2-2: слои Теза, взмах крыльев, живой логотип "Феникс" | 12.12.2026 | [0381-u2-live-logo-tez-layers.md](0381-u2-live-logo-tez-layers.md) |
| 0382 | U2-3а: группы ссылками и меню группы слева в рабочем месте | 12.12.2026 | [0382-u2-staff-shell.md](0382-u2-staff-shell.md) |
| 0383 | U2-3б: подразделы страниц колонкой рядом с меню группы, на 1024 px строкой кнопок | 12.12.2026 | [0383-u2-section-subnav.md](0383-u2-section-subnav.md) |
| 0384 | U2-4: правила UX листа UX в коде | 12.12.2026 | [0384-u2-ux-rules.md](0384-u2-ux-rules.md) |
| 0385 | U2-5а...U2-5г: главная, шапка, раздел, статья и поиск справки по холсту | 12.12.2026 | [0385-u2-help-home.md](0385-u2-help-home.md) |
| 0386 | U2-5д: страницы входа по холсту | 12.12.2026 | [0386-u2-auth.md](0386-u2-auth.md) |
| 0387 | U2-5е...U2-5к: кабинет клиента по холсту (меню в шапке, главная, список, новое обращение, страница обращения) | 12.12.2026 | [0387-u2-client-shell.md](0387-u2-client-shell.md) |
| 0388 | U2-5л: колонка очередей рабочего места по холсту | 12.12.2026 | [0388-u2-queue-nav.md](0388-u2-queue-nav.md) |
| 0389 | U2-6: решения прототипа по доступности и клиентской части | 12.12.2026 | [0389-u2-prototype-decisions.md](0389-u2-prototype-decisions.md) |
| 0390 | TQ1: качество и удобство обращений | 12.12.2026 | [0390-tq1-tickets-quality.md](0390-tq1-tickets-quality.md) |
| 0400 | Каркас проверочного набора AI на 100 обращений | 12.12.2026 | [0400-rd1-a5-ai-eval-set.md](0400-rd1-a5-ai-eval-set.md) |
| 0401 | Учебный запуск на локальном стенде: восстановление, ZAP, 500 потоков | 12.12.2026 | [0401-rd1-a6-local-drill.md](0401-rd1-a6-local-drill.md) |
| 0402 | Чаты на телефоне в браузерных тестах и разбор нестабильных тестов | 12.12.2026 | [0402-rd1-a5-tests-stability.md](0402-rd1-a5-tests-stability.md) |
| 0410 | Чат в мобильных приложениях Smartup: WebView над /m/report и push через сервер Smartup | 12.12.2026 | [0410-mob1-app-chat-push.md](0410-mob1-app-chat-push.md) |
| 0420 | SQ1: NPS, оценка в каналах, инциденты, SLA по категории клиента | 12.12.2026 | [0420-sq1-plan.md](0420-sq1-plan.md) |
| 0421 | SQ1-1: опрос NPS | 12.12.2026 | [0421-sq1-nps.md](0421-sq1-nps.md) |
| 0422 | SQ1-2: оценка обращения в виджете и в Telegram | 12.12.2026 | [0422-sq1-csat-channels.md](0422-sq1-csat-channels.md) |
| 0423 | SQ1-3: сбой сервиса как вид известной проблемы | 12.12.2026 | [0423-sq1-outages.md](0423-sq1-outages.md) |
| 0424 | SQ1-4: сроки SLA по категории клиента и отчёт организации | 12.12.2026 | [0424-sq1-sla-category.md](0424-sq1-sla-category.md) |
| 0425 | SQ1-5: проверка ответов сотрудника по чек-листу | 12.12.2026 | [0425-sq1-qa-review.md](0425-sq1-qa-review.md) |
| 0426 | SQ1-6: качество работы с клиентом и признаки "нужно внимание" | 12.12.2026 | [0426-sq1-client-health.md](0426-sq1-client-health.md) |
| 0430 | План INT1: MCP, аналитика, KPI сотрудников, биллинг и задачи Smartup | 12.12.2026 | [0430-int1-plan-mcp-analytics-billing.md](0430-int1-plan-mcp-analytics-billing.md) |
| 0431 | Показатели сотрудников (INT1-1) | 12.12.2026 | [0431-int1-staff-kpi.md](0431-int1-staff-kpi.md) |
| 0432 | Свой клиент MCP для сервера Smartup (INT1-2) | 12.12.2026 | [0432-int1-mcp-client.md](0432-int1-mcp-client.md) |
| 0433 | Лицензия клиента из биллинга Smartup (INT1-2) | 12.12.2026 | [0433-int1-smartup-billing.md](0433-int1-smartup-billing.md) |
| 0434 | Задачи клиента из таск-менеджера Smartup (INT1-3) | 12.12.2026 | [0434-int1-smartup-client-tasks.md](0434-int1-smartup-client-tasks.md) |
| 0435 | Показатели: динамика и нагрузка (INT1-4) | 12.12.2026 | [0435-int1-metrics-trend.md](0435-int1-metrics-trend.md) |
| 0436 | HRM Verifix: дни сотрудников и выгрузка KPI (INT1-6) | 12.12.2026 | [0436-int1-verifix-hrm.md](0436-int1-verifix-hrm.md) |
| 0440 | Голосовые клиентов: ответы владельца и выбор сервиса расшифровки | 12.12.2026 | [0440-vc1-owner-answers.md](0440-vc1-owner-answers.md) |
| 0441 | Плеер голосового сообщения в ленте обращения | 12.12.2026 | [0441-vc1-voice-player.md](0441-vc1-voice-player.md) |
| 0442 | Отметка качества расшифровки "Верно / Есть ошибки" | 12.12.2026 | [0442-vc1-transcript-quality.md](0442-vc1-transcript-quality.md) |
| 0443 | Авто-расшифровка голосовых из каналов | 12.12.2026 | [0443-vc1-voice-auto-transcribe.md](0443-vc1-voice-auto-transcribe.md) |
| 0444 | Голосовое посетителя в чате сайта | 12.12.2026 | [0444-vc1-site-chat-voice.md](0444-vc1-site-chat-voice.md) |
| 0445 | Gemini API как запасной сервис расшифровки | 12.12.2026 | [0445-vc1-gemini-transcriber.md](0445-vc1-gemini-transcriber.md) |
| 0446 | tinyasr на своём сервере как основной сервис расшифровки | 12.12.2026 | [0446-vc1-tinyasr.md](0446-vc1-tinyasr.md) |
| 0450 | Свободные ответы и действия AI-помощника (возможности Hugo) | 12.12.2026 | [0450-hg1-generative-answers-and-actions.md](0450-hg1-generative-answers-and-actions.md) |
| 0451 | Действия чтения помощника в режиме "тень" (HG1-6) | 12.12.2026 | [0451-hg1-read-actions-shadow.md](0451-hg1-read-actions-shadow.md) |
| 0460 | GAME1: мини-игра "Сборка заказа", пока клиент ждёт ответа в чате | 12.12.2026 | [0460-game1-wait-game.md](0460-game1-wait-game.md) |
| 0461 | GAME1: шахматы второй игрой в мини-игре чата | 12.12.2026 | [0461-game1-chess.md](0461-game1-chess.md) |
| 0462 | UXR1: приглашение в игру только при скором ответе, удобство шахмат | 13.12.2026 | [0462-uxr1-wait-game-fixes.md](0462-uxr1-wait-game-fixes.md) |
| 0470 | LH1: стабильный Lighthouse кабинета клиента и поиска справки | 13.12.2026 | [0470-lh1-client-lighthouse.md](0470-lh1-client-lighthouse.md) |
| 0471 | Рабочая копия на Windows: LF во всех текстовых файлах и имена без совпадения по регистру | 13.12.2026 | [0471-windows-lf-checkout.md](0471-windows-lf-checkout.md) |
| 0480 | SEC1: разбор враждебного текста и писем за линейное время | 13.12.2026 | [0480-sec1-text-scan-dos.md](0480-sec1-text-scan-dos.md) |
| 0490 | DOC1: база знаний как документация продукта и API | 13.12.2026 | [0490-doc1-docs-and-api.md](0490-doc1-docs-and-api.md) |
| 0500 | MR4: таблица каналов по ТЗ 19.14 и предел чата сайта без адреса | 13.12.2026 | [0500-mr4-channels-table.md](0500-mr4-channels-table.md) |
| 0501 | MR5: приглашения, обезличивание и время ответа ссылки входа | 13.12.2026 | [0501-mr5-hdu-data.md](0501-mr5-hdu-data.md) |
| 0502 | MR7: пилот с передачей в разработку вручную | 13.12.2026 | [0502-mr7-dev-tracker-manual.md](0502-mr7-dev-tracker-manual.md) |
| 0503 | MR8: почта в production, срок очереди исходящих, предел входящего письма | 13.12.2026 | [0503-mr8-mail-guard-retention.md](0503-mr8-mail-guard-retention.md) |
| 0504 | MR9: получатели рассылки проблемы без предела 5000 | 13.12.2026 | [0504-mr9-broadcast-recipients.md](0504-mr9-broadcast-recipients.md) |
| 0505 | MR10: обезличивание имени автора в комментариях к идеям | 13.12.2026 | [0505-mr10-idea-comment-author-anonymize.md](0505-mr10-idea-comment-author-anonymize.md) |
| 0506 | MR11: настройка с кодом секрета не записывается | 13.12.2026 | [0506-mr11-no-secret-settings.md](0506-mr11-no-secret-settings.md) |
| 0507 | Сервер 16 ГБ под Typesense к запуску | 14.12.2026 | [0507-typesense-server-at-launch.md](0507-typesense-server-at-launch.md) |
| 0508 | Ответы владельца: удаление через 3 года, выгрузка очереди в CSV, уточняющий вопрос AI | 14.12.2026 | [0508-owner-answers-retention-csv-clarify.md](0508-owner-answers-retention-csv-clarify.md) |
| 0509 | Выгрузка очереди в CSV и выбор столбцов | 14.12.2026 | [0509-queue-csv-and-columns.md](0509-queue-csv-and-columns.md) |
| 0510 | Уточняющий вопрос AI на расплывчатый запрос | 14.12.2026 | [0510-kb-answer-clarify.md](0510-kb-answer-clarify.md) |
| 0511 | Удаление обращений через 3 года после окончания договора | 14.12.2026 | [0511-tickets-retention-delete.md](0511-tickets-retention-delete.md) |
| 0512 | Переключаемый второй фактор сотрудников, длинная сессия и вход по ссылке | 14.12.2026 | [0512-staff-second-factor-switch.md](0512-staff-second-factor-switch.md) |
| 0513 | HDK1: улучшение модуля знаний | 14.12.2026 | [0513-hdk1-kb-improve.md](0513-hdk1-kb-improve.md) |
| 0514 | Запись настройки в журнал: прежнее значение, без пустых записей, сокращение большого значения | 14.12.2026 | [0514-hdc1-settings-audit.md](0514-hdc1-settings-audit.md) |
| 0515 | Свой срок у строки счётчика частоты | 15.12.2026 | [0515-hdc1-rate-limit-expiry.md](0515-hdc1-rate-limit-expiry.md) |
| 0516 | Общая очистка пачками в ядре | 15.12.2026 | [0516-hdc1-cleanup-batches.md](0516-hdc1-cleanup-batches.md) |
| 0517 | История объекта за весь срок и индекс автора в журнале аудита | 15.12.2026 | [0517-hdc1-audit-history-indexes.md](0517-hdc1-audit-history-indexes.md) |
| 0518 | "Последние изменения" на главной настроек: только конфигурация | 15.12.2026 | [0518-hdc1-recent-changes.md](0518-hdc1-recent-changes.md) |
| 0519 | Экран журнала аудита: период, пустой результат, имена отбора, таблица | 15.12.2026 | [0519-hdc1-audit-screen.md](0519-hdc1-audit-screen.md) |
| 0520 | GAP1, CR-4: вставка статьи или решения в ответ по "?" | 14.12.2026 | [0520-gap1-reply-article-picker.md](0520-gap1-reply-article-picker.md) |
| 0521 | GAP1, CR-2: превью ответа у свёрнутой кнопки виджета | 14.12.2026 | [0521-gap1-reply-preview.md](0521-gap1-reply-preview.md) |
| 0522 | GAP1, CR-5: "Ход ответа Теза" на странице обращения сотрудника | 14.12.2026 | [0522-gap1-ai-trace.md](0522-gap1-ai-trace.md) |
| 0523 | GAP1, CR-3: главная виджета Smartup Web | 14.12.2026 | [0523-gap1-widget-home.md](0523-gap1-widget-home.md) |
| 0524 | GAP1, CR-7: группы сообщений в переписке клиента | 14.12.2026 | [0524-gap1-message-groups.md](0524-gap1-message-groups.md) |
| 0525 | GAP1, CR-8: просмотр картинок и PDF без скачивания | 14.12.2026 | [0525-gap1-attachment-preview.md](0525-gap1-attachment-preview.md) |
| 0526 | GAP1, CR-12: продолжить обращение в Telegram или WhatsApp | 14.12.2026 | [0526-gap1-continue-in-messenger.md](0526-gap1-continue-in-messenger.md) |
| 0527 | GAP1, CR-21: высота поля ответа сотрудника | 14.12.2026 | [0527-gap1-composer-size.md](0527-gap1-composer-size.md) |
| 0528 | GAP1, А8: повтор неуспешной доставки вебхука вручную | 14.12.2026 | [0528-gap1-webhook-retry.md](0528-gap1-webhook-retry.md) |
| 0529 | GAP1, CR-9: режим разбора очереди | 14.12.2026 | [0529-gap1-queue-triage.md](0529-gap1-queue-triage.md) |
| 0530 | GAP1, CR-10: упоминание линии во внутренней заметке | 14.12.2026 | [0530-gap1-team-mentions.md](0530-gap1-team-mentions.md) |
| 0540 | HDR1: настройки сроков читаются один раз на транзакцию | 14.12.2026 | [0540-hdr1-sla-config-per-transaction.md](0540-hdr1-sla-config-per-transaction.md) |
| 0541 | HDR1: клиент читает сроки только своей категории | 15.12.2026 | [0541-hdr1-sla-category-client-own.md](0541-hdr1-sla-category-client-own.md) |
| 0542 | HDR1: руководитель линии ведёт памятки первой линии | 15.12.2026 | [0542-hdr1-line-lead-playbooks.md](0542-hdr1-line-lead-playbooks.md) |
| 0550 | HDT1, первая очередь: ошибки очереди, итог закрытия, слияние, оценка, индексы | 14.12.2026 | [0550-hdt1-first-wave.md](0550-hdt1-first-wave.md) |
| 0551 | HDT1, Б2: отсчёт ожидания клиента от входа в статус | 15.12.2026 | [0551-hdt1-waiting-customer-since.md](0551-hdt1-waiting-customer-since.md) |
| 0552 | HDT1, Б5 и Б6: передача правилом и срок "взять в работу" по текущему приоритету | 15.12.2026 | [0552-hdt1-line-transfers-by-rule.md](0552-hdt1-line-transfers-by-rule.md) |
| 0553 | HDT1, М6 и Б9: слияние без дедлока, подписчики дубля | 15.12.2026 | [0553-hdt1-merge-chain-watchers.md](0553-hdt1-merge-chain-watchers.md) |
| 0554 | HDT1, часть Г: порядок в коде модуля hdt | 15.12.2026 | [0554-hdt1-code-order.md](0554-hdt1-code-order.md) |
| 0555 | HDT1, Б7 и Б8: итог "Клиент не ответил", повторное открытие сотрудником | 15.12.2026 | [0555-hdt1-no-response-and-reopen.md](0555-hdt1-no-response-and-reopen.md) |
| 0556 | HDT1, М11: порядок условий в политиках удаления по сроку | 15.12.2026 | [0556-hdt1-retention-policy-order.md](0556-hdt1-retention-policy-order.md) |
| 0557 | HDT1, И4, И5, К11: поле ответа сотрудника | 15.12.2026 | [0557-hdt1-composer-combobox.md](0557-hdt1-composer-combobox.md) |
| 0558 | HDT1, И10 и И11: единые термины | 15.12.2026 | [0558-hdt1-terms.md](0558-hdt1-terms.md) |
| 0559 | HDT1, М2, М4, М8, М10: масштаб очереди и карточки | 15.12.2026 | [0559-hdt1-queue-scale.md](0559-hdt1-queue-scale.md) |
| 0560 | HDU1: улучшение модуля hdu | 14.12.2026 | [0560-hdu1-improve.md](0560-hdu1-improve.md) |
| 0561 | HDI1: улучшение модуля hdi | 15.12.2026 | [0561-hdi1-improve.md](0561-hdi1-improve.md) |
| 0562 | HDN1: улучшение модуля hdn | 15.12.2026 | [0562-hdn1-improve.md](0562-hdn1-improve.md) |
| 0563 | HDP1: улучшение модуля hdp | 15.12.2026 | [0563-hdp1-improve.md](0563-hdp1-improve.md) |
| 0564 | HDA1: улучшение модуля hda (AI) | 16.12.2026 | [0564-hda1-improve.md](0564-hda1-improve.md) |
| 0565 | HDT2: второй круг улучшения модуля обращений | 16.12.2026 | [0565-hdt2-improve.md](0565-hdt2-improve.md) |
| 0566 | AU1: свежий вход сотрудника только паролем, напоминание о втором факторе, сроки SLA в транзакции сотрудника | 16.12.2026 | [0566-au1-staff-sign-in-and-sla-settings.md](0566-au1-staff-sign-in-and-sla-settings.md) |
| 0567 | HDK2: второй круг улучшения модуля базы знаний | 17.12.2026 | [0567-hdk2-improve.md](0567-hdk2-improve.md) |
| 0568 | HDA2: второй круг улучшения модуля hda (AI) | 16.12.2026 | [0568-hda2-improve.md](0568-hda2-improve.md) |
| 0570 | ST1: настройки по стратегии Smartup 2026 | 16.12.2026 | [0570-st1-strategy.md](0570-st1-strategy.md) |
| 0571 | Браузерные тесты, падавшие на main (17.12.2026) | 17.12.2026 | [0571-e2e-main-fixes.md](0571-e2e-main-fixes.md) |
| 0572 | Скорость проверок и тестов: кеш линтера, параллельный pnpm check, браузерные на шести воркерах, ложные падения | 17.12.2026 | [0572-checks-and-tests-speed.md](0572-checks-and-tests-speed.md) |
| 0575 | AU2: надёжные проверки и инфраструктура впритык | 16.12.2026 | [0575-au2-ci-and-infrastructure.md](0575-au2-ci-and-infrastructure.md) |
| 0576 | HO1: подготовка проекта к передаче команде разработки | 17.12.2026 | [0576-ho1-handover.md](0576-ho1-handover.md) |
| 0580 | HDW1: улучшение модуля hdw | 16.12.2026 | [0580-hdw1-improve.md](0580-hdw1-improve.md) |
| 0600 | HDH1: улучшение модуля hdh (каналы связи) | 15.12.2026 | [0600-hdh1-improve.md](0600-hdh1-improve.md) |
| 0601 | Игры в ожидании ответа | 17.12.2026 | [0601-wait-games.md](0601-wait-games.md) |
| 0602 | Галерея игр и свой магазин в чате | 17.12.2026 | [0602-chat-arcade.md](0602-chat-arcade.md) |
| 0610 | RET1. Очередь рисков и сроки контакта с клиентом | 17.12.2026 | [0610-ret1-client-care.md](0610-ret1-client-care.md) |
| 0611 | UX9. Навигация, поддержка, самообслуживание и удержание в Hub | 17.12.2026 | [0611-ux9-hub.md](0611-ux9-hub.md) |
| 0612 | RET1. Отток плательщиков, продления договоров и работа Customer Care | 18.12.2026 | [0612-ret1-report.md](0612-ret1-report.md) |
| 0613 | RET1. Разбор ухода плательщика в месячном отчёте | 18.12.2026 | [0613-ret1-losses.md](0613-ret1-losses.md) |
| 0614 | RET1. Причины ухода, просрочки и оплата после разговора | 18.12.2026 | [0614-ret1-analytics.md](0614-ret1-analytics.md) |
| 0615 | RET1. Предупреждение об уходе и контроль задач | 18.12.2026 | [0615-ret1-alerts.md](0615-ret1-alerts.md) |
| 0616 | UX9. Список обращений во время ответа | 18.12.2026 | [0616-ux9-dialogs.md](0616-ux9-dialogs.md) |
| 0617 | RET1. Оплата и продление после предупреждения о высоком риске | 18.12.2026 | [0617-ret1-warning-results.md](0617-ret1-warning-results.md) |
| 0618 | ZC1. История автора в обращении и просмотр очереди | 18.12.2026 | [0618-zc1-ticket-context.md](0618-zc1-ticket-context.md) |
| 0619 | MET1. Отчёты по сервису и качеству материалов | 18.12.2026 | [0619-met1-reports.md](0619-met1-reports.md) |
| 0620 | MET1 P1. Критерии и хранение | 18.12.2026 | [0620-met1-p1.md](0620-met1-p1.md) |
| 0621 | MET1 P1. Сравнение версий API до выпуска | 19.12.2026 | [0621-met1-api-comparison.md](0621-met1-api-comparison.md) |
| 0622 | UX9. Переписка и редактор сотрудника | 18.12.2026 | [0622-ux9-thread.md](0622-ux9-thread.md) |
| 0623 | UX9. Список живых чатов рядом с перепиской | 19.12.2026 | [0623-ux9-chat-inbox.md](0623-ux9-chat-inbox.md) |
| 0624 | MET1 P1. Документация релиза и обращения после выхода | 19.12.2026 | [0624-met1-release-quality.md](0624-met1-release-quality.md) |
| 0625 | MET1 P1. Связь статей с повторными обращениями | 19.12.2026 | [0625-met1-knowledge-impact.md](0625-met1-knowledge-impact.md) |
| 0626 | RET1. Предупреждение оттока, продления и проверка результатов | 19.12.2026 | [0626-ret1-prevention.md](0626-ret1-prevention.md) |
| 0627 | Разбор очереди и совместная работа | 19.12.2026 | [0627-zc-workspace.md](0627-zc-workspace.md) |
| 0628 | CC1. Контакт сотрудника и обязательства перед клиентом | 20.12.2026 | [0628-cc1-contacts.md](0628-cc1-contacts.md) |
| 0629 | CC1. Учебный разбор контактов | 20.12.2026 | [0629-cc1-training.md](0629-cc1-training.md) |
| 0630 | CC1. Проверка произвольных учебных диалогов и обязательств | 20.12.2026 | [0630-cc1-local-dialogues.md](0630-cc1-local-dialogues.md) |
| 0631 | CC1. Исполнение договорённостей, ограничения связи и контроль качества | 21.12.2026 | [0631-cc1-actions.md](0631-cc1-actions.md) |
| 0632 | RET1. Контроль расчёта на тестовых данных | 20.12.2026 | [0632-ret1-control.md](0632-ret1-control.md) |
| 0633 | CC1. Довести исторические запреты до звонков | 21.12.2026 | [0633-cc1-media-backfill.md](0633-cc1-media-backfill.md) |
| 0634 | HDA. Отбор кандидатов перед проверкой строк | 21.12.2026 | [0634-hda-code-candidates.md](0634-hda-code-candidates.md) |
| 0635 | MET1 P1. Ответы Теза, передачи и нагрузка поддержки | 19.12.2026 | [0635-met1-tez-impact.md](0635-met1-tez-impact.md) |
| 0636 | Выбор способа входа в кабинет клиента | 22.12.2026 | [0636-client-login.md](0636-client-login.md) |
| 0637 | Работа в локальной main и проверки по объёму изменений | 22.12.2026 | [0637-local-main.md](0637-local-main.md) |
| 0638 | Внутренние связи релиза | 22.12.2026 | [0638-hdk-release-links.md](0638-hdk-release-links.md) |
| 0639 | SRCH1. Поиск и быстрый подбор | 22.12.2026 | [0639-srch1.md](0639-srch1.md) |
| 0640 | SRCH1. Видимость обращений в поиске клиента | 23.12.2026 | [0640-srch1-ticket-visibility.md](0640-srch1-ticket-visibility.md) |
| 0641 | SRCH1. Проверки актора при подсчёте обращений | 23.12.2026 | [0641-srch1-ticket-actor.md](0641-srch1-ticket-actor.md) |
| 0642 | SRCH1. Исправление раскладки в индексе и проверка поставщика векторов | 23.12.2026 | [0642-srch1-provider-checks.md](0642-srch1-provider-checks.md) |
| 0643 | SRCH1. Предварительный отбор заголовков по триграммам | 23.12.2026 | [0643-srch1-title-mask.md](0643-srch1-title-mask.md) |
| 0644 | SRCH1. Одна попытка на создание пустой сессии подсказок | 23.12.2026 | [0644-srch1-miss-quota.md](0644-srch1-miss-quota.md) |
| 0645 | SRCH1. Одновременные показы решений в одной сессии | 23.12.2026 | [0645-srch1-shown.md](0645-srch1-shown.md) |
| 0646 | SRCH1. Подтверждение клиентских подсказок и учёт пустых ответов | 23.12.2026 | [0646-srch1-suggestion-confirmation.md](0646-srch1-suggestion-confirmation.md) |
| 0647 | SRCH1. Две квоты клиентской подсказки за одну команду | 23.12.2026 | [0647-srch1-client-quotas.md](0647-srch1-client-quotas.md) |
| 0648 | SRCH1. Группировка ключей при оценке заголовков | 23.12.2026 | [0648-srch1-title-groups.md](0648-srch1-title-groups.md) |
| 0649 | SRCH1. Хранение вектора короткого документа | 24.12.2026 | [0649-srch1-vector-storage.md](0649-srch1-vector-storage.md) |
| 0650 | SRCH1. Клиентская оценка и порядок при равенстве | 24.12.2026 | [0650-srch1-selection.md](0650-srch1-selection.md) |
| 0651 | Next.js 16.5.2 и один образ приложения для всех сред | 24.12.2026 | [0651-rdy1-release.md](0651-rdy1-release.md) |
| 0652 | UX9. Управление индексацией поиска | 24.12.2026 | [0652-ux9-search-control.md](0652-ux9-search-control.md) |
| 0653 | RDY1. Независимая история версий вложений | 24.12.2026 | [0653-rdy1-file-history.md](0653-rdy1-file-history.md) |
| 0654 | OPS1. Подготовка сервера сценарием, таймеры systemd и документы эксплуатации | 24.12.2026 | [0654-ops1-provision.md](0654-ops1-provision.md) |
| 0655 | Состав первого пилота и перенос четырёх условий допуска | 24.12.2026 | [0655-first-pilot-scope.md](0655-first-pilot-scope.md) |
| 0656 | Ядро, этап 0: обязательный второй фактор, сигналы о действиях администратора, одна проверка администратора | 25.12.2026 | [0656-hdc2-admin-protection.md](0656-hdc2-admin-protection.md) |
| 0657 | HDK3: чтение базы знаний сотрудником и простое рабочее место автора | 25.12.2026 | [0657-hdk3-staff-reading.md](0657-hdk3-staff-reading.md) |
| 0658 | Ядро, этап 1: реестр настроек, экран "Функции", состояние системы, сессии сотрудника | 25.12.2026 | [0658-hdc2-functions.md](0658-hdc2-functions.md) |
| 0659 | Перечень разрешений сотрудников | 25.12.2026 | [0659-hdc2-permissions.md](0659-hdc2-permissions.md) |
| 0660 | Справочник модулей продукта ведёт администратор с экрана | 25.12.2026 | [0660-hdr2-product-modules.md](0660-hdr2-product-modules.md) |
| 0661 | Правила интерфейса: образцы, справочник компонентов и новые проверки | 25.12.2026 | [0661-hdc2-design-system.md](0661-hdc2-design-system.md) |
| 0662 | Пересчёт сроков открытых обращений после правки графика и праздников | 25.12.2026 | [0662-hdr2-sla-recalc.md](0662-hdr2-sla-recalc.md) |
| 0663 | Экран сроков из четырёх вкладок, сроки каналов и цели | 25.12.2026 | [0663-hdr2-sla-screen.md](0663-hdr2-sla-screen.md) |
| 0664 | HDK3: редактор, документация API и свой домен базы | 25.12.2026 | [0664-hdk3-api-docs-and-domains.md](0664-hdk3-api-docs-and-domains.md) |
| 0665 | Системный актор на пути запроса: только через исключение с причиной | 25.12.2026 | [0665-hdc2-system-on-request.md](0665-hdc2-system-on-request.md) |
| 0666 | "Срок скоро" определён один раз, уведомления исполнителю и просрочка "взять в работу" | 25.12.2026 | [0666-hdr2-sla-soon.md](0666-hdr2-sla-soon.md) |
| 0667 | Переменные в шаблонах ответов | 25.12.2026 | [0667-hdr2-template-variables.md](0667-hdr2-template-variables.md) |
| 0668 | Слияние и описание тегов | 25.12.2026 | [0668-hdr2-tags-merge.md](0668-hdr2-tags-merge.md) |
| 0669 | HDK3: дерево справки, релизы и кнопки сроков | 25.12.2026 | [0669-hdk3-reader-and-releases.md](0669-hdk3-reader-and-releases.md) |
| 0670 | HDK3: исправление текста опубликованного релиза | 25.12.2026 | [0670-hdk3-release-text-correction.md](0670-hdk3-release-text-correction.md) |
| 0671 | Область системного актора в базе: ограничивающие политики на 15 таблиц | 25.12.2026 | [0671-hdc2-system-scope.md](0671-hdc2-system-scope.md) |
| 0672 | Действия журнала и пределы частоты описывает модуль, а не ядро | 25.12.2026 | [0672-hdc2-module-catalogs.md](0672-hdc2-module-catalogs.md) |
| 0673 | Просроченное обращение считается нарушением сразу | 25.12.2026 | [0673-hdr2-overdue-is-breach.md](0673-hdr2-overdue-is-breach.md) |
| 0674 | Вкладки на одной странице, проверка подзаголовков и карточек | 25.12.2026 | [0674-hdc2-panel-tabs-and-view-rules.md](0674-hdc2-panel-tabs-and-view-rules.md) |
| 0675 | Размер пачки модели векторов ограничен: иначе служба не запускается | 25.12.2026 | [0675-tei-batch-tokens.md](0675-tei-batch-tokens.md) |
| 0676 | HDK3: прежние адреса справки на экране администратора | 25.12.2026 | [0676-hdk3-redirects-admin.md](0676-hdk3-redirects-admin.md) |
| 0677 | HDK3: архив базы знаний | 25.12.2026 | [0677-hdk3-space-archive.md](0677-hdk3-space-archive.md) |
| 0678 | HDT2, часть Ж: ответы владельца по правилам обращений | 25.12.2026 | [0678-hdt2-owner-answers.md](0678-hdt2-owner-answers.md) |
| 0679 | HDK3: сертификаты и отбор адресов на доменах баз | 25.12.2026 | [0679-hdk3-domain-certificates.md](0679-hdk3-domain-certificates.md) |
| 0680 | Система на запросе человека называет организацию или вид широкого доступа | 26.12.2026 | [0680-hdc2-system-marks.md](0680-hdc2-system-marks.md) |
