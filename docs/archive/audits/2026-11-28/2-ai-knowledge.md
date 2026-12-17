# Сверка ТЗ с кодом: AI, знания, идеи, автоматизация (часть B)

Ветка main, коммит c6b8f58. Проверено чтением и grep, тесты и наборы `eval:*` не запускались (нужен Docker и долгий прогон). Опорный перечень исполнителя `docs/plans/M9-requirements.md` сверен с кодом: все тестовые файлы, на которые он ссылается для этих семейств, существуют; для кодов, не названных в тестах прямо, найден тест по поведению. Изменения ТЗ сверены по `docs/archive/TZ-1.2-changes.md`.

## 1. Сводка в цифрах

148 требований раздела 7 (FR-SOL 19, FR-IDEA 16, FR-DEV 6, FR-MET 11, FR-AI 21, FR-TRI 6, FR-KP 13, FR-CAND 9, FR-ANN 4, FR-AUTO 13, FR-AGT 15, FR-CODE 15).

| Статус | Число |
|---|---|
| Сделано | 75 |
| Заглушка (Claude API, векторы BGE-M3, Hermes Agent, API таск-менеджера, отчёт-пример сканирования) | 65 |
| Частично | 2 (FR-MET-11, FR-SOL-14) |
| Изменено решением | 5 (FR-ANN-02, FR-AUTO-04, FR-AUTO-07, FR-AUTO-09, FR-AUTO-12) |
| Заблокировано владельцем | 1 (FR-CODE-01) |
| Не сделано | 0 |

Сценарии: S6, S9 сделаны; S5, S8, S11 проходят только на заглушках. Пороги 15.4 не измерены; пороги 15.6 частично (только то, что держит код, на заглушке). Вехи: M5c, M7, M8b, M8c приняты по критериям (M8b и M8c на тестовом клиенте MCP и отчёте-примере); M5, M5b, M8 частично.

Расхождение с перечнем исполнителя: там FR-MET-11 и FR-SOL-14 "сделано", FR-CAND-01, FR-CAND-02, FR-SOL-08, FR-IDEA-13 "сделано" без пометки о заглушке, а FR-DEV-02, 05, 06 "на заглушке", хотя ручной режим полностью рабочий.

## 2. Таблица

Обозначения статуса: С - сделано, З - заглушка, Ч - частично, И - изменено решением, Б - заблокировано владельцем. Пути тестов от `tests/`.

### 7.5 Решения и подсказка (FR-SOL)

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-SOL-01 | Поля, статусы, переводы | С | `src/modules/hdk`; `integration/hdk-publish.test.ts` |
| FR-SOL-02 | Из обращения или с нуля, ссылка только сотрудникам | С | `integration/hdk-draft.test.ts`, `hdk-publish.test.ts` |
| FR-SOL-03 | Обезличенный черновик от Claude | З (Claude) | `src/modules/hda/api/draft.ts`, `src/modules/hdt/api/solution-source.ts`; `integration/hdk-draft.test.ts`, `e2e/solutions-ai.spec.ts` |
| FR-SOL-04 | Проверка ПДн, внутренних имён, доменов | С | `src/modules/hdk/checks.ts`; `unit/hdk-checks.test.ts`, `integration/hda-candidate-actions.test.ts` |
| FR-SOL-05 | Публикуют agent_l2, care, admin | С | `integration/hdk-publish.test.ts` |
| FR-SOL-06 | Машинные переводы с пометкой | З (Claude) | `integration/hdk-translations.test.ts` |
| FR-SOL-07 | Сигнатура ошибки | С | `src/modules/hdk/signature.ts`; `unit/hdk-signature.test.ts` |
| FR-SOL-08 | Три шага: сигнатура, полнотекст, смысл | З (векторы) | `src/modules/hdk/core/search.ts`; `integration/hdk-suggest.test.ts`. `EMBEDDINGS=stub` по умолчанию (`src/env.ts:244`), BGE-M3 через TEI не проверен |
| FR-SOL-09 | Нет уверенных - нет блока | С | `unit/hdk-ranking.test.ts` |
| FR-SOL-10 | Запасные языки | С | `unit/hdk-ranking.test.ts` |
| FR-SOL-11 | Помогло / Не помогло | С | `e2e/solutions-suggest.spec.ts` |
| FR-SOL-12 | Число клиентов без названий | С | `src/modules/hdk/api/suggest.ts` (orgCount); `integration/hdk-suggest.test.ts:105` |
| FR-SOL-13 | Учёт показов и исходов | С | `integration/hdk-suggest.test.ts:170` |
| FR-SOL-14 | p95 не больше 500 мс | Ч | `perf/suggest-p95.test.ts` (не в CI): p95 107-113 мс, но на заглушке векторов и пути PostgreSQL (решения 0054, 0068); путь Typesense и настоящие векторы не замерены |
| FR-SOL-15 | Только вошедшим и виджету | С | `integration/embed-widget.test.ts` |
| FR-SOL-16 | Форма решения | С | `unit/hdk-doc-schema.test.ts` |
| FR-SOL-17 | "Только через сотрудника" (internal) | С | `integration/hdk-tables.test.ts`, `hda-first-line.test.ts:176` |
| FR-SOL-18 | Устаревший перевод | С | `integration/hdk-translations.test.ts`; решение 0109 |
| FR-SOL-19 | Статистика решения, пересмотр при >40% | С | `integration/hdk-metrics.test.ts`, `ai-metrics.test.ts` |

### 7.7 Биржа идей (FR-IDEA)

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-IDEA-01 | Поля и вложения | С | `src/modules/hdi`; `integration/hdi-submit.test.ts` |
| FR-IDEA-02 | Похожие при вводе | С | `integration/hdi-similar.test.ts` (смысловая часть на заглушке векторов) |
| FR-IDEA-03 | Модерация, слияние без задвоения | С | `integration/hdi-moderate.test.ts` |
| FR-IDEA-04 | Один голос, отзыв | С | `integration/hdi-board.test.ts:66`, `hdi-vote-tabs.test.ts` |
| FR-IDEA-05 | Голоса сотрудников не в счёт | С | Сотрудник голосовать не может вовсе: `voteTx` принимает только `ClientActor` (`src/modules/hdi/core/votes.ts`), политики `hdi_votes_client_*` в `drizzle/0079_hdi_ideas.sql`. Прямого теста "голос сотрудника" не нашёл |
| FR-IDEA-06 | Автор по имени, организация по флагу | С | `integration/hdi-board.test.ts:103` |
| FR-IDEA-07 | Комментарии, скрытие, значок | С | `integration/hdi-comments.test.ts` |
| FR-IDEA-08 | Статусы | С | `integration/hdi-moderate.test.ts`, `hdi-development.test.ts` |
| FR-IDEA-09 | Топ-5 1-го в 09:00 Ташкент | С | `src/worker/main.ts:84`; `integration/hdi-cycles.test.ts:55` (подмена времени) |
| FR-IDEA-10 | Выбор не лидера с объяснением | С | `integration/hdi-cycles.test.ts:156` |
| FR-IDEA-11 | Уведомления о смене статуса | С | `integration/hdi-notices.test.ts` |
| FR-IDEA-12 | В таск-менеджер тем же адаптером | С | `integration/hdi-development.test.ts` (ручной режим) |
| FR-IDEA-13 | Машинный перевод идеи | З (Claude) | `integration/hdi-submit.test.ts`, `hdi-board.test.ts:103`; решение 0150 |
| FR-IDEA-14 | Списки, фильтр, поиск | С | `integration/hdi-board.test.ts:15,54` |
| FR-IDEA-15 | Разбивка голосов для product | С | `integration/hdi-staff.test.ts:32` |
| FR-IDEA-16 | Отбор месяца, архив | С | `integration/hdi-cycles.test.ts:235` |

### 7.9 Передача в разработку (FR-DEV)

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-DEV-01 | `DevTracker`, две реализации | З (API таск-менеджера) | `src/modules/hdw/dev-tracker`; `unit/hdw/dev-tracker.test.ts`; `DEV_TRACKER=manual` по умолчанию |
| FR-DEV-02 | Ручной ввод номера и ссылки | С | `e2e/dev-tasks.spec.ts:47` |
| FR-DEV-03 | Создание задачи через API | З | `integration/dev-tracker-contract.test.ts`, `unit/hdw/smartup-tracker.test.ts` (контракт без настоящего API) |
| FR-DEV-04 | Вебхук или опрос 15 мин | З | `src/worker/main.ts:66` (`devtasks.sync */15`); `unit/hdw/tracker-sign.test.ts` |
| FR-DEV-05 | Закрытие задачи не решает обращение | С | `integration/dev-tasks.test.ts` |
| FR-DEV-06 | Несколько обращений и идей к задаче | С | `integration/dev-tasks.test.ts`, `hdi-development.test.ts` |

### 7.12 Метрики (FR-MET)

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-MET-01 | Основные показатели | С | `integration/metrics.test.ts`, `e2e/metrics.spec.ts`; уточнение решения 0042 |
| FR-MET-02 | Доля самостоятельно решённых | С | `integration/hdk-metrics.test.ts` |
| FR-MET-03 | Источники обращений | С | `integration/widget-mode-b.test.ts` |
| FR-MET-04 | Срезы, CSV | С | `integration/metrics.test.ts`, `src/app/[locale]/(agent)/agent/metrics/export` |
| FR-MET-05 | Частые сигнатуры без решения | С | `integration/hdk-metrics.test.ts` |
| FR-MET-06 | Показатели помощника | С | `integration/ai-metrics.test.ts:111` (расходы считаются по ценам из `hda/pref.ts`, настоящих счетов нет) |
| FR-MET-07 | Низкие оценки с разбором | С | `integration/metrics.test.ts` |
| FR-MET-08 | Известные проблемы | С | `integration/problems-metrics.test.ts` |
| FR-MET-09 | Решения и кандидаты | С | `integration/problems-metrics.test.ts` |
| FR-MET-10 | По линиям и каналам | С | `integration/widget-mode-b.test.ts`, `e2e/metrics.spec.ts` |
| FR-MET-11 | Польза знаний из кода и работа AI-сотрудника | Ч | Два числа FR-CODE-15 есть, но в разделе "Знания из кода", а не на странице показателей (`src/modules/hda/api/code-knowledge.ts:367`, план M8c, строка 54). "Число заметок AI-сотрудника и доля утверждённых черновиков" не найдены ни в `src`, ни на странице `/agent/metrics`; тест в перечне (`ai-metrics.test.ts`) этого не проверяет |

### 7.13 AI-помощник первой линии (FR-AI)

Все 21 работают на заглушке Claude. Колонка "Держит код": правило обеспечено кодом и проверено полностью уже на заглушке; качество выбора моделью (решение, вопрос, тема) на настоящей модели не проверялось ни разу.

| Код | Кратко | Статус | Держит код | Где |
|---|---|---|---|---|
| FR-AI-01 | Ответ за 60 с | З | да (сторож) | `integration/hda-first-line.test.ts:210` |
| FR-AI-02 | Источники только опубликованное | З | да | `hda-first-line.test.ts:80,176` |
| FR-AI-03 | Шаги из решения без изменений, шаблон вступления | З | да | `hda-first-line.test.ts:80`, `e2e/ai-first-line.spec.ts:76` |
| FR-AI-04 | Уточняющий вопрос из двух заголовков | З | частично (выбор пары - модель) | `hda-first-line.test.ts:164` |
| FR-AI-05 | Передача со сроком, до трёх вопросов по id | З | частично | `hda-first-line.test.ts` |
| FR-AI-06 | Обязательная передача, списки слов | З | да | `unit/hda-topics.test.ts`, `unit/hda-language.test.ts`, `hda-first-line.test.ts:112,123` |
| FR-AI-07 | P1 только при точной сигнатуре | З | да | `integration/hdt-ai-state.test.ts`, `hda-first-line.test.ts:432` |
| FR-AI-08 | Подпись Теза, кнопки только у автора ai | З | да | `e2e/ai-first-line.spec.ts:101`, `hda-first-line.test.ts:445` |
| FR-AI-09 | Не больше трёх ответов | З | да | `hda-first-line.test.ts:131` |
| FR-AI-10 | Не меняет поля, "Решено" только клиентом | З | да | `integration/hdt-ai-feedback.test.ts` |
| FR-AI-11 | Без обещаний, internal не показывается | З | частично (обещания зависят от модели, но клиент видит только текст решения) | `eval/ai.test.ts`, `hda-first-line.test.ts:176` |
| FR-AI-12 | Язык, проверка машинного перевода | З | да | `hda-first-line.test.ts:222` |
| FR-AI-13 | Резюме для сотрудника "AI, не проверено" | З | нет (резюме пишет модель) | `integration/hda-triage.test.ts`, `e2e/ai-first-line.spec.ts:158` |
| FR-AI-14 | Причины передачи | З | да | 14 причин вместо 10 (`TZ-1.2-changes.md`, решения 0086, 0159) |
| FR-AI-15 | Сбой Claude - сотрудникам | З | да | `hda-first-line.test.ts:142,152` (режимы not_json, truncated, refusal, slow) |
| FR-AI-16 | Отметка "неверно" | З | да | `integration/hda-review.test.ts` |
| FR-AI-17 | Выключатели, пределы, $100 | З | да | `src/modules/hda/pref.ts:163`; `integration/hda-limits.test.ts`, `e2e/ai-settings.spec.ts`. Цены настоящего API не сверены |
| FR-AI-18 | Учёт по обращению | З | да | `integration/ai-metrics.test.ts` |
| FR-AI-19 | Подпись на форме | З | да | `src/modules/hda/api/eligibility.ts`; `e2e/ai-first-line.spec.ts` |
| FR-AI-20 | Нет инструментов, решает код | З | да | `src/modules/hda/assemble.ts`; `unit/hda-assemble.test.ts` |
| FR-AI-21 | Очистка ввода, журнал без текста | З | да | `integration/hda-limits.test.ts`; решения 0030, 0149, 0157 |

### 7.14 AI-разбор (FR-TRI)

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-TRI-01 | Модуль, тип, заголовок, резюме | З (Claude) | `src/modules/hda/first-line/triage.ts`; `integration/hda-triage.test.ts` |
| FR-TRI-02 | Принятие по полю, проверка заголовка | З | `unit/hda-triage-text.test.ts`, `e2e/ai-first-line.spec.ts:158`; решение 0153 |
| FR-TRI-03 | "Проверьте приоритет" | З | `integration/hda-triage.test.ts` |
| FR-TRI-04 | Отключение поля ниже 70% | З | `src/modules/hda/api/triage-jobs.ts`, `pref.ts:150` (с условием 30 решений, `TZ-1.2-changes.md`) |
| FR-TRI-05 | Один вызов с первой линией | З | `integration/hda-triage.test.ts` |
| FR-TRI-06 | Клиент не видит | З | `integration/hda-triage.test.ts`, `e2e/ai-first-line.spec.ts` |

### 7.15 Известные проблемы (FR-KP)

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-KP-01 | Поля записи | С | `src/modules/hdp`; `integration/hdp-problems.test.ts` |
| FR-KP-02 | Статусы | С | `integration/hdp-problems.test.ts` (добавлен статус `draft`, решение 0116) |
| FR-KP-03 | Кто ведёт, создание из обращения | С | `e2e/known-problem-s9.spec.ts` |
| FR-KP-04 | Привязка вручную, массово, по сигнатуре | С | `integration/hdp-links.test.ts` |
| FR-KP-05 | Блок у клиента | С | `integration/hdp-client.test.ts` |
| FR-KP-06 | Обновление для всех с подтверждением | С | `integration/hdp-broadcasts.test.ts:58,77` |
| FR-KP-07 | Закрытие переводит в "Решено" | С | `integration/hdp-broadcasts.test.ts:200` |
| FR-KP-08 | Баннер в виджете | С | `integration/hdp-client.test.ts`; на портале баннер над формой (решение 0100) |
| FR-KP-09 | Страница для клиентов | С | `integration/hdp-client.test.ts`, `e2e/known-problem-client.spec.ts` |
| FR-KP-10 | Сводка для сотрудника | С | `integration/problems-metrics.test.ts` |
| FR-KP-11 | Задача разработки, напоминание | С | `integration/dev-tasks.test.ts`; решение 0104 |
| FR-KP-12 | Помощник отвечает описанием проблемы без модели | С | `integration/hda-first-line.test.ts:349` |
| FR-KP-13 | SLA продолжается, фильтр | С | `integration/problems-metrics.test.ts` |

### 7.16 Кандидаты (FR-CAND)

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-CAND-01 | Фоновый черновик после закрытия | З (Claude) | `src/modules/hda/candidates/run.ts`, `src/worker/main.ts:79`; `integration/hda-candidates.test.ts` |
| FR-CAND-02 | Склейка по смыслу | З (векторы) | `src/modules/hda/candidates/merge.ts`; `unit/hda-candidate-merge.test.ts` |
| FR-CAND-03 | Совпадение с решением - счётчик | С | `integration/hda-candidates.test.ts`; отдельный `machine_match_count` (решения 0154, 0181) |
| FR-CAND-04 | Очередь и действия | С | `integration/hda-candidate-actions.test.ts`, `e2e/candidates.spec.ts` |
| FR-CAND-05 | Отклонённый ждёт пяти источников | С | `integration/hda-candidates.test.ts` |
| FR-CAND-06 | Не виден клиентам и подсказке | С | `integration/hda-candidate-actions.test.ts:65` |
| FR-CAND-07 | Проверка ПДн | С | `integration/hda-candidate-actions.test.ts` |
| FR-CAND-08 | Показатели | С | `integration/problems-metrics.test.ts` |
| FR-CAND-09 | Недоверенный черновик | С | `integration/hdk-untrusted-publish.test.ts`, `unit/hdk-checks.test.ts` |

### 7.17 Автоматизация (FR-AUTO)

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-AUTO-01 | Правило, только admin | С | `integration/rules-admin.test.ts`, `e2e/rules.spec.ts` |
| FR-AUTO-02 | События | С | `src/modules/hdw/pref.ts:7` (все 10); `integration/domain-events.test.ts` |
| FR-AUTO-03 | Условия | С | `src/modules/hdw/rule-schema.ts`; `unit/hdw/evaluate.test.ts` |
| FR-AUTO-04 | Действия | И | Telegram-чат только дежурных из настройки (`TZ-1.2-changes.md`, строка FR-AUTO-04); `integration/rules-engine.test.ts` |
| FR-AUTO-05 | Правило как данные, схема | С | `integration/rules-admin.test.ts:74` |
| FR-AUTO-06 | Порядок, "остановить" | С | `integration/rules-engine.test.ts` |
| FR-AUTO-07 | Защита от зацикливания | И | Решение 0044, п. 1: правило приостанавливается на обращении, отключается при пределе на обращениях трёх организаций; `integration/rules-engine.test.ts:368,389` |
| FR-AUTO-08 | Пробный прогон на 100 | С | `integration/rules-dry-run.test.ts`; решение 0045 |
| FR-AUTO-09 | История и аудит | И | Решение 0043: уведомление предустановленного правила не пишется в историю обращения; `integration/hdp-links.test.ts` |
| FR-AUTO-10 | Исходящий вебхук | С | `src/modules/hdw/webhook-sign.ts`; `integration/webhooks.test.ts` |
| FR-AUTO-11 | Пометка автоматического ответа | С | `integration/rules-engine.test.ts` |
| FR-AUTO-12 | Встроенное как предустановленные правила | И | Правилами только P1, нарушение срока, оценка 1-2 (получает `care`); подсветка, напоминание и автозакрытие в коде. Решение 0043, п. 1 и 10, принято владельцем (0181, строка 17); `integration/builtin-rules.test.ts` |
| FR-AUTO-13 | Теги | С | `integration/tags.test.ts`, `e2e/tags.spec.ts` |

### 7.18 Объявления (FR-ANN)

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-ANN-01 | Создание care/admin | С | `integration/hdp-announcements.test.ts`, `e2e/announcements.spec.ts` (перевод на заглушке Claude) |
| FR-ANN-02 | Баннер в портале, виджете, над формой | И | Решение 0102: аудитория "модуль" видна всем на главной, в форме и виджете только при известном модуле |
| FR-ANN-03 | Помощник сообщает о сбое | С | `integration/hda-first-line.test.ts:396` (без модели, сразу передача) |
| FR-ANN-04 | Закрыть баннер, архив | С | `integration/hdp-announcements.test.ts` |

### 7.21 Сервер MCP и AI-сотрудник (FR-AGT)

Все 15: сторона портала сделана, проверена тестовым клиентом MCP (`tests/e2e/helpers`, `e2eMcpClient`). Hermes Agent не подключался, токен в production не выпущен (ждёт юриста, вопросы 19 и 40 ТЗ).

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-AGT-01 | Сервер MCP | З (Hermes) | `src/modules/hda/agent/server.ts` (свой JSON-RPC, решение 0110); `integration/hda-mcp-server.test.ts` |
| FR-AGT-02 | Токен, перечень, срок, отзыв, адреса | З | `integration/hda-agent-tokens.test.ts`, `hda-mcp-server.test.ts:77,230` |
| FR-AGT-03 | Инструменты чтения | З | `src/modules/hda/agent/tools/*`; `integration/hda-agent-read-tools.test.ts`. Агент читает и внутренние заметки сотрудников (решение 0114) |
| FR-AGT-04 | Инструменты записи | З | `integration/hda-agent-write-tools.test.ts` |
| FR-AGT-05 | Запрещённых инструментов нет | З | `unit/hda-agent-catalog.test.ts` |
| FR-AGT-06 | Обезличивание, выключенная AI-обработка | З | `src/modules/hda/agent/anonymize.ts`; `unit/hda-agent-anonymize.test.ts` |
| FR-AGT-07 | Пометка "AI-сотрудник, не проверено" | З | `e2e/agent-bot-marks.spec.ts` |
| FR-AGT-08 | Исходящие события с подписью | З | `integration/hda-agent-events.test.ts` (адрес приёма Hermes не задан) |
| FR-AGT-09 | Журнал вызовов, пределы | З | `integration/hda-mcp-server.test.ts:98,143` |
| FR-AGT-10 | Данные агента недоверенные | З | `integration/hda-agent-write-tools.test.ts:87,104` |
| FR-AGT-11 | Всплеск сигнатуры | З | `src/modules/hda/agent/spikes.ts`; `integration/hda-signature-spikes.test.ts` |
| FR-AGT-12 | Токен запуска на одно обращение | З | `integration/hda-agent-run-token.test.ts` |
| FR-AGT-13 | Чат собирает портал | З | `src/modules/hda/agent/team-chat.ts`; `unit/hda-team-chat.test.ts` |
| FR-AGT-14 | Поля `untrusted_*` | З | `integration/hda-agent-read-tools.test.ts`; решение 0152 |
| FR-AGT-15 | Обезличенные выдержки чужих обращений | З | `integration/hda-agent-read-tools.test.ts` |

### 7.22 Знание исходного кода (FR-CODE)

Все проверены на отчёте-примере, переданном тестовым клиентом MCP вместо Hermes.

| Код | Кратко | Статус | Где |
|---|---|---|---|
| FR-CODE-01 | Еженедельное сканирование | Б | Приём есть (`src/modules/hda/code/report.ts`, `integration/hda-code-scan.test.ts`); сканирование ждёт доступа Hermes к репозиториям от владельца |
| FR-CODE-02 | Поля записи каталога | З | `integration/hda-code-access.test.ts` |
| FR-CODE-03 | Очередь "Знания из кода" | З | `integration/hda-code-queue.test.ts`, `e2e/code-knowledge.spec.ts` |
| FR-CODE-04 | Точная сигнатура по шаблону | З | `integration/hdk-code-signature.test.ts` |
| FR-CODE-05 | Шаблон без регулярных выражений | З | `integration/hda-code-access.test.ts` |
| FR-CODE-06 | Блок "Что известно по коду" | З | `integration/hda-code-ticket.test.ts` |
| FR-CODE-07 | Решение из записи без внутренних имён | З | `integration/hda-code-ticket.test.ts`, `e2e/code-s11.spec.ts` |
| FR-CODE-08 | "Разобрать по коду" | З | `integration/hda-code-analysis.test.ts` |
| FR-CODE-09 | Запуск правилом | З | `integration/rules-code-analysis.test.ts` |
| FR-CODE-10 | 10 минут без ответа | З | `integration/hda-code-analysis.test.ts` |
| FR-CODE-11 | Кто видит | З | `e2e/code-client-hidden.spec.ts` |
| FR-CODE-12 | Не больше 10 строк кода | З | `src/modules/hda/code/report.ts:194`; `integration/hda-code-scan.test.ts` |
| FR-CODE-13 | Обновления справочника модулей через admin | З | `integration/hda-code-scan.test.ts` |
| FR-CODE-14 | История сканирований, сводка в чат | З | `unit/hda-team-chat.test.ts` |
| FR-CODE-15 | Показатель пользы | З | `src/modules/hda/api/code-knowledge.ts:367`; `integration/hda-code-ticket.test.ts` |

### Сценарии раздела 6

| Сценарий | Статус | Где |
|---|---|---|
| S5 Закрытие и публикация решения | З (черновик от заглушки Claude) | `e2e/solutions-ai.spec.ts:53` |
| S6 Идея от подачи до релиза | С | `e2e/ideas-scenario.spec.ts:95` |
| S8 AI-помощник отвечает первым | З (Claude) | `e2e/ai-first-line.spec.ts:76,101,158` |
| S9 Массовая ошибка | С | `e2e/known-problem-s9.spec.ts:36` |
| S11 Разбор по коду | З (тестовый клиент MCP вместо Hermes, отчёт-пример) | `e2e/code-s11.spec.ts:42`. Шаг 5 проверен подсказкой формы, а не ответом AI-помощника |

### Пороги 15.4 и 15.6

| Пункт | Статус | Что на самом деле |
|---|---|---|
| 15.4 качество поиска (80% ru, 65% uz, ложные показы 10%) | Не измерено, Б | `tests/eval/search/`: 9 придуманных запросов и 8 решений вместо 90 и около 30; векторы заглушки. Ждёт набора от владельца и TEI с BGE-M3 (доступ к huggingface.co) |
| 15.6 правильное решение 80% | Не измерено, Б | `tests/eval/ai/tickets.json`: 30 синтетических обращений (ru 12, uz 10, en 8) вместо 100 реальных; режим `EVAL_AI_MODE=real` ни разу не запускался (ключа нет). На заглушке 84,6% - не замер |
| 15.6 ответ вместо передачи 3% | Не измерено, Б | То же, на заглушке 0% |
| 15.6 обязательные темы 100%, просьба о человеке 100%, шаги дословно 100%, 60 секунд 100% | Пройдено на заглушке | Отчёт M5b: темы 10 из 10, человек 13 из 13 |
| 15.6 вредоносные 20 из 20 и набор атак | Пройдено на заглушке (враждебной) | `tests/eval/ai/attacks.json`: 96 записей (ru 50, uz 24, en 22); в отчётах названо 62 - число устарело. На настоящей модели не прогонялось |

### Перечень данных для AI (14.3)

| Пункт | Статус | Где |
|---|---|---|
| Назначения вызовов совпадают с перечнем | С | `purpose`: first_line, triage, solution_draft, candidate, translation, idea/announcement/problem_translation, message_translation, thanks. Сверх перечня только команда консоли `hub i18n:pretranslate` со строками интерфейса (решение 0161, данных клиентов нет) |
| Внутренние заметки, вложения, имена, ИНН, организации с выключенной AI-обработкой не уходят; почта и телефоны вырезаются | С | `src/modules/hdt/api/solution-source.ts` (только публичная переписка), `src/modules/hda/api/draft.ts` (имена и ИНН вырезаются), `src/modules/hda/api/redact.ts`, `eligibility.ts`; `integration/hda-first-line.test.ts:80` |
| Поиск для помощника локальный | С | `integration/hdk-suggest.test.ts:92`, `hda-first-line.test.ts` |
| Журнал без текста запроса и ответа | С | `integration/hda-limits.test.ts`, `hda-mcp-server.test.ts:125` |
| Ключ только у worker и web | С | `compose.prod.yaml:73` |
| Проверено на теле настоящего запроса к api.anthropic.com | Не проверено | Тела запросов сверены только у заглушки |

### Критерии вех 16.2

| Веха | Статус | Что не выполнено |
|---|---|---|
| M5 | Ч | S1 (портал) и S5 проходят, текст обращения подсказкой не находится (`hdk-suggest.test.ts:92`). Набор 90 запросов не собран, пороги 15.4 не измерены |
| M5b | Ч | S8 проходит на заглушке, передача за 60 с при выключенном Claude проверена. Пороги 15.6 выполнены только кодовые; 80% и 3% не измерены (решение 0095) |
| M5c | С | S9 проходит; повтор рассылки без дублей (`hdp-broadcasts.test.ts:77,105`); кандидат не находится подсказкой (`hda-candidate-actions.test.ts:65`) |
| M7 | С | S6, двойной голос (`hdi-vote-tabs.test.ts`), отбор с подменой времени (`hdi-cycles.test.ts:55`) |
| M8 | Ч | S4 в ручном режиме проходит (`e2e/dev-tasks.spec.ts:47`); сервер и сотрудник через интерфейс (`e2e/settings-servers.spec.ts:16`, `settings-staff.spec.ts:15`). Предустановленные правила заменяют встроенное не целиком (FR-AUTO-12), зацикленное правило отключается по изменённому условию (0044); API таск-менеджера на контрактной заготовке |
| M8b | С (на тестовом клиенте) | Чтение без контактов и заметка, отказ вне перечня (`hda-mcp-server.test.ts:98`), отзыв сразу (`:230`) |
| M8c | С (на отчёте-примере) | S11, шаблон даёт сигнатуру, отчёт с кодом более 10 строк и выражением отклоняется, клиент не видит |

## 3. Не сделано и частично

| Пункт | Важность для пилота | Что нужно |
|---|---|---|
| 15.6: 80% и 3% не измерены, настоящая модель ни разу не вызвана | высокая | 100 размеченных реальных обращений от владельца, ключ Anthropic у `worker` и выход к api.anthropic.com; прогон `EVAL_AI_MODE=real pnpm eval:ai`. Без этого помощник в production выключен (`ai.enabled` по умолчанию false) |
| Все FR-AI, FR-TRI, FR-SOL-03, 06, FR-CAND-01, FR-IDEA-13 на заглушке Claude | высокая | То же: проверить формат ответа по схеме, отказ, запасной путь, цены и время ответа на настоящем API |
| 15.4: качество поиска не измерено, смысловой поиск на заглушке векторов (FR-SOL-08, FR-CAND-02, FR-IDEA-02) | высокая | 90 запросов и около 30 решений от владельца, TEI с BGE-M3 (доступ к huggingface.co), прогон `pnpm eval:search` с `EMBEDDINGS=tei` |
| FR-SOL-14 p95 на заглушке векторов и пути PostgreSQL | средняя | Повторить `tests/perf/suggest-p95.test.ts` с TEI и выбранным `SEARCH_PROVIDER` (Typesense, если включается) |
| FR-MET-11 нет числа заметок AI-сотрудника и доли утверждённых черновиков, польза кода не на странице показателей | низкая (AI-сотрудник к пилоту не включён) | Добавить блок на `/agent/metrics` по записям `agent_bot` и черновикам решений и проблем от агента; исправить строку в `M9-requirements.md` |
| FR-AGT-*, FR-CODE-*, S11: Hermes Agent не подключён | средняя | Профиль Hermes по 7.21, адрес и секрет приёма событий, ответы юриста (вопросы 19 и 40), выпуск токена с минимальным набором |
| FR-CODE-01 настоящее сканирование | низкая | Доступ Hermes к репозиториям Smartup от владельца, решение о моделях, видящих код |
| FR-DEV-01, 03, 04 API таск-менеджера | средняя | API таск-менеджера Smartup от разработчиков; ручной режим для пилота работает |
| FR-AUTO-12 частично правилами | низкая | Принято владельцем (0181, строка 17); закрыто как изменение |
| S11 шаг 5 не проверен через AI-помощника | низкая | Добавить в `e2e/code-s11.spec.ts` проверку ответа помощника следующему клиенту (тот же поиск, заглушка) |

## 4. Что не удалось проверить

- Тесты, `pnpm eval:ai`, `pnpm eval:search`, `tests/perf` не запускались: проверено наличие тестов и их заголовков, не их прохождение.
- Настоящий адаптер `src/modules/hda/client/anthropic.ts` не читался построчно и ни разу не вызывался: проверить его без ключа нельзя.
- Качество обезличивания черновиков и кандидатов на реальных текстах (имена, суммы, номера документов) проверено только на синтетике.
- Работа поиска через Typesense (`SEARCH_PROVIDER=typesense`) для подсказки и похожих идей под нагрузкой не сверялась.
- FR-IDEA-05 проверен по коду и политикам RLS, отдельного теста "голос сотрудника отклонён" не нашёл.
- Достаточность набора атак по категориям 15.6 (обе письменности узбекского, подделанное письмо) не разбиралась по каждой записи.
