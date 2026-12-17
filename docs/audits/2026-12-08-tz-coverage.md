# Сверка ТЗ с реализацией, 08.12.2026

Основание: просьба владельца 08.12.2026 "проверить ТЗ и что реализовано", дополнена разделами безопасности и экранов. Сверка по коду и тестам коммита `93f7081e`, не по отчётам вех. Пять независимых проверок только чтением: тесты при сверке не запускались, "сделано" значит "реализация и тест, проверяющий суть, найдены в коде". Зелёность тестов подтверждена отдельно полным прогоном 08.12.2026 на том же коммите.

## Итог

| Область | Всего | Сделано | На заглушке | Частично | Иначе, чем в ТЗ | Нет теста | Перенесено | В работе (C7) | Нет |
|---|---|---|---|---|---|---|---|---|---|
| Этап 1, FR (раздел 7) | 291 | 190 | 99 | - | - | - | 2 | - | 0 |
| Этап 2, KB | 66 | 52 | 11 | 2 | - | 0 | 1 | - | 0 |
| Этап 3, CH | 55 | 18 | 26 | 4 | - | 0 | 1 | 6 | 0 |
| Безопасность | 219 | 191 | 7 | 9 | - | 3 | 2 | - | 0 |
| Экраны | 153 | 119 | - | 20 | 5 | 6 | 0 | 3 | 0 |

Пропущенных требований (состояние "нет") нет ни в одной области. "На заглушке": код и тест есть, настоящий внешний сервис (вход Smartup, модель Anthropic, Telegram боевой, Meta, OnlinePBX, Turnstile, Cloudflare) не подключён. Безопасность: из 191 "сделано" 78 проверены чтением кода меры и теста, 113 по найденному тесту с прямым названием. Этап 1 сверяется автоматически (`docs/plans/M9-requirements.md`, проверка `fr-coverage` в `pnpm check`), здесь не повторялся. Строки изоляции C-I1...C-I10 и сценарии SC1-SC7 в разделе этапа 3.

Решения владельца по найденным расхождениям: решение 0296.

## Этап 2: база знаний (KB, раздел 18)

Дата: 08.12.2026. Проверено по рабочей копии ветки main (с незакоммиченными правками). Только чтение кода и тестов: тесты, сборка и браузер не запускались. Вывод "сделано" означает: реализация найдена, тест с проверкой сути требования найден и прочитан по названиям и ключевым утверждениям; прохождение тестов не перепроверялось.

### 1. Таблица

| Код | Суть (коротко) | Состояние | Где в коде | Тест | Замечание |
|---|---|---|---|---|---|
| KB-01 | Три уровня доступа: публичная, клиентская, внутренняя | сделано | `src/modules/hdk/pref.ts`, `src/modules/hdk/core/reader.ts` | `tests/integration/kb-public-actor.test.ts`, `tests/integration/kb-reader-matrix.test.ts` | RLS по копии `hdk_published`, отдельный актор public |
| KB-02 | Версии, сравнение, откат, "актуально для версии Smartup" | сделано | `src/modules/hdk/core/versions.ts`, `src/modules/hdk/core/rollback.ts` | `tests/integration/kb-versions.test.ts`, `tests/e2e/kb-sk2.spec.ts` | |
| KB-03 | Оценка "полезно / не полезно" с причиной | сделано | `src/modules/hdk/core/feedback.ts`, `src/ui/reader/FeedbackForm.tsx` | `tests/integration/kb-feedback.test.ts` | Один голос на версию |
| KB-04 | Комментарии клиентов с модерацией и внутренние для авторов и рецензентов | сделано | `src/modules/hdk/core/comments.ts`, `drizzle/0161_hdk_reviews.sql` | `tests/integration/kb-comments.test.ts`, `tests/integration/kb-reviews.test.ts` | Внутренние комментарии это замечания рецензента к блокам (`hdk_review_comments`) |
| KB-05 | Перевод, статус, запасной язык с пометкой, машинный перевод с вычиткой | сделано на заглушке | `src/modules/hdk/api/translations.ts`, `src/modules/hdk/translation-view.ts` | `tests/integration/kb-translate-confirm.test.ts`, `tests/e2e/kb-sk3.spec.ts` | Модель перевода только `AI_STUB=1` |
| KB-06 | Экспорт статьи и раздела в PDF, DOCX, Markdown; печать с оглавлением и колонтитулами | сделано | `src/modules/hdk/api/exports.ts`, `src/modules/hdk/api/export-print-view.tsx` | `tests/integration/kb-export-processing.test.ts`, `tests/unit/kb-export-pdf.test.ts` | Колонтитул только нижний: номер страницы. Верхнего нет |
| KB-07 | Гибридный поиск и ответ с источниками, иначе предложение создать обращение | сделано на заглушке | `src/modules/hdk/core/search.ts`, `src/modules/hdk/api/kb-search.ts` | `tests/integration/kb-search-isolation.test.ts`, `tests/e2e/kb-sk4.spec.ts` | Модель ответа и векторы (TEI) по умолчанию на заглушке |
| KB-08 | Виджет базы знаний для сайта: поиск и ответ | сделано на заглушке | `src/app/[locale]/(public)/embed/site-search/page.tsx`, `public/widget/v1/hub-widget.js` | `tests/e2e/widget-site-search.spec.ts` | На настоящем сайте smartup24.com не проверялось |
| KB-09 | Этапы согласования, отложенная публикация, роли, напоминание о пересмотре | сделано | `src/modules/hdk/core/approval.ts`, `src/modules/hdk/core/freshness.ts` | `tests/integration/kb-publish-flow.test.ts`, `tests/integration/kb-freshness.test.ts` | |
| KB-10 | Проверка качества с Claude, отчёт рядом с редактором | сделано на заглушке | `src/modules/hdk/api/quality.ts`, `src/modules/hdk/quality-plan.ts` | `tests/integration/kb-quality.test.ts`, `tests/e2e/kb-quality.spec.ts` | Модель только заглушка |
| KB-11 | Создание статьи с Claude из решения, обращений, заметок релиза; всегда черновик | сделано на заглушке | `src/modules/hdk/api/ai-draft.ts`, `src/modules/hda/assemble-kb-draft.ts` | `tests/integration/kb-ai-draft.test.ts`, `tests/unit/hdk-ai-draft.test.ts` | Модель только заглушка |
| KB-12 | Чтение на телефоне, планшете, большом экране | сделано | `src/app/[locale]/(public)/kb/a/[ref]/page.tsx`, `src/ui/doc/DocView.tsx` | `tests/e2e/kb-reading.spec.ts` | |
| KB-13 | SEO, AEO, GEO публичных страниц (18.3) | сделано на заглушке | `src/ui/reader/StructuredData.tsx`, `src/app/(public)/robots.txt/route.ts` | `tests/e2e/kb-discovery.spec.ts`, `tests/unit/kb-schema-rules.test.tsx` | Cloudflare, валидатор Google и полевые Core Web Vitals ждут домена |
| KB-14 | Виджет "ответ на вопрос": короткий ответ со ссылками | сделано на заглушке | `src/modules/hdk/api/answer.ts`, `src/ui/kb/AnswerCard.tsx` | `tests/integration/kb-answer-route.test.ts`, `tests/e2e/kb-sk4.spec.ts` | Набор из 150 вопросов на настоящей модели не пройден |
| KB-15 | Раздел "Релизы", связь с идеями, уведомление проголосовавших, подписка | сделано | `src/modules/hdk/api/release-publication.ts`, `src/modules/hdk/api/release-reader.ts` | `tests/integration/kb-release-publication.test.ts`, `tests/integration/kb-release-reader.test.ts` | |
| KB-16 | Категории по модулям и теги | сделано | `src/modules/hdk/core/tags.ts`, `drizzle/0146_hdk_tags.sql` | `tests/integration/kb-tags.test.ts` | |
| KB-17 | Контекстная справка в виджете: сначала модуль и экран | сделано | `src/modules/hdk/api/context-help.ts`, `src/modules/hdk/api/widget-help.ts` | `tests/integration/kb-context-help.test.ts`, `tests/e2e/widget-kb-help.spec.ts` | |
| KB-18 | Перенос материалов и перенаправления со старых адресов | перенесено | `src/modules/hdk/core/redirects.ts`, `src/modules/hdk/api/imports.ts` | `tests/integration/kb-addresses.test.ts`, `tests/e2e/kb-sk8.spec.ts` | Механика есть; сам перенос и список адресов ждут описи: `docs/decisions/0256-k8-public-discovery.md`, `docs/archive/plans/KA-report.md` |
| KB-19 | Правка опубликованной статьи в отдельном черновике | сделано | `src/modules/hdk/core/versions.ts`, `src/modules/hdk/core/editor.ts` | `tests/integration/kb-versions.test.ts` | |
| KB-20 | Состояния согласования, конкретный рецензент, список "ждут моей проверки" | сделано | `src/modules/hdk/core/approval.ts`, `src/modules/hdk/core/tasks.ts` | `tests/integration/kb-version-states.test.ts`, `tests/integration/kb-tasks.test.ts` | |
| KB-21 | Владелец и срок актуальности, пометка "требует проверки" по сроку и релизу | сделано | `src/modules/hdk/core/freshness.ts` | `tests/integration/kb-freshness.test.ts`, `tests/integration/kb-release-publication.test.ts` | |
| KB-22 | Переводы устаревают при изменении оригинала; списки устаревших и непереведённых | сделано | `src/modules/hdk/core/publish.ts`, `src/modules/hdk/api/translation-lists.ts` | `tests/integration/kb-translation-lists.test.ts`, `tests/integration/kb-translate-side.test.ts` | |
| KB-23 | В обращении: рекомендованные статьи, вставка ссылки, пометка "нужно исправить", статья из обращения | сделано | `src/modules/hdk/api/article-flags.ts`, `src/modules/hdk/api/from-ticket.ts` | `tests/integration/kb-article-flag.test.ts`, `tests/e2e/kb-ticket-articles.spec.ts` | |
| KB-24 | Три даты видимости | сделано | `src/modules/hdk/core/publish-modes.ts`, `drizzle/0164_hdk_public_and_moves.sql` | `tests/integration/kb-publish-flow.test.ts` | Задаются две даты; "видна сотрудникам с" это момент утверждения (план K2, решение 12) |
| KB-25 | Права на пространство по шести уровням | сделано | `src/modules/hdk/core/spaces.ts`, `drizzle/0144_hdk_spaces.sql` | `tests/integration/kb-spaces.test.ts`, `tests/integration/isolation/staff-roles.test.ts` | |
| KB-26 | Пробелы в знаниях из трёх источников, сортировка по частоте | сделано | `src/modules/hdk/api/gaps.ts`, `drizzle/0206_hdk_gaps.sql` | `tests/integration/kb-gaps.test.ts`, `tests/e2e/kb-gaps.spec.ts` | |
| KB-27 | Повторно используемые блоки | сделано | `src/modules/hdk/core/reusable.ts` | `tests/integration/kb-reusable.test.ts`, `tests/e2e/kb-reusable.spec.ts` | |
| KB-28 | Фрагменты только для AI и сотрудников | сделано | `src/modules/hdk/api/suggest.ts`, `src/modules/hdk/api/assistant.ts` | `tests/integration/kb-ai-fragment.test.ts` | |
| KB-29 | Импорт из Notion, Markdown, DOCX со структурой и изображениями | сделано | `src/modules/hdk/api/imports.ts`, `src/modules/hdk/transfer/input-docx.ts` | `tests/integration/kb-imports.test.ts`, `tests/unit/hdk-transfer-formats.test.ts` | В браузере проверен только Markdown |
| KB-30 | RSS базы знаний и релизов | сделано | `src/modules/hdk/core/feed.ts`, `src/app/[locale]/(public)/releases/feed.xml/route.ts` | `tests/integration/kb-feed.test.ts`, `tests/unit/kb-feed.test.ts` | |
| KB-31 | Шаблоны статей четырёх видов | сделано | `src/modules/hdk/core/templates.ts`, `src/modules/hdk/template.ts` | `tests/integration/kb-templates.test.ts` | |
| KB-32 | Первая линия AI использует статьи, только утверждённый текст | сделано на заглушке | `src/modules/hdk/api/assistant.ts`, `src/modules/hda/first-line/run.ts` | `tests/integration/hda-first-line-articles.test.ts` | Модель только заглушка |
| KB-33 | Пространство, раздел до трёх уровней, статья; три пространства; ручной порядок | частично | `src/modules/hdk/core/spaces.ts`, `src/modules/hdk/core/reader.ts` | `tests/integration/kb-spaces.test.ts`, `tests/e2e/kb-spaces.spec.ts` | Ручного порядка статей нет, статьи идут по заголовку (`docs/decisions/0229-owner-answers-2026-12-01-k3-k4.md`) |
| KB-34 | Шесть видов статей, вид задаёт шаблон и обязательные поля | сделано | `src/modules/hdk/template.ts`, `drizzle/0145_hdk_article_spaces.sql` | `tests/integration/kb-types.test.ts` | |
| KB-35 | Решения этапа 1 распределены по пространствам без смены идентификаторов | сделано | `src/modules/hdk/core/spaces.ts`, `drizzle/0145_hdk_article_spaces.sql` | `tests/integration/kb-distribution.test.ts` | |
| KB-36 | Структурированный документ, закрытый список блоков, без HTML | сделано | `src/modules/hdk/doc-schema.ts`, `src/ui/doc/DocView.tsx` | `tests/integration/kb-doc-blocks.test.ts`, `tests/unit/hdk-doc-schema.test.ts` | |
| KB-37 | Набор блоков | сделано | `src/modules/hdk/doc-schema.ts`, `src/modules/hdk/doc-rules.ts` | `tests/e2e/kb-editor-blocks.spec.ts`, `tests/unit/doc-view.test.tsx` | |
| KB-38 | Заметка для сотрудников отдельно от текста, клиенту не отдаётся базой | сделано | `src/modules/hdk/core/staff-notes.ts`, `drizzle/0153_hdk_staff_notes.sql` | `tests/integration/kb-staff-notes.test.ts` | |
| KB-39 | Привязка к модулям и экранам; порядок: экран, модуль, популярные | сделано | `src/modules/hdk/api/context-help.ts`, `drizzle/0242_hdk_context_links.sql` | `tests/integration/kb-context-help.test.ts`, `tests/e2e/kb-context-bindings.spec.ts` | |
| KB-40 | Глоссарий на трёх языках; проверка качества, перевод, подсветка | сделано | `src/modules/hdk/core/glossary.ts`, `src/modules/hdk/glossary-match.ts` | `tests/integration/kb-glossary.test.ts`, `tests/integration/kb-translate-glossary.test.ts` | |
| KB-41 | Медиатека: хранение один раз, описание на каждом языке, версия Smartup | сделано | `src/modules/hdk/core/media.ts`, `drizzle/0150_hdk_media.sql` | `tests/integration/kb-media.test.ts`, `tests/e2e/kb-media.spec.ts` | |
| KB-42 | Постоянный адрес с номером, перенаправление со старого | сделано | `src/modules/hdk/core/redirects.ts`, `drizzle/0182_hdk_redirects.sql` | `tests/integration/kb-addresses.test.ts`, `tests/e2e/kb-public.spec.ts` | |
| KB-43 | Правило согласования на пространство; публичное утверждает Customer Care | сделано | `src/modules/hdk/policy.ts`, `src/modules/hdk/core/approval.ts` | `tests/integration/kb-space-policy.test.ts`, `tests/integration/kb-reviews.test.ts` | |
| KB-44 | Срочная правка с последующей проверкой вторым сотрудником | сделано | `src/modules/hdk/core/publish-modes.ts` | `tests/integration/kb-publish-flow.test.ts` | |
| KB-45 | Один автор на язык, второй видит и просит передать | сделано | `src/modules/hdk/core/locks.ts` | `tests/integration/kb-draft-locks.test.ts`, `tests/e2e/kb-draft-locks.spec.ts` | |
| KB-46 | Ответ AI только из блоков опубликованных статей, текст из базы | сделано на заглушке | `src/modules/hdk/answer-plan.ts`, `src/modules/hdk/api/answer.ts` | `tests/integration/kb-answer.test.ts`, `tests/unit/kb-answer-plan.test.ts` | Модель только заглушка |
| KB-47 | Нет уверенных блоков: AI молчит, статьи и кнопка обращения | сделано на заглушке | `src/modules/hdk/api/answer.ts`, `src/modules/hdk/answer-plan.ts` | `tests/integration/kb-answer.test.ts`, `tests/e2e/kb-sk4.spec.ts` | |
| KB-48 | Посетитель: только публичные, Turnstile, предел частоты, 100 долларов в месяц | сделано на заглушке | `src/modules/hdk/api/answer-http.ts`, `src/modules/hda/api/budget.ts` | `tests/integration/kb-answer-public.test.ts` | Turnstile и модель на заглушках |
| KB-49 | Журнал поиска без имени, с очисткой персональных данных | сделано | `src/modules/hdk/api/search-log.ts`, `drizzle/0205_hdk_search_log.sql` | `tests/integration/kb-search-log.test.ts`, `tests/integration/kb-answer-rating-route.test.ts` | |
| KB-50 | Релиз: версия, дата, модули, пункты трёх видов со ссылками | сделано | `drizzle/0243_hdk_releases.sql`, `src/modules/hdk/api/release-publication.ts` | `tests/integration/kb-release-editor.test.ts`, `tests/e2e/kb-release-publication.spec.ts` | |
| KB-51 | "Что нового": метка о непрочитанном, модули пользователя первыми | частично | `src/modules/hdk/api/widget-releases.ts`, `src/modules/hdk/api/release-reader.ts` | `tests/integration/kb-release-reader.test.ts`, `tests/e2e/widget-whats-new.spec.ts` | Значка в мобильном приложении нет (`docs/decisions/0250-k6-context-help.md`, `docs/decisions/0254-k6-review-fixes.md`) |
| KB-52 | При публикации релиза: идеи, проблемы, пометка статей, письмо подписчикам | сделано | `src/modules/hdk/api/release-publication.ts`, `src/app/[locale]/(agent)/agent/releases/ReleasePublication.tsx` | `tests/integration/kb-release-publication.test.ts` | Предложение закрыть известные проблемы (`problemsToReview`) тестом не покрыто |
| KB-53 | Показатели статьи и список "требуют внимания" | сделано | `src/modules/hdk/api/article-metrics.ts`, `src/modules/hdk/api/attention.ts` | `tests/integration/kb-article-metrics.test.ts`, `tests/integration/kb-attention.test.ts` | Браузерного теста страницы нет |
| KB-54 | Регламенты как внутренние статьи, перенос памяток, показ в обращении | сделано | `src/modules/hdk/api/regulations.ts` | `tests/integration/kb-regulations.test.ts` | |
| KB-55 | Массовые действия | сделано | `src/modules/hdk/core/bulk.ts`, `src/app/[locale]/(agent)/agent/kb/_flow/BulkBar.tsx` | `tests/integration/kb-bulk.test.ts`, `tests/e2e/kb-bulk.spec.ts` | "Выгрузить раздел" не в панели массовых действий, а в выгрузке раздела |
| KB-56 | Инструменты MCP: поиск, чтение, черновик, пробелы; без публикации | сделано | `src/modules/hda/agent/tools/drafts.ts`, `src/modules/hda/agent/tools/solutions.ts` | `tests/integration/hda-agent-kb-tools.test.ts`, `tests/integration/hda-agent-kb-spaces.test.ts` | Поиск и чтение через `search_solutions` и `get_solution` |
| KB-57 | Отчёт об импорте; импортированное в черновики | сделано | `src/modules/hdk/transfer/import-document.ts`, `drizzle/0240_hdk_imports.sql` | `tests/integration/kb-imports.test.ts`, `tests/e2e/kb-sk8.spec.ts` | |
| KB-58 | PDF: название, версия, дата, язык, QR; права запросившего | сделано | `src/modules/hdk/api/export-print-view.tsx`, `src/modules/hdk/api/export-access.ts` | `tests/unit/kb-export-pdf.test.ts`, `tests/integration/kb-export-processing.test.ts` | |
| KB-59 | Пределы: 200 КБ, 60 изображений, 5 МБ | сделано | `src/modules/hdk/doc-rules.ts`, `src/modules/hdk/api/media.ts` | `tests/unit/hdk-doc-schema.test.ts`, `tests/integration/kb-media.test.ts` | |
| KB-60 | Комментарии только вошедшим клиентам, в кабинете, с модерацией, без организации | сделано | `src/modules/hdk/core/comments.ts`, `src/app/[locale]/(portal)/help/_reader/ArticleComments.tsx` | `tests/integration/kb-comments.test.ts`, `tests/e2e/kb-comments.spec.ts` | |
| KB-61 | Поле "коротко", утверждает человек, показ в четырёх местах | сделано | `src/modules/hdk/summary.ts`, `src/ui/reader/ArticleHeader.tsx` | `tests/integration/kb-versions.test.ts`, `tests/unit/hdk-summary.test.ts` | Показа "коротко" в карточке ответа AI не нашёл |
| KB-62 | Причина плохой оценки, задача владельцу, три плохие за 30 дней | сделано | `src/modules/hdk/core/feedback.ts` | `tests/integration/kb-feedback.test.ts`, `tests/unit/kb-reader-forms.test.tsx` | |
| KB-63 | Машинный перевод публикует сотрудник; пометка; без индексации до подтверждения | сделано | `src/modules/hdk/api/translations.ts`, `src/modules/hdk/core/reader.ts` | `tests/integration/kb-translate-confirm.test.ts`, `tests/e2e/kb-public.spec.ts` | |
| KB-64 | Запасной язык с пометкой, canonical на оригинал, вне карты сайта | сделано | `src/modules/hdk/core/reader.ts`, `src/ui/reader/ArticleHeader.tsx` | `tests/integration/kb-reader-matrix.test.ts`, `tests/e2e/kb-public.spec.ts` | |
| KB-65 | Подсказки только из заголовков доступных статей | сделано | `src/modules/hdk/api/kb-search.ts`, `src/ui/kb/SearchBox.tsx` | `tests/integration/kb-search-isolation.test.ts`, `tests/e2e/kb-search-box.spec.ts` | |
| KB-66 | Блок со своими версиями, публикация по правилу самого открытого пространства | сделано | `src/modules/hdk/core/reusable-reviews.ts`, `src/modules/hdk/core/reusable.ts` | `tests/integration/kb-reusable-reviews.test.ts`, `tests/integration/kb-cdn-purge.test.ts` | Сброс кеша Cloudflare проверен только на заглушке |

### 2. Расхождения

Состояний "нет" и "нет теста" не найдено. Ниже частичные требования и места, где код делает не совсем то, что написано в ТЗ.

1. **KB-18, перенесено.** ТЗ: "Перенос существующих материалов из текущих источников и перенаправления со старых адресов". В коде есть только механика: импорт (`src/modules/hdk/api/imports.ts`) и таблица перенаправлений (`drizzle/0182_hdk_redirects.sql`). Описи материалов, самих перенесённых статей и списка старых адресов Tilda в репозитории нет. Важность для запуска: высокая. Условия приёмки 18.15 "80% материалов описи перенесено" и "перенаправления по списку" не выполнены (`docs/archive/plans/KA-report.md`).

2. **KB-07, KB-08, KB-14, KB-46, KB-47, KB-48, KB-32, KB-10, KB-11, KB-05: только на заглушке модели.** Проверочный набор из 150 вопросов (`tests/eval/kb-answers.test.ts`) на настоящей модели не пройден: нет ключа и вопросов из пилота. Векторы поиска по умолчанию тоже заглушка (`src/modules/hdk/embeddings/index.ts`), Turnstile на заглушке. Важность: высокая для включения ответа AI; обычный поиск и чтение от этого не зависят.

3. **KB-13, на заглушке.** ТЗ 18.3 требует разметку schema.org и зелёные Core Web Vitals. Разметка проверена локально по своим правилам (`tests/unit/kb-schema-rules.test.tsx`), валидатор Google, полевые показатели и кеш Cloudflare ждут домена. Важность: средняя, проверяется только после выхода на домен.

4. **KB-33, частично.** ТЗ: "Порядок разделов и статей задаётся вручную". Ручной порядок есть у разделов, статьи в разделе идут по заголовку (`src/modules/hdk/core/reader.ts`, сортировка по `title`). Отложено решением 0229, записано в уточнениях ТЗ. Важность: низкая.

5. **KB-51, частично.** ТЗ: "виджет показывает метку о непрочитанном релизе". В Smartup Web метка есть, значок в мобильном приложении отложен (решения 0250, 0254). Важность: низкая или средняя, зависит от доли мобильных пользователей.

6. **KB-24, отличие от текста ТЗ.** ТЗ: "Три даты видимости статьи: видна сотрудникам с, опубликована для клиентов с, в архив с". Задаются две даты (`scheduled_at`, `archive_at`); "видна сотрудникам с" не задаётся, это момент утверждения версии (план K2, решение 12). Важность: низкая, отдельной записи в docs/decisions об этом не нашёл.

7. **KB-06, отличие от текста ТЗ.** ТЗ: "версия для печати с оглавлением и колонтитулами". Оглавление есть для раздела, колонтитул только нижний с номером страницы (`src/modules/hdk/api/export-print-view.tsx`, `@bottom-center`); название и дата стоят в тексте, а не в колонтитуле. Важность: низкая.

8. **KB-61, не подтверждено в одном из четырёх мест.** ТЗ: "показывается в начале статьи, в результатах поиска, в ответе AI и в разметке". В начале статьи, в выдаче и в schema.org есть. В карточке ответа AI (`src/ui/kb/AnswerCard.tsx`) поле не выводится: ответ собирается из блоков, а "коротко" блоком не является. Важность: низкая.

9. **KB-52, часть без теста.** ТЗ: "известные проблемы предлагается закрыть". Реализация есть (`problemsToReview` в `src/modules/hdk/api/release-publication.ts`, экран `ReleasePublication.tsx`), теста на неё не нашёл. Остальные три действия покрыты. Важность: низкая.

10. **KB-55, отличие по месту.** ТЗ перечисляет "выгрузить раздел" среди массовых действий. В панели массовых действий его нет, выгрузка раздела сделана отдельной кнопкой раздела (K7). Важность: низкая.

11. **KB-53, нет браузерного теста.** Показатели и список "требуют внимания" покрыты интеграционными тестами, страница `/agent/kb/attention` в браузере не проверялась (`docs/archive/plans/K8-2-report.md`). Скорость на объёме рабочей базы не замерена. Важность: низкая.

12. **KB-29, проверка в браузере неполная.** Notion и DOCX покрыты модульными и интеграционными тестами, в браузере пройден только импорт Markdown. Важность: средняя перед переносом материалов (KB-18).

### 3. Итог по состояниям

| Состояние | Число | Коды |
|---|---|---|
| сделано | 52 | остальные |
| сделано на заглушке | 11 | KB-05, KB-07, KB-08, KB-10, KB-11, KB-13, KB-14, KB-32, KB-46, KB-47, KB-48 |
| частично | 2 | KB-33, KB-51 |
| перенесено | 1 | KB-18 |
| нет | 0 | |
| нет теста | 0 | (у KB-52 без теста одна из четырёх частей) |

### Чего не проверял

- Тесты не запускались: зелёный статус взят не из прогона, а из наличия и содержания тестов.
- Тела браузерных тестов читались выборочно, в основном по названиям сценариев.
- Работа на настоящих сервисах: модель Anthropic, TEI, Turnstile, Cloudflare, почта.
- В рабочей копии есть незакоммиченные правки модуля hdk (`checks.ts`, `glossary-match.ts`, `gap-topic.ts`, `embeddings/stub.ts`, `api/glossary-rules.ts`); аудит шёл по рабочей копии, эти правки отдельно не разбирались.

## Этап 3: каналы связи (CH, C-I, SC, раздел 19)

Коммит: HEAD 93f7081e (main). Источник требований: docs/TZ.md, разделы 19.1, 19.12, 19.19, 19.20.
Метод: чтение кода и тестов в HEAD. Тесты, docker и pnpm не запускались, поэтому "тест есть" значит "тест написан и проверяет суть", а не "тест зелёный". Отчёты вех и решения 0261-0271, 0294 использованы только как указатель и как источник принятых отступлений.

Обозначения "на заглушке":
- Telegram: в тестах ложный Bot API. По решениям 0264-0267 и записи в ТЗ 19.19 сценарии SC1 и SC2 пройдены 06.12.2026 на настоящем тестовом боте и группе (сам прогон я не видел, это запись в решениях).
- WhatsApp: только заглушка Cloud API, тестовый номер Meta ждёт доступа (решение 0270).
- Телефония: только заглушка OnlinePBX, настоящий клиент АТС отвечает "проверки нет" и "не поддерживается" (решение 0271).
- Чат-бот: модель AI и Turnstile в тестах подменены.

### 1. Требования CH-01 ... CH-55

| Код | Суть (коротко) | Веха | Состояние | Где в коде (1-2 пути) | Тест (1-2 пути) | Замечание |
|---|---|---|---|---|---|---|
| CH-01 | Бот Telegram: создать, статус, уведомление, ответ | C1 | сделано на заглушке | src/modules/hdh/core/inbound.ts; src/modules/hdh/adapters/telegram.ts | tests/e2e/channels-c1.spec.ts; tests/integration/telegram-dialog.test.ts | SC1 пройден на тестовом боте по решениям 0264-0266 |
| CH-02 | Группы проектов: сообщение становится обращением или ответом | C2 | сделано на заглушке | src/modules/hdh/core/inbound.ts; src/modules/hdh/core/groups.ts | tests/integration/telegram-groups.test.ts; tests/e2e/channels-c2.spec.ts | SC2 пройден на тестовой группе (0263, 0267) |
| CH-03 | WhatsApp Business как канал | C5 | сделано на заглушке | src/modules/hdh/adapters/whatsapp.ts; src/modules/hdh/whatsapp.ts | tests/integration/whatsapp-channel.test.ts; tests/unit/hdh-whatsapp-adapter.test.ts | На настоящем номере Meta не проверялось |
| CH-04 | Онлайн-чат в виджете с живым агентом | C3 | сделано | src/ui/widget/ChatTab.tsx; src/modules/hdt/api/chat.ts | tests/e2e/chat-c3.spec.ts; tests/integration/live-chat.test.ts | |
| CH-05 | Чат-бот по базе знаний, передача человеку с историей | C4 | сделано на заглушке | src/modules/hdh/api/visitor.ts; src/app/api/chat/visitor-handoff/route.ts | tests/integration/site-chat.test.ts; tests/e2e/chat-c4.spec.ts | Модель AI и Turnstile подменены |
| CH-06 | Телефония: звонок привязан к клиенту и обращению, запись и расшифровка | C6 | частично | src/modules/hdh/core/calls.ts; src/modules/hdt/core/calls.ts | tests/integration/telephony.test.ts; tests/e2e/calls-c6.spec.ts | Привязка звонка есть (на заглушке АТС). Записи и расшифровки нет: вынесено в C7 (CH-45, CH-49, CH-50; решение 0271) |
| CH-07 | Единая история по каналам в обращении и карточке организации | C7 | в работе (C7) | src/app/[locale]/(agent)/agent/tickets/[number]/Timeline.tsx; src/app/[locale]/(agent)/agent/organizations/[orgId]/page.tsx | tests/e2e/channels-c0.spec.ts | В HEAD: история обращения едина (сообщения каналов и события звонков). В карточке организации только номера телефонов участников, каналов и звонков нет |
| CH-08 | Привязка Telegram и номера телефона к пользователю | C1 | сделано на заглушке | src/modules/hdu/core/telegram.ts; src/modules/hdu/core/phones.ts | tests/integration/telegram-link.test.ts; tests/integration/telegram-forward.test.ts | |
| CH-09 | Приём обращений по почте (перенесено в этап 1) | M4 | сделано | src/modules/hdn/core/inbound.ts | tests/integration/email-new-ticket.test.ts; tests/integration/email-reply.test.ts | Вне этапа 3, подробно не проверял |
| CH-10 | Канал это доставка: номер, SLA, линии, AI, история общие | C0 | сделано | src/modules/hdt/core/channel-intake.ts; src/modules/hdh/adapter.ts | tests/integration/channels-intake.test.ts | |
| CH-11 | Ответ в канал последнего сообщения, при недоступности другой канал | C0 | сделано | src/modules/hdh/api/replies.ts; src/app/[locale]/(agent)/agent/tickets/[number]/Composer.tsx | tests/integration/channels-replies.test.ts; tests/e2e/channels-c0.spec.ts | Недоступный диалог показан с причиной, по умолчанию портал |
| CH-12 | Правила выбора обращения для входящего | C0 | сделано | src/modules/hdh/core/inbound.ts | tests/integration/channels-intake.test.ts | |
| CH-13 | Каждое событие ровно один раз | C0 | сделано | src/modules/hdh/core/receive.ts; src/modules/hdh/core/webhook.ts | tests/integration/channels-intake.test.ts; tests/integration/telegram-channel.test.ts | Проверено для заглушки, Telegram, WhatsApp (сообщения и состояния), АТС |
| CH-14 | Неопознанный отправитель: "Неопознанные", только номер, AI молчит | C0 | сделано | src/modules/hdh/core/inbound.ts; src/modules/hdu/core/channel-senders.ts | tests/integration/channels-intake.test.ts; tests/integration/telegram-dialog.test.ts | |
| CH-15 | Опознание по номеру: создаёт обращения с пометкой, не видит обращения организации | C1 | сделано на заглушке | src/modules/hdu/core/phones.ts; src/modules/hdh/core/inbound.ts | tests/integration/telegram-forward.test.ts; tests/integration/whatsapp-channel.test.ts | Строже ТЗ: видит только обращения этого диалога (0262, отступление 10) |
| CH-16 | Профиль: привязать, отвязать, каналы уведомлений, письмо о привязке | C1 | сделано | src/app/[locale]/(portal)/settings/ChannelsSection.tsx; src/app/[locale]/(portal)/settings/WhatsAppSection.tsx | tests/integration/telegram-link.test.ts; tests/integration/notification-channels.test.ts | Письмо о сохранённом номере телефона не шлётся (принято, 0262, отступление 6) |
| CH-17 | Состояние доставки исходящего | C0 | сделано | src/modules/hdh/core/outgoing.ts; src/app/[locale]/(agent)/agent/tickets/[number]/Timeline.tsx | tests/integration/channels-replies.test.ts; tests/e2e/channels-c0.spec.ts | |
| CH-18 | Вложения каналов через карантин и антивирус, большой файл по ссылке | C0 | сделано | src/modules/hdt/core/intake-files.ts; src/modules/hdh/core/inbound.ts | tests/integration/channels-intake.test.ts; tests/integration/telegram-dialog.test.ts | Файлы ответа сотрудника в WhatsApp не уходят (0270, отступление 2); файлы пересланного сообщения не переносятся (0262, отступление 8) |
| CH-19 | Показатели по каждому каналу, расходы | C7 | в работе (C7) | src/modules/hdt/metrics-util.ts; src/app/[locale]/(agent)/agent/metrics/page.tsx | tests/integration/whatsapp-spend.test.ts | В HEAD: мессенджеры и чат одной строкой, телефон отдельно; счётчик сообщений за 30 дней на экране "Каналы"; учёт расходов WhatsApp. Разбивки по каналу, доли AI и времени первого ответа по каналу нет |
| CH-20 | Канал включает и выключает администратор, выключенный отвечает ссылкой | C0 | сделано | src/modules/hdh/core/accounts.ts; src/app/[locale]/(agent)/agent/settings/channels/page.tsx | tests/integration/channels-settings.test.ts; tests/integration/channels-intake.test.ts | |
| CH-21 | Привязка Telegram одноразовым кодом на 10 минут | M4b/C1 | сделано на заглушке | src/modules/hdu/core/telegram.ts | tests/integration/telegram-link.test.ts; tests/integration/telegram-channel.test.ts | |
| CH-22 | Меню и команды бота | C1 | сделано на заглушке | src/modules/hdh/core/inbound.ts; src/modules/hdh/notice-text.ts | tests/integration/telegram-channel.test.ts; tests/integration/channels-intake.test.ts | Меню: new, my, status, lang, help, unlink, login |
| CH-23 | AI первой линии в диалоге, кнопки, влияние кнопками | C1 | сделано на заглушке | src/modules/hdh/core/inbound.ts; src/modules/hdh/core/outgoing.ts | tests/integration/telegram-dialog.test.ts | В WhatsApp пошагового диалога нет (0270, отступление 1) |
| CH-24 | Группу привязывает care или admin, бот объявляет организацию | C2 | сделано на заглушке | src/modules/hdh/api/groups.ts; src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx | tests/integration/telegram-groups.test.ts; tests/e2e/channels-c2.spec.ts | |
| CH-25 | В группе обращение только явным действием | C2 | сделано на заглушке | src/modules/hdh/core/inbound.ts | tests/integration/telegram-groups.test.ts; tests/integration/channels-intake.test.ts | |
| CH-26 | Бот сам предлагает создать обращение по настройке группы | C2 | перенесено | нет | нет | docs/decisions/0263-c2-telegram-groups.md, ответ 1: ждёт ответа юриста на вопрос 30 |
| CH-27 | Из группы хранятся только сообщения обращений | C2 | сделано на заглушке | src/modules/hdh/core/inbound.ts | tests/integration/telegram-groups.test.ts | Сырое событие чистится до {update_id} |
| CH-28 | В группу бот пишет только по обращениям этой группы | C2 | сделано на заглушке | src/modules/hdt/core/notify.ts; src/modules/hdc/channels.ts | tests/integration/telegram-groups.test.ts | Статус "открыто снова" в группу не пишется (0263, отступление 1) |
| CH-29 | Пересылка сообщения клиента боту сотрудником | C1 | сделано на заглушке | src/modules/hdu/core/forward.ts; src/modules/hdh/core/inbound.ts | tests/integration/telegram-forward.test.ts | |
| CH-30 | Голосовое как вложение, расшифровка вместе с CH-45 | C1 | частично | src/modules/hdt/core/intake-files.ts; src/modules/hdh/adapters/telegram.ts | tests/integration/telegram-dialog.test.ts | Сохранение audio/ogg есть. Расшифровки голосовых нет, она в плане C7 |
| CH-31 | Официальный Cloud API за интерфейсом канала | C5 | сделано на заглушке | src/modules/hdh/adapters/whatsapp.ts; src/modules/hdh/adapter.ts | tests/integration/whatsapp-channel.test.ts; tests/unit/hdh-whatsapp-adapter.test.ts | |
| CH-32 | Остаток суточного окна, после закрытия шаблон и другой канал | C5 | сделано на заглушке | src/modules/hdh/core/outgoing.ts; src/app/[locale]/(agent)/agent/tickets/[number]/Composer.tsx | tests/e2e/chat-c5.spec.ts; tests/integration/whatsapp-channel.test.ts | Шаблон сотрудник не выбирает, "есть ответ" уходит сам (0270, ответ 1) |
| CH-33 | Синхронизация шаблонов с Meta | C5 | сделано на заглушке | src/modules/hdh/api/whatsapp-templates.ts | tests/integration/whatsapp-channel.test.ts | Ночью и кнопкой, вебхук состояния шаблона не разбирается (0270, отступление 6) |
| CH-34 | Счётчик платных сообщений и предел расходов | C5 | сделано на заглушке | src/modules/hdh/core/usage.ts; src/modules/hdh/api/whatsapp-admin.ts | tests/integration/whatsapp-spend.test.ts; tests/integration/whatsapp-channel.test.ts | |
| CH-35 | Писать первым в WhatsApp только при согласии | C5 | сделано на заглушке | src/modules/hdh/core/outgoing.ts; src/modules/hdt/core/notify.ts | tests/integration/whatsapp-channel.test.ts; tests/integration/whatsapp-relink.test.ts | "Есть ответ" по обращению, начатому в WhatsApp, идёт без флажка (0270, ответ 3) |
| CH-36 | Чат это обращение в режиме живого диалога | C3 | сделано | src/modules/hdt/core/chat.ts; src/modules/hdt/core/mode.ts | tests/integration/live-chat.test.ts | |
| CH-37 | Чат в виджете, портале и на сайте (имя, контакт, Turnstile) | C3/C4 | сделано | src/app/[locale]/(portal)/chat/page.tsx; src/ui/site-chat/SiteChat.tsx | tests/integration/live-chat-api.test.ts; tests/integration/site-chat.test.ts | Turnstile в тестах подменён. Контакт посетителя только телефон (0269, ответ 2) |
| CH-38 | Состояние сотрудника, распределение с пределом | C3 | сделано | src/modules/hdt/core/live-assign.ts; src/modules/hdt/api/availability.ts | tests/integration/live-assign.test.ts | Не "по кругу", а наименьшая загрузка (0268, ответ владельца 1) |
| CH-39 | Никого на линии или нерабочее время: клиент видит это и срок | C3 | сделано | src/modules/hdt/api/chat.ts; src/ui/chat/ChatBar.tsx | tests/integration/live-assign.test.ts; tests/integration/live-chat-api.test.ts | Состояние показано после первого сообщения (когда чат уже обращение) |
| CH-40 | 10 минут молчания: чат в обычный режим | C3 | сделано | src/modules/hdt/core/live-assign.ts; src/modules/hdt/core/mode.ts | tests/integration/live-assign.test.ts | Отсчёт от последнего сообщения любой стороны (0268, ответ 2) |
| CH-41 | "Печатает", сообщения не позже 2 секунд | C3 | сделано | src/modules/hdc/realtime/hub.ts; src/app/api/chat/typing/route.ts | tests/integration/live-chat-api.test.ts; tests/integration/live-stream.test.ts | |
| CH-42 | Восстановление после обрыва с догрузкой | C3 | сделано | src/modules/hdc/realtime/stream.ts; src/ui/realtime/live.ts | tests/integration/live-chat-api.test.ts; tests/unit/live-subscribe.test.ts | Обрыв связи в браузере автотестом не воспроизводится, проверены сервер (resync, догрузка по курсору) и подписка |
| CH-43 | Чат-бот это AI первой линии без своей логики | C4 | сделано на заглушке | src/modules/hdh/api/visitor.ts | tests/integration/site-chat.test.ts | На сайте отвечает путь публичной справки K4, не первая линия (0269, отступления 1-2) |
| CH-44 | Уточняющий вопрос кнопками, передача с историей и резюме | C4 | сделано на заглушке | src/modules/hdh/api/visitor.ts; src/modules/hdh/core/outgoing.ts | tests/integration/site-chat.test.ts; tests/integration/telegram-dialog.test.ts | |
| CH-45 | Запись и расшифровка отдельной настройкой, до неё только сведения о звонке | C7 | в работе (C7) | src/modules/hdh/pbx-events.ts | tests/integration/telephony.test.ts | В HEAD: хранятся только сведения, ссылка на запись в сырое событие не попадает (проверено тестом). Настроек записи и расшифровки нет |
| CH-46 | Карточка входящего звонка с пометкой "не подтверждена" | C6 | сделано на заглушке | src/app/[locale]/(agent)/agent/calls/CallCard.tsx; src/modules/hdh/api/calls.ts | tests/integration/telephony.test.ts; tests/e2e/calls-c6.spec.ts | |
| CH-47 | После звонка привязка к обращению или новое, итог | C6 | сделано на заглушке | src/modules/hdh/core/calls.ts; src/modules/hdt/core/calls.ts | tests/integration/telephony.test.ts; tests/e2e/calls-c6.spec.ts | |
| CH-48 | Пропущенный звонок: обращение со сроком перезвона или событие | C6 | сделано на заглушке | src/modules/hdh/core/calls.ts; src/modules/hdt/core/calls.ts | tests/integration/telephony.test.ts; tests/integration/telephony-fixes.test.ts | Два параллельных пропущенных могут дать два обращения (принято, 0271 и 0294) |
| CH-49 | Запись в хранилище АТС, ссылка, аудит прослушивания | C7 | в работе (C7) | нет | нет | В HEAD ничего нет: ни таблицы ссылок, ни выдачи, ни записи аудита |
| CH-50 | Расшифровка через Transcriber (KotibAI) | C7 | в работе (C7) | нет | нет | В HEAD интерфейса Transcriber и таблицы расшифровок нет |
| CH-51 | Звонок клиенту из обращения одним нажатием | C6 | сделано на заглушке | src/modules/hdh/pbx.ts; src/modules/hdt/api/calls.ts | tests/integration/telephony.test.ts; tests/integration/telephony-fixes.test.ts | Настоящий клиент АТС отвечает "не поддерживается", кнопка скрыта до сверки (0271, отступление 3) |
| CH-52 | Карточка клиента и организации: каналы, обращения, звонки | C7 | в работе (C7) | src/app/[locale]/(agent)/agent/organizations/[orgId]/page.tsx | нет | Карточки человека в HEAD нет. В карточке организации только номера участников |
| CH-53 | Значок канала у каждого сообщения | C0 | частично | src/app/[locale]/(agent)/agent/tickets/[number]/Timeline.tsx; src/modules/hdt/pref.ts | tests/e2e/channels-c0.spec.ts | Это текстовая метка, а не значок, только у источников telegram, whatsapp, chat, phone, test и только у сотрудника. У сообщений портала, виджета и почты метки нет. Сообщения клиента в живом чате имеют источник portal или widget (0268, отступление 2) и метки "чат" не получают |
| CH-54 | Посетителю без входа только публичные статьи | C4 | сделано на заглушке | src/modules/hdh/api/visitor.ts | tests/integration/site-chat.test.ts; tests/e2e/chat-c4.spec.ts | |
| CH-55 | Бот в группе: режим приватности включён, без прав администратора | C2 | частично | src/modules/hdh/core/inbound.ts; src/modules/hdh/notice-text.ts | tests/integration/telegram-groups.test.ts | Есть предупреждение, если боту дали права администратора, и игнор неявных сообщений с очисткой сырого события. Сам режим приватности (настройка у BotFather) код не проверяет: поля can_read_all_group_messages в коде нет |

### 2. Изоляция, остальные проверки 19.20 и сценарии

| Проверка | Состояние | Тест | Замечание |
|---|---|---|---|
| C-I1 поток событий, чужая организация | сделано | tests/integration/live-stream.test.ts; tests/integration/live-chat-api.test.ts | |
| C-I2 посетитель и чужое обращение | сделано | tests/integration/site-chat.test.ts | |
| C-I3 опознанный по номеру и список обращений | сделано | tests/integration/channels-intake.test.ts; tests/integration/telegram-forward.test.ts | Строже ТЗ: только обращения этого диалога |
| C-I4 гость и "статус" с чужим номером | сделано | tests/integration/channels-intake.test.ts | |
| C-I5 клиент читает таблицы каналов и звонков | частично | tests/integration/isolation/tables.ts | hdh_threads, hdh_inbound, hdh_calls и остальные таблицы hdh в реестре с доступом клиента "none". Таблицы расшифровок в HEAD нет (C7), строки для неё нет |
| C-I6 чужие строки contact_identities | сделано | tests/integration/isolation/identity-direct.test.ts; tests/integration/isolation/tables.ts | |
| C-I7 бот и обращение не из этой группы | сделано | tests/integration/telegram-groups.test.ts | |
| C-I8 расшифровка звонка через MCP | нет теста | tests/integration/hda-mcp-server.test.ts (косвенно) | Инструмента нет, расшифровок нет вообще. Отдельной проверки нет, список инструментов сверяется только для выданного токена. Тест нужен в C7 вместе с таблицей расшифровок |
| C-I9 первая линия привязывает группу | сделано | tests/integration/telegram-groups.test.ts | |
| C-I10 чат при выключенной AI-обработке | нет теста | tests/e2e/chat-c3.spec.ts (косвенно) | Код есть (src/modules/hdt/api/chat.ts: startAssistant вернул false, чат распределяется). e2e выключает AI и видит чат у сотрудника, но нигде не утверждается, что модель не вызвана и задание ai.first_line не поставлено |
| SC1-SC7 на заглушках в CI | сделано | tests/e2e/channels-c1.spec.ts и остальные ниже | CI запускает test:integration и test:e2e (.github/workflows/ci.yml). Часть шагов сценариев только в интеграционных тестах, см. строки SC |
| Двойная доставка каждого вида события | сделано | tests/integration/channels-intake.test.ts; tests/integration/whatsapp-channel.test.ts; tests/integration/telephony.test.ts; tests/integration/telegram-channel.test.ts | |
| Нарушенный порядок событий | нет теста | tests/integration/telephony.test.ts (только звонки) | Для звонков есть (завершение раньше ответа). Для сообщений случая "ответ раньше исходного" в тестах нет. По коду ответ на неизвестное сообщение идёт по остальным правилам выбора и не теряется; состояние доставки, пришедшее раньше записи ссылки на сообщение, отбрасывается |
| Доставка в чате за 2 секунды при 500 потоках | частично | tests/integration/live-load.test.ts | 500 потоков внутри одного процесса с настоящей базой. Через прокси на staging не мерили (условие запуска чата, решение 0268) |
| Обрыв и восстановление потока | сделано | tests/integration/live-stream.test.ts; tests/integration/live-chat-api.test.ts | Сервер: resync и догрузка по курсору. Обрыв в браузере автотестом не воспроизводится |
| Окно WhatsApp: текст после закрытия не уходит | сделано на заглушке | tests/integration/whatsapp-channel.test.ts | |
| Недоступность канала | сделано | tests/integration/channels-replies.test.ts | Очередь, причина видна, ответ в портал работает |
| Проверка на людях | не проверено | нет | Не автоматизируется, следов проведения в коде нет |
| SC1 | сделано на заглушке | tests/e2e/channels-c1.spec.ts; tests/integration/telegram-dialog.test.ts | Плюс тестовый бот (0264-0266). В e2e шаг "Не помогло" условный, в интеграционном тесте обязателен |
| SC2 | сделано на заглушке | tests/e2e/channels-c2.spec.ts; tests/integration/telegram-groups.test.ts | Плюс тестовая группа (0267) |
| SC3 | сделано | tests/e2e/chat-c3.spec.ts; tests/integration/live-assign.test.ts | e2e покрывает шаги 1 и 3 при выключенном AI. Шаг 2 (ответ AI, "Нужен сотрудник") и шаг 4 (10 минут) только в интеграционных тестах |
| SC4 | сделано на заглушке | tests/e2e/chat-c4.spec.ts; tests/integration/site-chat.test.ts | |
| SC5 | сделано на заглушке | tests/integration/whatsapp-channel.test.ts; tests/e2e/chat-c5.spec.ts | Весь сценарий в интеграционном тесте, e2e только поле ответа |
| SC6 | сделано на заглушке | tests/e2e/calls-c6.spec.ts; tests/integration/telephony.test.ts | |
| SC7 | сделано на заглушке | tests/integration/telephony.test.ts | Браузерного теста нет, только интеграционный |

### 3. Расхождения

Только "частично", "нет теста" и места, где код делает не то, что в ТЗ, без принятого решения. Отступления, записанные в решениях 0261-0271 и 0294, сюда не входят (они в столбце "Замечание").

1. **C-I10, нет теста.** ТЗ: "Модель не вызывается, чат сразу у сотрудников". В коде ветка есть (src/modules/hdt/api/chat.ts, startAssistant и tryAssignLiveChat). Тест tests/e2e/chat-c3.spec.ts выключает AI как удобную настройку и проверяет только, что чат виден сотруднику. Утверждения "вызовов модели ноль, задания ai.first_line нет" нет ни в одном тесте, для чата из Telegram и WhatsApp тоже. Важность для запуска чата: высокая, это строка изоляции из условий запуска ("строки изоляции канала зелёные").
2. **Нарушенный порядок событий, нет теста для сообщений.** ТЗ: "ответ раньше исходного сообщения ... Сообщение не теряется". Тест есть только для звонков (tests/integration/telephony.test.ts). По коду (src/modules/hdh/core/inbound.ts) ответ на неизвестное сообщение идёт по остальным правилам, а состояние доставки без найденной ссылки на сообщение молча закрывается как разобранное: отметка "доставлено" или "прочитано", пришедшая раньше записи ссылки, пропадёт. Важность: средняя для WhatsApp (там состояния приходят вебхуком), низкая для Telegram.
3. **CH-06, частично.** ТЗ: "запись и расшифровка разговора прикладываются к обращению". В HEAD записи и расшифровки нет, только событие звонка. Вынесено в C7 через CH-45, CH-49, CH-50, но само CH-06 в таблице 19.19 числится за C6. Важность: для запуска телефонии без записей не мешает (условие "запись выключена" выполняется).
4. **CH-30, частично.** ТЗ: "Его расшифровка включается вместе с расшифровкой звонков". Голосовое сохраняется, расшифровки нет. Ждёт C7. Важность: низкая.
5. **C-I5, частично.** ТЗ: "Клиент читает channel_threads, channel_inbound, calls, call_transcripts". Таблицы расшифровок нет, строки изоляции для неё нет. Появится в C7. Важность: высокая в момент, когда C7 добавит таблицу (правило CLAUDE.md: новая таблица, строка в тесте изоляции).
6. **C-I8, нет теста.** ТЗ: "AI-сотрудник запрашивает расшифровку звонка через MCP ... Такого инструмента нет". Сейчас верно тривиально. Теста, который упал бы при появлении такого инструмента, нет. Важность: средняя, нужен до включения расшифровок.
7. **CH-53, частично.** ТЗ: "У каждого сообщения в обращении показан значок канала". В коде текстовая метка только у источников этапа 3 и только в рабочем месте сотрудника; у портала, виджета и почты метки нет; сообщения клиента в живом чате метку "чат" не получают, потому что их источник portal или widget. Решения об этом сужении нет (0268, отступление 2 говорит только об источнике). Важность: низкая, на запуск не влияет, но CH-07 и CH-52 в C7 опираются на тот же признак.
8. **CH-55, частично.** ТЗ: "режим приватности включён, права администратора группы боту не выдаются". Код предупреждает о правах администратора, но не проверяет режим приватности бота при подключении (getMe, can_read_all_group_messages). Если режим выключат у BotFather, портал этого не заметит; неявные сообщения он и тогда не сохранит. Важность: средняя для запуска групп, закрывается проверкой при подключении или пунктом в docs/runbooks/channels-launch.md.
9. **500 потоков, частично.** ТЗ: "Не позже 2 секунд в 95% случаев при 500 потоках" и веха C3 "на staging без ошибок". Есть замер внутри процесса (tests/integration/live-load.test.ts), через Caddy и Cloudflare не мерили. Записано как условие запуска чата (0268). Важность: высокая для запуска онлайн-чата.
10. **SC7 без браузерного теста, SC3 и SC5 в e2e не целиком.** ТЗ: "Сквозные сценарии SC1-SC7 ... Проходят на заглушках каналов в CI". Формально проходят (интеграционные тесты тоже идут в CI), но шаг SC7.3 "перезванивает из обращения одним нажатием" и шаги SC3.2, SC3.4 через интерфейс не проверяются. Важность: низкая.
11. **Проверка на людях.** ТЗ: "Два агента ведут по три чата одновременно. Клиент привязывает Telegram без подсказок". Следов проведения нет. Важность: средняя, условие приёмки этапа.
12. **CH-26 перенесено** (docs/decisions/0263-c2-telegram-groups.md): не расхождение, но без него условие запуска групп "клиенты предупреждены сообщением бота" относится только к явным командам.

Внешние сервисы, не проверенные на настоящем: WhatsApp Cloud API (CH-03, CH-31...CH-35, SC5), OnlinePBX (CH-46...CH-48, CH-51, SC6, SC7; звонок из обращения у настоящего клиента АТС выключен), Turnstile и модель AI в чат-боте.

### 4. Итог

CH-01 ... CH-55 (55 требований):

| Состояние | Число | Коды |
|---|---|---|
| сделано | 18 | CH-04, 09, 10, 11, 12, 13, 14, 16, 17, 18, 20, 36, 37, 38, 39, 40, 41, 42 |
| сделано на заглушке | 26 | CH-01, 02, 03, 05, 08, 15, 21, 22, 23, 24, 25, 27, 28, 29, 31, 32, 33, 34, 35, 43, 44, 46, 47, 48, 51, 54 |
| частично | 4 | CH-06, 30, 53, 55 |
| перенесено | 1 | CH-26 |
| в работе (C7) | 6 | CH-07, 19, 45, 49, 50, 52 |
| нет | 0 | |
| нет теста | 0 | |

Из "сделано на заглушке" Telegram (14 кодов: CH-01, 02, 08, 15, 21, 22, 23, 24, 25, 27, 28, 29 и частично 44) подтверждён прогоном SC1 и SC2 на тестовом боте по решениям; WhatsApp (6) и телефония (4) на настоящем сервисе не проверялись.

Изоляция C-I1 ... C-I10: сделано 7 (C-I1, 2, 3, 4, 6, 7, 9), частично 1 (C-I5), нет теста 2 (C-I8, C-I10).

Остальные проверки 19.20 (8 строк): сделано 4, сделано на заглушке 1 (окно WhatsApp), частично 1 (500 потоков), нет теста 1 (порядок событий), не проверено 1 (на людях).

Сценарии SC1 ... SC7: сделано 1 (SC3), сделано на заглушке 6 (SC1, SC2 плюс тестовый бот; SC4, SC5, SC6, SC7).

Из C7 в HEAD уже есть: единая лента обращения с метками каналов и событиями звонков (CH-07, часть), сводная строка каналов в показателях и учёт расходов WhatsApp (CH-19, часть), хранение только сведений о звонке без ссылки на запись (CH-45, часть). По CH-49, CH-50, CH-52 в HEAD кода нет.

Чего не смог проверить: что тесты зелёные (ничего не запускал); прогоны на настоящем Telegram (только запись в решениях); staging и прокси; проверку на людях; соответствие адаптеров настоящим API Meta и OnlinePBX.

## Безопасность (разделы 14, 15, 18, 19.17)

Дата: 08.12.2026. Только чтение. Тесты, docker и pnpm не запускались: "тест есть" значит "тест найден в репозитории", а не "тест зелёный".

### Как читать состояния

- **сделано**: я открыл строки кода с мерой и нашёл тест, название или строка которого прямо утверждает меру.
- **сделано (по тесту)**: найден тест с прямым названием и место кода, но тело кода меры и тела теста я не читал. Это слабее, чем "сделано".
- **сделано на заглушке**: мера и тест есть, внешний сервис в тесте заменён заглушкой, на настоящем сервисе не проверено.
- **частично**: чего нет, написано в замечании.
- **перенесено**: решение и файл указаны.
- **нет теста**: мера в коде есть, теста не нашёл.
- **нет**: меры не нашёл.
- **вне кода**: организационная мера, указано, описана ли она в docs.

Сокращения путей тестов: `i/` = `tests/integration/`, `u/` = `tests/unit/`, `e/` = `tests/e2e/`.

Незакоммиченные файлы (в том числе `docs/runbooks/channel-down.md`, `docs/runbooks/channels-launch.md`, `docs/guides/staff-channels-memo.*.md`, `docs/archive/plans/C7.md`, `docs/decisions/0272-owner-answers-c7.md`) в оценку HEAD не входят; где это меняет вывод, сказано отдельно.

---

### 1. Раздел 14.2. Угрозы и меры

| Пункт ТЗ | Состояние | Где в коде | Тест | Замечание |
|---|---|---|---|---|
| T1 чужое обращение по номеру | сделано | `src/db/with-actor.ts` (переменные актора), политики в `drizzle/*.sql` | `i/isolation/tickets-direct.test.ts:15`, `i/tickets-read.test.ts:76`, `i/rls-base.test.ts:9` | Ответ для чужого и несуществующего одинаков (null), тест это называет |
| T2 внутренняя заметка клиенту, в письма, в AI | сделано (по тесту) | политики сообщений | `i/isolation/tickets-direct.test.ts:32,258`, `i/ticket-notify.test.ts:68`, `i/hda-ai.test.ts:52` | |
| T3 утечка через подсказку решений | сделано (по тесту) | `src/modules/hdk/checks.ts` (findInText, checkSolution) | `i/hdk-suggest.test.ts:92`, `i/hdk-index.test.ts:125`, `u/hdk-checks.test.ts:12` | |
| T4 кеширование между клиентами | сделано | `scripts/checks/forbidden-apis.mjs` (use-cache, unstable-cache, cache-api), `src/security/csp.ts` (правило `/api` no-store), `package.json` next 16.4.6 | `u/checks/forbidden-apis.test.ts`, `e/kb-cache.spec.ts:61,172` | В ТЗ "не ниже 16.4.5", в коде 16.4.6. grep по `src`: `use cache` и `unstable_cache` нет, из `next/cache` только `refresh` и `revalidatePath` |
| T5 XSS в тексте обращения | сделано | `src/ui/components/markdown.tsx`, `src/security/csp.ts` (nonce, без unsafe-inline) | `u/markdown.test.tsx:9,78`, `e/security-headers.spec.ts:43,53` | |
| T6 вредоносный файл | сделано на заглушке | `src/modules/hdc/storage/types.ts`, `src/modules/hdt/api/attachments.ts` | `u/clamav.test.ts:51`, `i/attachment-scan.test.ts:56,187`, `i/attachments-download.test.ts:49,79` | Антивирус в тестах заглушка. "Отдельный домен" есть только при `FILE_STORAGE=r2`; локальное хранилище отдаёт с адреса портала (решение 0027) |
| T7 подделка письма-ответа | сделано (по тесту) | модуль hdn | `u/hdn-reply-address.test.ts:10,35`, `u/hdn-svix.test.ts:16`, `i/email-reply.test.ts:55,68` | |
| T8 повтор токена контекста | сделано | `src/modules/hdu/pref.ts:93` (`CONTEXT_MAX_TTL_SEC = 300`), `src/modules/hdu/core/embed.ts:20` (jti), `src/modules/hdu/api/embed.ts:130-136` | `i/embed-session.test.ts:161,179,208,219,244` | Срок 5 минут совпадает. Допуск часов 60 секунд сверх срока (в ТЗ не назван) |
| T9 встраивание чужим сайтом | сделано | `src/security/csp.ts` (buildCsp, frame-ancestors), `src/proxy.ts` (pageCsp) | `e/security-headers.spec.ts:118,147,162`, `u/csp.test.ts:89` | |
| T10 подбор и перебор адресов | сделано | `src/modules/hdc/pref.ts:452-462`, `src/security/bot-check.ts` | `i/login-link.test.ts:33,85,91,137`, `i/staff.test.ts:243`, `i/brute-force.test.ts:17,35` | |
| T11 захват учётной записи сотрудника | сделано | `src/modules/hdu/auth/options.ts` (twoFactor, `minPasswordLength: 12`), `src/modules/hdu/pref.ts:40,45` (12 часов, простой 30 минут) | `i/staff.test.ts:127,147,206`, `i/audit-sign-in.test.ts` | |
| T12 инструкция в тексте управляет AI | сделано | клиент Anthropic в `src/modules/hda/client` | `u/hda-anthropic.test.ts:157` (в теле запроса нет tools, tool_choice, mcp_servers), `i/hda-first-line.test.ts:98`, `u/hda-assemble.test.ts:174` | |
| T13 накрутка голосов | сделано (по тесту) | `src/modules/hdc/pref.ts:579` | `i/isolation/ideas-counters.test.ts:49`, `i/hdi-board.test.ts:75` | |
| T14 утечка секретов | сделано | `.github/workflows/ci.yml:123` (gitleaks), `scripts/checks/server-only.mjs` | `u/checks/` (тесты проверок), ручная сверка ниже | Автопроверка `server-only` покрывает только `src/env.ts`, `src/db/*.ts`, `src/modules/*/api.ts` и `core.ts`. Файлы `src/modules/*/api/*.ts` она не смотрит. Ручная сверка: из 466 таких файлов 25 без `server-only`, все это константы и чистые функции без секретов |
| T15 подделка вебхука | сделано (по тесту) | модули hdn, hdw, hdh | `i/email-webhook.test.ts:30`, `u/hdn-svix.test.ts:16,32`, `i/dev-tracker-contract.test.ts:261` | |
| T16 SSRF | сделано (по тесту) | `src/security/outbound.ts`, `src/security/outbound-dispatcher.ts` | `u/outbound.test.ts:51,60,72,122`, `u/url-safety.test.ts:42`, `i/servers.test.ts:66` | |
| T17 потеря данных | вне кода | `scripts/ops/backup.sh`, `scripts/ops/restore-pitr.sh` | `i/restore-roundtrip.test.ts`, `i/ops-watch-backup.test.ts:55` | Процедура описана в `docs/runbooks/restore.md`. Ежемесячная проверка восстановления: организационная |
| T18 уязвимость в зависимости | сделано | `pnpm-workspace.yaml` (`minimumReleaseAge: 10080`, `strictDepBuilds`, `allowBuilds` всем false), `.github/dependabot.yml`, `.github/workflows/ci.yml:131` (`pnpm audit --audit-level high`) | регламент в `docs/security/policies.md` раздел 2 | 7 дней = 10080 минут, совпадает. Сроки 24 и 48 часов: регламент, вне кода |
| T19 выдуманная инструкция | сделано (по тесту) | `src/modules/hda/first-line/run.ts` | `i/hda-first-line.test.ts:80,98,131,164`, `tests/eval/ai.test.ts` (в CI: `pnpm eval:ai`) | Набор идёт на заглушке модели (решение 0096) |
| T20 раскрытие чужих данных помощником | сделано (по тесту) | то же | `i/hda-first-line.test.ts:98,176`, `tests/eval/ai.test.ts` | |
| T21 зацикливание правил | сделано | `src/modules/hdw/pref.ts:20-21` (`LOOP_LIMIT = 10`, окно 60 минут) | `i/rules-engine.test.ts:368,389`, `i/rules-admin.test.ts:148,229` | |
| T22 исходящий вебхук | сделано (по тесту) | `src/security/outbound.ts`, `src/modules/hdw/core/webhooks.ts` | `i/webhooks.test.ts:114,131,272` | |
| T23 рассылка по известной проблеме | сделано (по тесту) | модуль hdp | `i/hdp-broadcasts.test.ts:58,77,264` | |
| T24 расходы на AI | сделано (по тесту) | `src/modules/hda/api/run.ts` | `i/hda-limits.test.ts:113,192` | |
| T25 подмена инструкций внутреннему агенту | сделано | `src/modules/hda/pref.ts:269-298` (закрытый каталог, инструментов ответа клиенту нет) | `u/hda-agent-catalog.test.ts:56`, `i/hda-agent-run-token.test.ts:34,50,104` | |
| T26 утечка исходного кода | сделано (по тесту) | модуль hda, каталог `code` | `u/hda-code-report.test.ts:55` (10 строк), `i/hda-code-access.test.ts:38` | Число 10 строк совпадает |
| T27 украденный токен агента | сделано (по тесту) | `src/modules/hda/agent/entry.ts`, `src/modules/hda/agent/limits.ts` | `i/hda-agent-access.test.ts:148,175`, `i/hda-agent-tokens.test.ts:51,128`, `i/hda-mcp-server.test.ts:143,158` | |
| T28 поддельное письмо | сделано (по тесту) | `src/modules/hdt/core/email-intake.ts` | `i/email-new-ticket.test.ts:36,50,64,117`, `i/email-reply.test.ts:110` | |
| T29 вредный шаблон сигнатуры | сделано (по тесту) | `src/modules/hdk/signature.ts` | `i/hdk-code-signature.test.ts:55`, `i/hdk-code-signature-limits.test.ts:28,36` | Модульные тесты пределов длины и времени шаблона не открывал |
| T30 чужой Telegram и вход по коду | сделано | `src/modules/hdu/core/telegram.ts:20` (`LINK_CODE_TTL_SEC = 10 * 60`), `src/modules/hdu/pref.ts:50` | `i/telegram-link.test.ts:36,80,110`, `i/telegram-login.test.ts:75` | 10 минут совпадает |
| T31 невидимые знаки и скрытый HTML | сделано (по тесту) | `src/modules/hda/assemble.ts` | `u/clean-user-text.test.ts:10,34`, `u/hda-assemble.test.ts:28` | |
| T32 подделанное письмо и ответ помощника | сделано (по тесту) | `src/modules/hdt/core/email-intake.ts` | `i/email-new-ticket.test.ts:50,88` | |
| T33 вредная инструкция в решении или переводе | сделано (по тесту) | `src/modules/hdk/checks.ts:166,237` | `i/hdk-publish.test.ts:402`, `i/hdk-translations.test.ts:125`, `i/hda-first-line.test.ts:222` | |
| T34 один клиент расходует бюджет AI | сделано (по тесту) | `src/modules/hda/api/run.ts` | `i/hda-limits.test.ts:97,209`, `i/hda-ai.test.ts:120` | |
| T35 вынос данных агентом в чат | сделано (по тесту) | `src/modules/hda/pref.ts:298,310` | `i/hda-agent-run-token.test.ts:50,104` | |
| T36 сканер почты нажимает "Помогло" | сделано (по тесту) | `src/modules/hdt/api/ai-link.ts` | `e/ai-first-line.spec.ts:132`, `i/hdt-ai-link.test.ts:70` | |
| T37 пересказ модели обманывает сотрудника | сделано (по тесту) | экраны рабочего места | `e/agent-bot-marks.spec.ts` | Проверка экранов; содержание тестов не читал |

### 2. Раздел 14.3. Контрольный список

| Пункт ТЗ | Состояние | Где в коде | Тест | Замечание |
|---|---|---|---|---|
| Куки: HttpOnly, Secure, SameSite=Lax, без Domain, `__Host-` | сделано | `src/modules/hdu/auth/options.ts` (cookieOptions) | `i/auth-instance.test.ts:49`, `u/session-cookie.test.ts:6`, `e/staff-login.spec.ts:120` | |
| Смена идентификатора сессии, завершение сессий при смене пароля и сбросе 2FA | сделано (по тесту) | `src/modules/hdu/core/staff.ts` | `i/staff.test.ts:302,312`, `i/staff-password-change.test.ts:27`, `i/staff-admin.test.ts:135` | |
| CSRF: проверка Origin для изменяющих запросов | частично | `src/modules/hdc/util.ts:145` (isSameOriginJson), `:155` (isOwnNavigation) | `u/hdc-util.test.ts:49`, `u/own-navigation.test.ts:16`, `e/m1-acceptance.spec.ts:58`, `e/w1-reads.spec.ts:52` | POST `/api/kb/answer` по сессии кабинета (`src/modules/hdk/api/answer-http.ts:89-108`) проверяет только `content-type: application/json`, заголовок Origin не сверяет. См. расхождение 6 |
| Turnstile на трёх формах, отказ сервиса не закрывает действие | сделано на заглушке | `src/security/bot-check.ts` | `u/bot-check.test.ts:29`, `i/login-link.test.ts:137,153,160`, `i/staff.test.ts:354,363` | |
| Рабочее место только с кодом второго фактора | сделано (по тесту) | `src/modules/hdu/auth/hooks.ts` | `i/staff.test.ts:127,147` | |
| Одноразовые ссылки в базе хешем | сделано | `src/modules/hdu/auth/options.ts` (`storeToken: 'hashed'`) | `i/login-link.test.ts:79`, `i/staff.test.ts:35`, `i/telegram-link.test.ts:36` | |
| Адрес возврата только относительный | сделано (по тесту) | `src/modules/hdu` | `u/hdu-util.test.ts:5`, `i/login-link.test.ts:125` | |
| Актор только на сервере из сессии или токена | сделано | `src/db/with-actor.ts`, `scripts/checks/forbidden-apis.mjs` (правила system-actor, public-actor) | `i/actor.test.ts`, `u/checks/forbidden-apis.test.ts` | |
| Доступ проверяется по каждому запросу | сделано (по тесту) | RLS | `i/isolation/registry.test.ts:101`, `i/tickets-read.test.ts:163` | |
| Свежий вход 15 минут для действий администратора | сделано (по тесту) | `src/modules/hdu/api/session.ts:21` (`FRESH_SIGN_IN_SEC`) | `i/staff.test.ts:340`, `i/admin-fresh.test.ts`, `i/fresh-auth.test.ts`, `i/members.test.ts:73` | Значение константы 15 минут подтверждено комментарием и названием теста, саму строку с числом не открывал |
| Zod на каждой точке входа | сделано (по тесту) | модули `api` | выборочно: `i/hda-agent-read-tools.test.ts:133`, `i/hda-agent-tokens.test.ts:168` | Полный перебор точек входа не делал |
| Запросы только параметризованные | сделано | `scripts/checks/forbidden-apis.mjs` (raw-sql, like-pattern) | `i/sql-injection.test.ts`, `u/checks/forbidden-apis.test.ts:101` | |
| Markdown без HTML, rel у ссылок, картинки подписью, схемы ссылок | сделано (по тесту) | `src/ui/components/markdown.tsx` | `u/markdown.test.tsx:9,18,78` | |
| `Cache-Control: private, no-store` | сделано | `src/security/csp.ts` (правило `/api/:path`) | `e/kb-cache.spec.ts:61,172` | |
| Загрузка: ссылка 5 минут, тип и размер | сделано | `src/modules/hdc/storage/types.ts:50` (`UPLOAD_LINK_TTL_SEC = 300`) | `i/uploads.test.ts:36` | 5 минут совпадает |
| Имя файла генерирует портал | сделано (по тесту) | `src/modules/hdt/api/uploads.ts` | `i/isolation/tickets-writes.test.ts:158`, `u/storage-local.test.ts:118` | |
| Файл доступен только после "чист" | сделано (по тесту) | политика вложений | `i/attachments-download.test.ts:49`, `i/isolation/tickets-direct.test.ts:32` | |
| Скачивание: 60 секунд, attachment | сделано | `src/modules/hdt/api/attachments.ts:13` (`DOWNLOAD_LINK_TTL_SEC = 60`) | `i/attachments-download.test.ts:58,79` | 60 секунд совпадает |
| SVG и HTML не принимаются, сверка типа, пароль и исполняемые | сделано (по тесту) | `src/modules/hdt/api/uploads.ts` | `i/attachment-scan.test.ts:187`, `i/attachments-download.test.ts:79`, `i/uploads.test.ts:36` | |
| AI: перечень того, что уходит в Claude API | сделано (по тесту) | `src/modules/hda/assemble.ts` | `i/hda-ai.test.ts:52,69`, `u/hda-assemble.test.ts:13,24,129` | Перечень 14.3 построчно с кодом сборки запроса не сверял |
| AI: никогда не уходит (заметки, вложения, названия, контакты, выключенные организации) | сделано (по тесту) | то же | `i/hda-ai.test.ts:52,69`, `i/hda-agent-read-tools.test.ts:120`, `i/kb-ocr.test.ts:220` | |
| Журнал вызовов без текста запроса и ответа | сделано (по тесту) | `src/modules/hda/core/runs.ts` | `i/hda-ai.test.ts:79` | |
| Ключ API только у worker и сервера web | сделано | `src/env.ts`, `scripts/checks/server-only.mjs` | grep: ключ читают только файлы с `server-only` | |
| Агент только через MCP, без базы | сделано (по тесту) | `src/modules/hda/agent/` | `i/hda-agent-access.test.ts:25,36`, `i/isolation/registry.test.ts:199` | |
| Ответы MCP обезличены, вложений нет | сделано (по тесту) | `src/modules/hda/agent/anonymize.ts` (файл изменён в рабочей копии, оценивал по тестам) | `i/hda-agent-read-tools.test.ts:48,340`, `u/hda-agent-anonymize.test.ts:15,24` | |
| Текст агента как обычный текст с пометкой | сделано (по тесту) | экраны | `e/agent-bot-marks.spec.ts` | |
| Запуск по обращению: одно обращение, без чата, недоверенный текст | сделано (по тесту) | `src/modules/hda/pref.ts:298` | `i/hda-agent-run-token.test.ts:50,104` | |
| Исходный код обрабатывает Hermes | вне кода | | | Настройка Hermes, в docs/security не описана отдельно |
| Аудит в той же транзакции | сделано (по тесту) | `src/modules/hdc/audit.ts` | `i/audit.test.ts:83`, `i/retention.test.ts:95` | |
| Аудит: кто, когда, что, адрес; без текстов | сделано (по тесту) | `src/modules/hdc/audit.ts` | `i/audit.test.ts:11,93,216` | |
| Аудит: только вставка у hub_app, читает админ, менять нельзя | сделано (по тесту) | политика `hdc_audit_log` | `i/audit.test.ts:42,57,64`, `i/isolation/tables.ts:149` | |
| Аудит: входы клиента, открытие обращения, ссылки на файл, заражённый файл | сделано (по тесту) | модули hdu, hdt | `i/audit-sign-in.test.ts:57`, `i/audit-staff-reads.test.ts:26` | Запись о выданной ссылке и о заражённом файле по названиям тестов не нашёл, тела не читал |
| 1.3: теги с ролью, восемь слов из системной подсказки | сделано (по тесту) | `src/modules/hda/assemble.ts` | `u/hda-assemble.test.ts:174` | |
| 1.3: открытая справка без организации и сессии | сделано | `src/proxy.ts` (удаление cookie для открытой зоны), `src/modules/hdk/api/answer-http.ts:100-103` | `u/proxy-public-cookies.test.ts:22,34`, `i/kb-answer-public.test.ts:156` | |

### 3. Раздел 14.4. Заголовки и CSP

| Пункт ТЗ | Состояние | Где в коде | Тест | Замечание |
|---|---|---|---|---|
| default-src, script-src с nonce и Turnstile, style-src с nonce | сделано | `src/security/csp.ts` (buildCsp) | `u/csp.test.ts`, `e/security-headers.spec.ts:9,43,53`, `e/csp-all-pages.spec.ts:120` | В режиме разработки добавляется `'unsafe-eval'` |
| img-src, connect-src с доменом хранилища только при r2 | сделано | `src/security/csp.ts` (storageOriginOf) | `u/csp.test.ts` | |
| frame-src Turnstile (плюс видео на страницах статей) | сделано | `src/security/csp.ts` (VIDEO_FRAME_SRC, isVideoPagePath) | `u/csp.test.ts` | Расширение по решениям 0209, 0220, ТЗ 18.12 |
| frame-ancestors 'none', у /embed адреса сервера из реестра | сделано | `src/proxy.ts` (pageCsp), `src/security/csp.ts` (staticHeaderRules) | `e/security-headers.spec.ts:118,147,162` | |
| base-uri, form-action, object-src | сделано | `src/security/csp.ts` | `e/security-headers.spec.ts:9` | |
| Режим запрета, отчёты на `/api/csp-report` | сделано | `src/security/csp.ts` (CSP_HEADER, report-uri) | `i/csp-report.test.ts:30`, `u/csp-report.test.ts` | |
| nosniff, Referrer-Policy, Permissions-Policy на всех ответах | сделано | `src/security/csp.ts` (STATIC_SECURITY_HEADERS), `Caddyfile:63-67` | `e/security-headers.spec.ts:23,28` | |
| nonce на каждый запрос, значение клиента затирается | сделано | `src/proxy.ts` (createNonce, `request.headers.set('x-nonce')`) | `e/security-headers.spec.ts:34` | 16 случайных байт |
| Домен портала в политике Smartup Web | вне кода | | | Сторона Smartup Web |

### 4. Раздел 14.5. Ограничения частоты

Все числа сверены со строками `src/modules/hdc/pref.ts:450-588`, кроме отмеченных.

| Пункт ТЗ (предел) | Состояние | Число в коде | Тест | Замечание |
|---|---|---|---|---|
| Ссылка входа: 5 в час на адрес или Telegram, 20 в час на IP | сделано | 5/3600, 5/3600, 20/3600 | `i/login-link.test.ts:85,91`, `i/telegram-login.test.ts:75` | |
| Вход сотрудника: 10 за 15 минут, блокировка 15 минут | сделано | 10/900 | `i/staff.test.ts:243,257` | |
| Код второго фактора: 5 попыток | сделано | `src/modules/hdu/pref.ts:60-61` (5, блокировка 15 минут) | `i/staff.test.ts:268` | |
| Обмен токена контекста: 30 в минуту | сделано | 30/60 | `i/embed-session.test.ts:360` | |
| Подсказка решений: 30 в минуту | сделано | 30/60 (плюс 600 в час на организацию) | `i/hdk-suggest.test.ts:160`, `i/embed-widget.test.ts:232` | |
| Создание обращения: 10 в час | сделано | 10/3600 | `i/tickets-create.test.ts:102`, `i/embed-widget.test.ts:173` | |
| Обращение письмом: 10 в час, итог `rate_limited` | сделано | 10/3600 | `i/email-new-ticket.test.ts:117,172` | |
| Создание идеи: 5 в сутки | сделано | 5/86400 | `i/hdi-submit.test.ts:86` | |
| Голосование: 60 в минуту | сделано | 60/60 | `i/hdi-board.test.ts:75` | |
| Ссылка на загрузку: 30 в час | сделано | 30/3600 | `i/uploads.test.ts:36` | |
| Ответы помощника: 3 на обращение, 20 в час | сделано | `src/modules/hdt/pref.ts:309` (`AI_REPLY_LIMIT = 3`), 20 в час | `i/hda-first-line.test.ts:131`, `i/hda-limits.test.ts:209,224` | Число 20 подтверждено названием теста, константу не открывал |
| "Меня это тоже затронуло": 1 на проблему | сделано | `src/modules/hdp/api/client.ts:151` (1 за 10 секунд) плюс поиск своего обращения по проблеме | `i/hdp-client.test.ts:116` | Форма иная, чем в ТЗ: счётчик 1 за 10 секунд, а "один раз" держит проверка существующего обращения |
| Правила автоматизации: 10 в час на обращение | сделано | `src/modules/hdw/pref.ts:20-21` | `i/rules-engine.test.ts:389` | |
| 1.2: поиск сервера 20 в час | сделано | 20/3600 | `i/sso-flow.test.ts:163` | |
| 1.2: начало входа Smartup 300 за 10 минут, возврат 120 в минуту | сделано | 300/600, 120/60 | `i/sso-flow.test.ts:170`, `i/auth-instance.test.ts:219` | |
| 1.2: вход сотрудника 100 за 15 минут с адреса | сделано | 100/900 | `i/brute-force.test.ts:17` | |
| 1.2: ссылки и токены 30 за 10 минут с адреса | сделано | 30/600 | `i/brute-force.test.ts:35` | |
| 1.2: коды при подключении 2FA 10 за 15 минут | сделано | 10/900 | `i/staff.test.ts:184` | |
| 1.2: отчёты CSP 60 за 10 минут | сделано | 60/600 | `i/csp-report.test.ts:30` | |
| 1.2: принятый код не принимается 120 секунд | сделано | 1/120 | `i/staff.test.ts:284` | |
| 1.2: IPv6 по сети /64 | сделано (по тесту) | `src/modules/hdc/util.ts` | `u/hdc-util.test.ts` | Строку теста не открывал |
| 1.2: подтверждение адреса 5 в час | сделано | 5/3600 | `i/email.test.ts:100` | |
| 1.2: приглашения 20 в час на организацию | сделано | 20/3600 | `i/invitations.test.ts:162` | |
| 1.2: ссылка привязки Telegram 5 в час | сделано | 5/3600 | `i/telegram-link.test.ts:168` | |
| 1.2: поиск по тексту 30 в минуту и 300 в час на организацию | сделано | 30/60, 300/3600 | `i/search.test.ts:47,59` | |
| 1.2: ответы 60 в час на пользователя | нет теста | 60/3600, `src/modules/hdt/api.ts:538` | не найден | Счётчик `ticket-reply:user` в тестах только обнуляется (`e/agent.spec.ts:17`) |
| 1.2: действия с обращением 60 в час | сделано | 60/3600 | `i/tickets-actions.test.ts:240` | |
| 1.2: завершение загрузки 60 в час | сделано | 60/3600 | `i/uploads.test.ts:186` | |
| 1.3: перевод считается на сотрудника | сделано (по тесту) | модуль hda | `i/hda-message-ai.test.ts:180`, `i/hda-limits.test.ts:224` | |
| Счётчики в PostgreSQL | сделано | `src/modules/hdc/rate-limit.ts` (одна команда upsert, ключ хешем) | `i/rate-limit.test.ts:8,14,29,48,57` | |
| Ограничение на уровне Cloudflare | вне кода | | | Настройка Cloudflare; в репозитории не проверяется |

### 5. Раздел 14.6. Персональные данные и 14.7

| Пункт ТЗ | Состояние | Где в коде | Тест | Замечание |
|---|---|---|---|---|
| Политика на трёх языках, показ при первом входе | вне кода | `content/legal/README.md` (текстов нет), черновики `docs/legal/privacy-draft.*.md` | | Ждёт юриста, страница выключена: так и записано в ТЗ |
| Сообщение клиентам об AI, отказ организации | сделано (по тесту) | модуль hdu | `i/hdu-ai-consent.test.ts:163`, `i/hda-ai.test.ts:69` | Само уведомление пилотных клиентов: вне кода |
| Вложения: 1 год после закрытия | частично | `src/modules/hdt/api/retention.ts:26-29` | `i/retention.test.ts:133,153` | Задача выключена настройкой `retention.client_data_enabled` (по умолчанию false), идёт пробным прогоном |
| Обращения и переписка: договор плюс 3 года | перенесено | `src/modules/hdt/api/retention.ts:22-24` | `i/retention.test.ts:133` (только подсчёт) | Удаление обращений не реализовано: нужны новые политики удаления, решение 0162 |
| Журнал аудита 3 года, ночная очистка | нет теста | `src/modules/hdc/audit.ts:205-224`, `src/worker/main.ts:589` | теста `cleanupAudit` не нашёл; политика удаления описана в `i/isolation/tables.ts:149` | В самом ТЗ 14.6 два противоречащих утверждения: "удаляет ночная очистка" и "пока не чистится". Код чистит |
| Ежесуточная выгрузка журнала в бакет копий | сделано (по тесту) | `scripts/ops/audit-export.sh` | `i/ops-watch.test.ts:166`, `u/wal-scripts.test.ts` | Шифрование age видно в скрипте (`.csv.age`) |
| Обезличивание учётной записи | сделано (по тесту) | модули hdu, hdi, hdn (`api/anonymize.ts`) | `i/retention.test.ts:33,95` | |
| Очередь исходящих 30 суток, входящие письма 90 суток | сделано | `src/modules/hdn/core/outbox.ts:640` (30), `src/modules/hdn/core/inbound.ts:175` (90) | `i/webhooks.test.ts:451`, `i/domain-events.test.ts:399` | Тест именно очистки писем по названию не нашёл |
| Счётчики, просроченные сессии, ссылки: ночная очистка | сделано (по тесту) | `src/modules/hdc/rate-limit.ts` (cleanupRateLimits), `src/worker/main.ts` | `i/housekeeping.test.ts` | |
| Юрист: согласие в договорах, размещение данных | вне кода | | | Открытые вопросы владельца |
| 14.7 инструкция при инциденте | вне кода | `docs/runbooks/incident.md` | | Разделы есть: как остановить, смена секретов (таблица по каждому секрету), кого уведомить. Проигрывание на staging: организационное, по репозиторию не подтверждается |

### 6. Раздел 15.2. Набор проверок изоляции

Оба способа из ТЗ есть: напрямую в базу (`i/isolation/*-direct.test.ts`, `registry.test.ts`) и через сервисы.

| Проверка | Состояние | Тест |
|---|---|---|
| Список обращений пользователя А | сделано (по тесту) | `i/isolation/tickets-direct.test.ts:15` |
| Обращение Б по номеру | сделано (по тесту) | `i/tickets-read.test.ts:76` |
| Личное обращение коллеги | сделано (по тесту) | `i/isolation/tickets-direct.test.ts:15`, `i/tickets-read.test.ts:76,163` |
| Администратор А и личное коллеги | сделано (по тесту) | `i/isolation/tickets-direct.test.ts:26` |
| Сообщения без внутренних заметок | сделано (по тесту) | `i/isolation/tickets-direct.test.ts:32` |
| Сообщение в обращение Б | сделано (по тесту) | `i/isolation/tickets-direct.test.ts:53` |
| Подставленная организация Б | сделано (по тесту) | `i/isolation/tickets-direct.test.ts:53,199`, `i/isolation/identity-service.test.ts:29` |
| Вложение из обращения Б | сделано (по тесту) | `i/attachments-download.test.ts:31,100` |
| Поиск текста из обращения Б | сделано (по тесту) | `i/search-client.test.ts:62,66` |
| Подсказка по тексту обращения Б | сделано (по тесту) | `i/hdk-suggest.test.ts:92` |
| Идея Б на модерации | сделано (по тесту) | `i/isolation/ideas-direct.test.ts:13` |
| Кто голосовал за идею | сделано (по тесту) | `i/isolation/ideas-direct.test.ts:52` |
| Запрос без актора | сделано (по тесту) | `i/isolation/registry.test.ts:91`, `i/rls-base.test.ts:38,44` |
| RLS включён и принудителен у каждой таблицы | сделано | `i/rls-base.test.ts:9-17` (строка 13 читает `relrowsecurity and relforcerowsecurity`), `i/isolation/registry.test.ts:67` |
| Письмо о новом ответе без заметок | сделано (по тесту) | `i/ticket-notify.test.ts:68`, `u/hdn-mail-render.test.ts:106` |
| Токен виджета А с номером Б | сделано (по тесту) | `i/embed-tickets.test.ts:47` |
| Ответ помощника при похожем обращении Б | сделано (по тесту) | `i/hda-first-line.test.ts:80,98` |
| Сообщение по известной проблеме | сделано (по тесту) | `i/hdp-broadcasts.test.ts:58,264`, `i/hdp-client.test.ts:99` |
| Известная проблема без признака показа | сделано (по тесту) | `i/hdp-problems-access.test.ts:28,39` |
| Кандидат, предложения разбора, теги | сделано (по тесту) | `i/hda-triage.test.ts:112`, `i/tags.test.ts:92` |
| Тело исходящего вебхука | сделано (по тесту) | `i/webhooks.test.ts:131` |
| MCP отдаёт обращение обезличенным | сделано (по тесту) | `i/hda-agent-read-tools.test.ts:48` |
| Агент и организация с выключенной AI-обработкой | сделано (по тесту) | `i/hda-agent-read-tools.test.ts:120` |
| Инструмент вне перечня токена | сделано | `i/hda-mcp-server.test.ts:98-103` (отказ, журнал вызовов, аудит) |
| Знания из кода и заметка AI-сотрудника клиенту | сделано (по тесту) | `i/hda-code-access.test.ts:38` |
| Письмо с неизвестного адреса | сделано (по тесту) | `i/email-new-ticket.test.ts:64` |

### 7. Раздел 18.12. Безопасность этапа 2 и строки K-I

| Пункт ТЗ | Состояние | Где в коде | Тест | Замечание |
|---|---|---|---|---|
| K-T1 закрытая статья видна посетителю | сделано (по тесту) | политики `hdk_published` | `i/kb-public-actor.test.ts:70,81`, `i/kb-reader-matrix.test.ts` | |
| K-T2 обходные пути | сделано (по тесту) | `src/modules/hdk/api/public.ts` | `i/kb-leak-paths.test.ts:91,118,133` (реестр путей: каждая функция чтения обязана иметь строку) | |
| K-T3 вложенное: блок, изображение, перенаправление | сделано (по тесту) | модуль hdk | `i/kb-nested-leaks.test.ts:35,67,95`, `i/kb-addresses.test.ts:107` | |
| K-T4 утечка через кеш | сделано | `src/proxy.ts` (cookie удаляется для открытой зоны), `src/security/csp.ts` (edgeCacheOverride, staticHeaderRules), `scripts/checks/forbidden-apis.mjs` (public-actor) | `e/kb-cache.spec.ts:61,78,95,172`, `u/proxy-public-cookies.test.ts:22,34` | В `src/app/[locale]/(public)` чтения сессии, cookies и headers нет (grep пуст); импорты только из `hdk/api/public` и `hdc/api/public` |
| K-T5 скрипт в тексте статьи | сделано (по тесту) | `src/modules/hdk/doc-schema.ts` | `u/hdk-doc-schema.test.ts:27,53,63,64`, `u/doc-view.test.tsx:80` | Тест вставки из Word по названию не нашёл |
| K-T6 SSRF: импорт, проверка ссылок, видео | частично | `src/modules/hdk/transfer/source-fetch.ts` (только https, домен из `kb.allowed_domains` на каждом шаге переадресации, защищённый fetch), `src/modules/hdk/api/imports.ts:123-131` | `i/kb-link-check.test.ts:60,252`, `u/hdk-video.test.ts` | Мера импорта в коде есть, отрицательного теста "домен вне списка не запрашивается при импорте" не нашёл |
| K-T7 вредные указания в тексте и вопросе | сделано (по тесту) | клиент модели без инструментов | `u/hda-anthropic.test.ts:157`, `tests/eval/kb-answers.test.ts`, `i/kb-answer.test.ts:181` | |
| K-T8 злоупотребление публичным ответом | сделано на заглушке | `src/modules/hdk/api/answer.ts:74-76` (5 за 10 минут и 30 в сутки с адреса) | `i/kb-answer-public.test.ts:66,82,90,107,130` | Нагрузочного теста, названного в ТЗ, не нашёл. Числа в ТЗ не заданы |
| K-T9 спам в комментариях | сделано (по тесту) | `src/modules/hdk/api/comments.ts`, `src/ui/reader/comment-text.ts` (nofollow) | `i/kb-comments.test.ts:54,118,145,224` | |
| K-T10 скриншот с данными клиента | сделано (по тесту) | каталог `src/modules/hdk/ocr` | `i/kb-ocr.test.ts:94,123,175,220` | |
| K-T11 опасная инструкция через помощника | сделано (по тесту) | `src/modules/hda/first-line/run.ts` | `i/hda-first-line.test.ts:176` | |
| K-T12 захват учётной записи автора | частично | `src/modules/hdk/api/versions.ts:90` (rollbackVersion) | `i/kb-versions.test.ts`, `i/kb-publish-flow.test.ts`, `i/isolation/staff-roles.test.ts:361` | Код и тесты отката есть. "Сценарий отката в инструкции": в `docs/guides/staff.ru.md` на HEAD описания отката статьи не нашёл |
| K-T13 экспорт для чтения закрытого | сделано | `src/modules/hdk/api/export-jobs.ts:82` (`interval '24 hours'`) | `i/kb-exports.test.ts:11`, `i/kb-export-processing.test.ts:51`, `i/kb-export-link-rights.test.ts:9` | Сутки совпадают |
| K-T14 браузер экспорта | сделано | `compose.export.yaml` (сеть `internal: true`, `read_only`, `cap_drop: ALL`, пределы памяти, CPU, pids) | `u/kb-export-pdf.test.ts:101` | |

Строки K-I1...K-I16: у каждой есть тест с меткой в названии. Состояние всех 16: **сделано (по тесту)**.

| № | Тест |
|---|---|
| K-I1, K-I2 | `i/kb-public-actor.test.ts:70,81` |
| K-I3 | `i/isolation/staff-roles.test.ts:395,429`, `i/kb-staff-notes.test.ts:142` |
| K-I4 | `i/isolation/staff-roles.test.ts:282,456` |
| K-I5 | `i/isolation/staff-roles.test.ts:361` |
| K-I6 | `i/isolation/staff-roles.test.ts:382` |
| K-I7 | `i/kb-search-isolation.test.ts:88` |
| K-I8 | `i/kb-answer.test.ts:181` |
| K-I9 | `i/kb-export-processing.test.ts:51` |
| K-I10 | `i/kb-discovery.test.ts:25`, `i/kb-feed.test.ts` |
| K-I11 | `i/kb-nested-leaks.test.ts:35` |
| K-I12 | `i/kb-comments.test.ts:54` |
| K-I13 | `i/hda-agent-kb-tools.test.ts:125`, `u/hda-agent-catalog.test.ts:56` |
| K-I14 | `i/kb-addresses.test.ts:107`, `e/kb-sk8.spec.ts:72` |
| K-I15 | `i/kb-publish-flow.test.ts:96` |
| K-I16 | `e/kb-public.spec.ts:71` (только браузерный тест) |

### 8. Раздел 19.17. Безопасность этапа 3

| Пункт ТЗ | Состояние | Где в коде | Тест | Замечание |
|---|---|---|---|---|
| C-T1 поддельный вебхук | сделано на заглушке | `src/modules/hdh/core/webhook.ts`, `src/modules/hdh/core/pbx-webhook.ts` | `i/channels-intake.test.ts:27`, `i/telegram-channel.test.ts:62`, `i/whatsapp-channel.test.ts:26`, `i/telephony.test.ts:57` | |
| C-T2 повтор события | сделано | `src/modules/hdh/pref.ts:66` (`STALE_EVENT_MS` = 24 часа) | `i/channels-intake.test.ts:44,59`, `i/whatsapp-channel.test.ts:41` | Сутки совпадают |
| C-T3 чужая привязка Telegram | сделано | `src/modules/hdu/core/telegram.ts:20` (10 минут) | `i/telegram-link.test.ts:36,80,95,110` | 10 минут совпадают |
| C-T4 номер телефона как личность | сделано (по тесту) | модуль hdh | `i/channels-intake.test.ts:145,166`, `i/telegram-forward.test.ts:57`, `i/site-chat.test.ts:278` | |
| C-T5 группа не той организации | сделано (по тесту) | `src/modules/hdh/api/groups.ts:44`, `src/modules/hdh/core/groups.ts:69` | `i/telegram-groups.test.ts:90` | |
| C-T6 чужие обращения в группе | сделано (по тесту) | `src/modules/hdh/core/outgoing.ts` | `i/telegram-groups.test.ts:181` | |
| C-T7 чужая переписка группы | сделано | `src/modules/hdh/pref.ts:68` (`INBOUND_KEEP_DAYS = 30`) | `i/channels-intake.test.ts:221` | 30 дней совпадают |
| C-T8 вредные указания | сделано (по тесту) | клиент модели без инструментов | `u/hda-anthropic.test.ts:157`, `tests/eval/ai.test.ts` | |
| C-T9 поток сообщений | сделано на заглушке | `src/modules/hdc/pref.ts:543-551` (30 в минуту на отправителя, 30 в минуту в чат, 3 сессии в час с адреса, 10 обращений в час) | `i/channels-intake.test.ts:205`, `i/site-chat.test.ts:71,123,190` | Нагрузочного теста, названного в ТЗ, не нашёл. Числа в ТЗ не заданы |
| C-T10 расходы на WhatsApp и AI | сделано на заглушке | модуль hdh (учёт `hdh_channel_usage`) | `i/whatsapp-spend.test.ts:27,53,68`, `i/whatsapp-channel.test.ts:208`, `i/hda-limits.test.ts:113` | |
| C-T11 утечка записи разговора | перенесено | `src/modules/hdh/pbx-events.ts:6` (поле `download_url` не берётся) | нет | Записи, прослушивание и аудит прослушиваний отнесены к вехе C7: `docs/archive/plans/C6.md:9` |
| C-T12 чужие события в потоке | сделано | `src/modules/hdc/realtime/stream.ts:11` (`RECHECK_MS = 60_000`) | `i/live-stream.test.ts:78,101,134` | Минута совпадает |
| C-T13 исчерпание соединений | сделано | `src/modules/hdc/realtime/hub.ts:26-27` (3 на пользователя, 1000 на процесс), `stream.ts:12` (15 минут) | `i/live-stream.test.ts:124`, `i/live-load.test.ts:19` | |
| C-T14 посетитель читает чужой чат | сделано (по тесту) | `src/modules/hdh/api/visitor.ts` | `i/site-chat.test.ts:99,152,256` | |
| C-T15 выдача себя за поддержку в группе | частично | подпись "Поддержка Smartup" в `messages/ru.json:7474` | | Памятки клиентам в `docs/guides/client.*.md` на HEAD не нашёл |
| C-T16 утечка токена бота или ключа АТС | частично | `docs/runbooks/incident.md` раздел 3 (Telegram, WhatsApp) | | Строки про ключ АТС (OnlinePBX) в `incident.md` на HEAD нет. Раздел "Замена секретов канала" есть в незакоммиченном `docs/runbooks/channel-down.md`. Учебная замена на staging: вне кода |
| C-T17 вредный файл из мессенджера | сделано на заглушке | общий карантин | `i/channels-intake.test.ts:181`, `i/telegram-dialog.test.ts:235` | |
| ПДн: новые получатели в политике до запуска канала | частично | `docs/legal/privacy-draft.ru.md` | | В черновике на HEAD Telegram назван только как уведомления и вход; Meta, WhatsApp, OnlinePBX и сервис расшифровки не названы |
| ПДн: в Claude уходят сообщения каналов по правилам обращения | сделано (по тесту) | `src/modules/hda/assemble.ts` | `i/telegram-dialog.test.ts:192` | Отдельно для сообщений каналов состав запроса не сверял |
| ПДн: не уходят звук, телефоны, идентификаторы Telegram | сделано (по тесту) | `src/modules/hda/assemble.ts` | `u/hda-assemble.test.ts:13,24` | |
| ПДн: отвязка удаляет идентификатор | сделано (по тесту) | `hdu_contact_identities` (удаляет только hub_auth) | `i/isolation/identity-direct.test.ts:342-343`, `i/isolation/tables.ts:393` | |

Строки C-I1...C-I10 (19.20):

| № | Состояние | Тест | Замечание |
|---|---|---|---|
| C-I1 | сделано (по тесту) | `i/live-stream.test.ts:78,101`, `i/live-chat-api.test.ts:133` | |
| C-I2 | сделано (по тесту) | `i/site-chat.test.ts:152` | |
| C-I3 | сделано (по тесту) | `i/channels-intake.test.ts:145`, `i/telegram-forward.test.ts:57` | |
| C-I4 | сделано (по тесту) | `i/channels-intake.test.ts:131,166` | |
| C-I5 | частично | `i/isolation/tables.ts:365-381` (`hdh_threads`, `hdh_inbound`, `hdh_calls`: клиент "none") | Таблицы `call_transcripts` нет ни в схеме, ни в миграциях: расшифровки в C7 |
| C-I6 | сделано | `i/isolation/identity-direct.test.ts:328-330` | Метки C-I6 в тесте нет, проверка есть: свой видит одну строку, администратор организации ноль |
| C-I7 | сделано (по тесту) | `i/telegram-groups.test.ts:181,196` | |
| C-I8 | нет теста | каталог `src/modules/hda/pref.ts:269-292` | Инструмента расшифровки в каталоге нет; общий отказ вне перечня проверяет `i/hda-mcp-server.test.ts:98`. Отдельной строки C-I8 нет |
| C-I9 | сделано (по тесту) | `i/telegram-groups.test.ts:90` | |
| C-I10 | частично | `e/chat-c3.spec.ts:15` | Тест только ставит организации `is_ai_enabled = false` и идёт по сценарию чата. Прямого утверждения "модель не вызвана" для чата не нашёл; общий отказ до вызова проверяет `i/hda-ai.test.ts:69` |

### 9. CLAUDE.md: выборочная проверка

| Правило | Состояние | Как проверил |
|---|---|---|
| База только через withActor | сделано | grep по `src` вне `src/db`: `getAppDb`, `getAppPool`, `new Pool`, `new Client` не вызываются. Единственный вызов `getAuthPool()` в `src/modules/hdu/auth/instance.ts:43` (библиотека входа, разрешённое исключение). `pg-boss` в `src/modules/hdc/jobs.ts:135` подключается своей строкой `DATABASE_URL_APP` к схеме `pgboss` (очередь задач, не данные предметной области) |
| withIdentity только для идентичности | сделано | вызовы только в `src/modules/hdu/api` (4 файла) и `src/modules/hdu/core` (21 файл) |
| Идентификатор организации или пользователя не из запроса | сделано | grep `formData.get('orgId'|'userId')`: только экраны сотрудника `agent/organizations/[orgId]/actions.ts` и `agent/settings/staff/actions.ts`, где это объект действия, а не актор; значение проходит `z.uuid()` |
| Нет `use cache`, `unstable_cache` | сделано | grep пуст; правило в `scripts/checks/forbidden-apis.mjs` |
| В `(public)` нет чтения сессии и актора, кроме public | сделано | grep по `src/app/[locale]/(public)` пуст; `src/proxy.ts` удаляет cookie для открытой зоны; правило public-actor в `forbidden-apis.mjs` |
| Текст статьи клиенту только из kb_published | сделано | grep `hdk_article_versions` и `articleVersions` в `(public)`, `(portal)`, `api/embed`, `hdk/api/public.ts`, `hdk/api/widget-help.ts` пуст; `i/kb-leak-paths.test.ts:133` |
| У AI-помощника нет инструментов | сделано | `u/hda-anthropic.test.ts:157-175` |
| У MCP нет инструментов, меняющих обращение или видимых клиенту | сделано | `src/modules/hda/pref.ts:269-292`: запись только заметка, черновики, сводка, каталог кода; `u/hda-agent-catalog.test.ts:56` |
| Новая таблица: RLS и строка изоляции | сделано | `i/isolation/registry.test.ts:67`, `i/rls-base.test.ts:9` |
| Аудит в той же транзакции | сделано (по тесту) | `i/audit.test.ts:83`, `i/hda-agent-tokens.test.ts:105` |

---

### Расхождения (по убыванию важности)

**1. Сроки хранения данных клиентов не исполняются.**
ТЗ 14.6: "вложения 1 год после закрытия обращения" и "3 года после его окончания".
В коде: задача `retention.client_data` выключена по умолчанию (`src/modules/hdt/api/retention.ts:13-15,26`), удаление обращений не написано вовсе (строки 22-24, решение 0162).
Чем грозит: персональные данные хранятся дольше срока, названного в политике.
Что сделать: получить ответ юриста, включить настройку, запланировать политики удаления обращений.

**2. Политика обработки данных не дополнена получателями этапа 3.**
ТЗ 19.17: "Политика обработки и сроки хранения дополняются до запуска каждого канала".
В `docs/legal/privacy-draft.ru.md` на HEAD нет Meta, WhatsApp, OnlinePBX и сервиса расшифровки; `content/legal/` пуст.
Чем грозит: условие запуска канала 19.20 не выполнено, запуск WhatsApp и телефонии без него нарушит ТЗ.
Что сделать: дополнить черновики, отдать юристу, опубликовать до запуска.

**3. Записи разговоров и расшифровки: меры C-T11 и часть C-I5, C-I8 отсутствуют.**
ТЗ: "Запись остаётся в АТС, короткая ссылка, только сотрудники, аудит прослушиваний".
В коде записей нет (`src/modules/hdh/pbx-events.ts:6`), таблицы `call_transcripts` нет, строки изоляции для неё нет. Перенесено в C7 (`docs/archive/plans/C6.md:9`).
Чем грозит: ничем, пока записи выключены; при включении без этих мер открывается утечка.
Что сделать: в C7 добавить таблицу со строкой в `tests/integration/isolation/tables.ts`, тест прав и явную строку C-I8.

**4. Замена ключа АТС не описана в закоммиченной инструкции.**
ТЗ C-T16: "порядок замены описан в инструкции, проверка после замены".
В `docs/runbooks/incident.md` на HEAD есть Telegram и WhatsApp, ключа OnlinePBX нет. Нужный раздел лежит в незакоммиченном `docs/runbooks/channel-down.md`.
Что сделать: закоммитить runbook и добавить строку АТС в таблицу секретов `incident.md`.

**5. Нет памятки клиентам о том, что поддержка в группе пишет только от бота.**
ТЗ C-T15: "Памятка клиентам".
Подпись бота есть (`messages/ru.json:7474`), текста для клиентов в `docs/guides/client.*.md` нет.
Что сделать: добавить абзац в инструкцию клиента и в сообщение бота при привязке группы.

**6. POST /api/kb/answer по сессии кабинета не сверяет Origin.**
ТЗ 14.3: "проверка заголовка Origin для изменяющих запросов".
`src/modules/hdk/api/answer-http.ts:89-108` проверяет только `content-type: application/json`; остальные обработчики с сессией (чат, загрузки, выгрузки) зовут `isSameOriginJson`.
Чем грозит: мало чем: кука `SameSite=Lax`, а чужая страница не отправит JSON без предварительного запроса CORS. Это несовпадение с текстом ТЗ и с общим приёмом кода; запрос тратит бюджет AI.
Что сделать: заменить проверку типа на `isSameOriginJson` для зоны кабинета.

**7. C-I10 без прямого теста.**
ТЗ: "Модель не вызывается, чат сразу у сотрудников".
`tests/e2e/chat-c3.spec.ts` только выключает AI у организации в подготовке. Утверждения о числе вызовов модели для чата нет.
Что сделать: интеграционный тест с заглушкой модели и счётчиком вызовов.

**8. Импорт по адресам: нет отрицательного теста (K-T6).**
ТЗ: "Импорт только с разрешённых доменов".
Мера есть (`src/modules/hdk/transfer/source-fetch.ts`), теста "домен вне списка и переадресация на него не запрашиваются" не нашёл.

**9. Предел 60 ответов в час без теста.**
ТЗ 14.5 (версия 1.2): "ответы 60 в час на пользователя". Код: `src/modules/hdt/api.ts:538`. Теста нет.

**10. Очистка журнала аудита без теста, и ТЗ противоречит себе.**
ТЗ 14.6 в одном абзаце: "старше 3 лет удаляет ночная очистка" и "Журнал аудита пока не чистится".
Код чистит (`src/modules/hdc/audit.ts:211`, `src/worker/main.ts:589`), теста `cleanupAudit` нет.
Что сделать: убрать из ТЗ устаревшую фразу, добавить тест границы 3 года.

**11. Сценарий отката статьи отсутствует в инструкции сотрудника (K-T12).**
ТЗ: "Сценарий отката в инструкции". Код и тесты отката есть, в `docs/guides/staff.ru.md` описания нет.

**12. Нагрузочные тесты и скан ZAP, названные в ТЗ, не найдены.**
ТЗ K-T8, C-T9: "Нагрузочный тест"; 15.1: "базовый скан OWASP ZAP на staging".
Есть функциональные тесты пределов и `tests/integration/live-load.test.ts` для потоков. ZAP упомянут только в `docs/security/asvs.md` как проверка на сервере.

**13. Автопроверка server-only уже, чем правило.**
ТЗ T14: "модули с секретами помечены server-only".
`scripts/checks/server-only.mjs` смотрит только `src/modules/*/api.ts` и `core.ts`, а код живёт в `api/*.ts` и `core/*.ts`. Сейчас нарушений нет (сверил вручную), но новый файл с секретом проверка не поймает.

**14. "Меня это тоже затронуло": форма предела иная.**
ТЗ: "1 на проблему на пользователя". Код: счётчик 1 за 10 секунд (`src/modules/hdp/api/client.ts:151`), а единственность даёт поиск уже созданного обращения. Поведение совпадает с ТЗ, запись в ТЗ и комментарий в коде расходятся по форме.

---

### Итоговые числа

Всего оценённых пунктов: 219 (16 строк K-I посчитаны по одной).

| Состояние | Пунктов |
|---|---|
| сделано (код и тест открыты) | 78 |
| сделано (по тесту) | 113 |
| сделано на заглушке | 7 |
| частично | 9 |
| перенесено | 2 |
| нет теста | 3 |
| нет | 0 |
| вне кода | 7 |

"Частично": CSRF Origin (14.3), вложения 1 год (14.6), K-T6, K-T12, C-T15, C-T16, политика этапа 3 (19.17), C-I5, C-I10.
"Нет теста": ответы 60 в час (14.5), очистка журнала аудита (14.6), C-I8.
"Перенесено": удаление обращений по сроку (решение 0162), C-T11 (веха C7).

### Что не смог проверить

- Тесты не запускал: зелёные ли они, не знаю.
- У 113 пунктов "сделано (по тесту)" читал название теста и место кода, но не тела.
- Настройки вне репозитория: пределы Cloudflare, защита ветки main, staging, проигрывание `incident.md`, учебная замена секретов, ежемесячная проверка восстановления, настройка Hermes.
- Перечень "что уходит в Claude API" (14.3) построчно с кодом сборки запроса не сверял; `src/modules/hda/*` частично изменён в рабочей копии чужой работой.
- "Zod на каждой точке входа" проверил выборочно, не перебором.
- Запись в аудит выданной сотруднику ссылки на файл и найденного заражённого файла по названиям тестов не подтвердил.
- Тест вставки из Word (K-T5) и модульные тесты пределов шаблона сигнатуры (T29) не нашёл по названиям, глубже не искал.

## Экраны (разделы 8, 12.1, 18, 19.14)

Дата: 08.12.2026. Коммит HEAD `93f7081e`. Только чтение кода, тесты и стенд не запускались.

**Как проверял.** Разделы ТЗ прочитаны целиком (8.3-8.8, 8.11-8.13, 12.1, 18.9, 19.14). Из каждого макета выписаны блоки и действия, наличие проверено по файлам страниц `src/app`, компонентам `src/ui` и строкам `messages/ru.json` версии HEAD. Каталоги `src/app` и `src/ui` в рабочей копии совпадают с HEAD (незакоммиченные правки их не затрагивают). Наличие теста проверено по упоминанию адреса или кода требования в `tests/`; сами тесты не запускались, поэтому "сделано" означает "код и тест есть", а не "тест зелёный".

**Состояния.** "сделано": экран и элементы макета есть, есть браузерный или компонентный тест. "частично": перечислено, чего нет. "отличается": сделано иначе, указано решение. "нет теста": экран или поведение есть, браузерного теста нет (есть только интеграционный или модульный). "в работе (C7)". Пути в таблицах даны от `src/app/[locale]/`, если не начинаются с `src/` или `tests/`.

---

### 1. Таблицы

#### 8.3 Экраны клиента

| Экран или требование | Адрес или файл | Состояние | Тест | Чего не хватает или чем отличается |
|---|---|---|---|---|
| Главная | `(portal)/page.tsx` | частично | `tests/e2e/client-shell.spec.ts` | Нет поля "Опишите проблему или вопрос..." под заголовком "Чем помочь?": комментарий в файле обещает его "с подсказками решений (M5)", поля нет, решения не нашёл. Нет приветствия Теза (8.13). Есть: две кнопки, "Мои обращения" со ссылкой "Все", "Идея месяца", подсказки первого входа, ссылки на проблемы, объявления, справку и чат, нижнее меню |
| Новое обращение с подсказкой | `(portal)/tickets/new/NewTicketForm.tsx`, `Suggestions.tsx` | частично | `tests/e2e/new-ticket-form.spec.ts`, `tests/e2e/solutions-suggest.spec.ts` | Нет строки "Контекст приложен автоматически: ..." (контекст передаётся скрытым полем только при переходе из виджета). Остальное по макету: задержка 400 мс, "Точное совпадение по ошибке", "Встречалось у N клиентов", "Не помогло", тип, модуль, влияние, видимость, файл, кнопка. Открытые находки аудита 06.12: К3, К4 |
| Страница решения | `(portal)/help/a/[ref]/page.tsx` | сделано | `tests/e2e/kb-help.spec.ts`, `tests/e2e/solutions-publish.spec.ts` | Блок "Это помогло?" сделан общим компонентом `src/ui/reader/FeedbackForm.tsx` |
| Список обращений (лента карточек) | `(portal)/tickets/page.tsx`, `TicketList.tsx` | сделано | `tests/e2e/tickets.spec.ts` | Открыта находка К6 (пустой фильтр без "Сбросить") |
| Страница обращения | `(portal)/tickets/[number]/page.tsx` | сделано | `tests/e2e/tickets.spec.ts` | Номер с копированием, статус, тип, "Ответим до", лента, события статуса, поле ответа и файл. Открыты К5, К7 |
| Биржа идей | `(portal)/ideas/page.tsx` | сделано | `tests/e2e/ideas-board.spec.ts`, `tests/e2e/ideas-scenario.spec.ts` | Вкладки, модуль, отсчёт отбора, голос, метки "Вы проголосовали" и "Выбрана в ..." |
| Панель виджета в Smartup | `(embed)/embed/report/page.tsx`, `src/ui/widget/ReportView.tsx` | сделано | `tests/e2e/widget-report.spec.ts`, `tests/e2e/widget-host.spec.ts` | Проверено на ложной странице хозяина. Ширина 400 px и полный экран на телефоне задаются загрузчиком `public/widget/v1/hub-widget.js`: по коду не сверял |

#### 8.4 Экраны агента

| Экран или требование | Адрес или файл | Состояние | Тест | Чего не хватает или чем отличается |
|---|---|---|---|---|
| Очередь | `(agent)/agent/queues/page.tsx`, `QueueNav.tsx` | сделано | `tests/e2e/agent.spec.ts` | Список очередей со счётчиками, поиск, таблица (номер, тема, клиент, приоритет, срок, исполнитель). Разделы вынесены в верхнюю панель (8.11). См. UX-S-13 ниже |
| Обращение у агента | `(agent)/agent/tickets/[number]/page.tsx`, `Composer.tsx`, `Timeline.tsx` | сделано | `tests/e2e/agent.spec.ts` | Заметка красит поле (`bg-warning-bg`), вкладки ответа и заметки, шаблон, файл, статус, передача в разработку; справа клиент (ИНН, сервер, категория), сроки, контекст, похожие, разработка. Порядок колонки исправлен, решение 0291. Открыта Р-5 (семь форм в блоке "Действия") |

#### 8.5 Состояния экранов

| Экран или требование | Адрес или файл | Состояние | Тест | Чего не хватает или чем отличается |
|---|---|---|---|---|
| Загрузка (скелетон) | `(portal)/org/loading.tsx`, `(agent)/agent/metrics/MetricsSkeleton.tsx`, `src/ui/components/skeleton.tsx` | частично | нет | `loading.tsx` один на весь проект (`/org`). Заготовки внутри страницы: показатели, боковые блоки обращения сотрудника, поиск справки. У главной клиента, списка и страницы обращения, идей, списков рабочего места скелетона нет. Для очередей, обращения сотрудника и организации это принято (ТЗ 8.5 уточнение 1.3, решения 0164 п.5, 0291); для экранов клиента решения нет |
| Пусто | `src/ui/components/EmptyState.tsx` | сделано | `tests/e2e/showcase.visual.spec.ts`, `tests/e2e/client-shell.spec.ts` | Компонент используется в 47 файлах. Действие в пустом состоянии есть не везде (К6) |
| Ошибка | `(portal)/error.tsx`, `(agent)/agent/error.tsx`, `(auth)/error.tsx`, `(gate)/error.tsx`, `(public)/error.tsx`, `(public)/kb/error.tsx`, `src/app/global-error.tsx`, `src/ui/errors/ErrorScreen.tsx` | сделано | `tests/e2e/error-screen.spec.ts` | У группы `(embed)` своего `error.tsx` нет, действует общий `src/app/[locale]/error.tsx` |
| Нет доступа, "не найдено" | `(portal)/not-found.tsx`, `(agent)/agent/not-found.tsx`, `(public)/kb/not-found.tsx`, `src/ui/errors/NotFoundScreen.tsx` | сделано | `tests/e2e/not-found.spec.ts`, `tests/e2e/portal-access.spec.ts` | `notFound()` вызывают 53 файла страниц |
| Нет сети | `src/ui/drafts.ts`, `src/ui/widget/session.tsx` | частично | `tests/unit/drafts.test.ts` | В виджете есть состояние `offline` и текст "Нет связи. Текст сохранён...". В редакторе решений есть свой текст. В формах кабинета клиента текст сохраняется черновиком, но сообщения "нет сети" и предложения повторить нет |

#### 8.6 Удобство клиента

| Экран или требование | Адрес или файл | Состояние | Тест | Чего не хватает или чем отличается |
|---|---|---|---|---|
| UX-C-01 три экрана, одна главная кнопка | `(portal)/page.tsx` | сделано | `tests/e2e/client-shell.spec.ts` | "Одна главная кнопка на экране" машинно не проверяется |
| UX-C-02 черновик на устройстве | `src/ui/drafts.ts` | сделано | `tests/unit/drafts.test.ts`, `tests/e2e/tickets.spec.ts` | |
| UX-C-03 скриншот: вставка, перетаскивание, ход, удаление | `src/ui/components/file-picker.tsx` | сделано | `tests/e2e/tickets.spec.ts` | Камера и галерея на телефоне по коду не проверяются |
| UX-C-04 "чего ждать" под формой | `(portal)/tickets/new/page.tsx` | частично | `tests/e2e/ai-first-line.spec.ts` | Текст вне рабочего времени не меняется: строка `client.tickets.new.hours` одна, часы вписаны в перевод. Решение 0088 п.4 прямо говорит "не сделано" |
| UX-C-05 линейка состояния и чей ход | `(portal)/tickets/[number]/StatusLine.tsx` | сделано | `tests/e2e/tickets.spec.ts` | |
| UX-C-06 ссылка из письма, другая организация | `(portal)/tickets/[number]/page.tsx`, `(auth)/login/page.tsx` | сделано | `tests/e2e/tickets.spec.ts` | Решение 0026 |
| UX-C-07 оценка из письма в два нажатия | `(auth)/rate/page.tsx` | сделано | `tests/e2e/tickets.spec.ts` | Причина при оценке 1-3 обязательна |
| UX-C-08 язык одним нажатием | `src/ui/LanguageSwitcher.tsx` | сделано | `tests/e2e/locales.spec.ts` | |
| UX-C-09 модуль с поиском и недавними | `(portal)/tickets/new/ModulePicker.tsx` | сделано | `tests/e2e/new-ticket-form.spec.ts` | |
| UX-C-10 ошибка рядом с полем | `src/ui/components/FormError.tsx` | сделано | `tests/e2e/new-ticket-form.spec.ts`, `tests/e2e/ideas-submit.spec.ts` | |
| UX-C-11 копирование номера | `src/ui/components/copy-button.tsx` | сделано | `tests/e2e/tickets.spec.ts` | Отдельной кнопки "Поделиться ссылкой" нет, делятся адресом страницы |
| UX-C-12 масштаб 200% | экраны кабинета | сделано | `tests/e2e/tickets.spec.ts`, `tests/e2e/ideas-submit.spec.ts` | Итог виден только глазами |
| UX-C-13 нет внутренних слов | `scripts/checks/messages.mjs` | сделано | `tests/unit/checks/messages.test.ts` | |
| UX-C-14 три подсказки первого входа | `(portal)/page.tsx` | нет теста | `tests/integration/hints.test.ts` | Браузерного теста нет, есть интеграционный |
| UX-C-15 "Нужен сотрудник" под ответом AI | `(portal)/tickets/[number]/AiMessage.tsx` | сделано | `tests/e2e/ai-first-line.spec.ts` | |
| UX-C-16 скорость на 4G | вся зона клиента | сделано | `tests/e2e/lighthouse.spec.ts`, `tests/e2e/interaction-latency.spec.ts`, `tests/e2e/budget.spec.ts` | Решения 0197, 0198, 0260. Сами числа чтением не проверяются |
| Макет "Ответ AI-помощника в обращении" | `(portal)/tickets/[number]/AiMessage.tsx`, `AiThinking.tsx` | сделано | `tests/e2e/ai-first-line.spec.ts` | Знак Теза, подпись, "Открыть решение полностью", подпись "подготовлен AI", три кнопки |
| Макет "Известная проблема в виджете" | `src/ui/widget/ReportView.tsx`, `src/ui/components/KnownProblemBanner.tsx` | сделано | `tests/e2e/known-problem-client.spec.ts`, `tests/e2e/widget-report.spec.ts` | "Меня это тоже затронуло", обходной путь, "У меня другая проблема" |

#### 8.7 Удобство агента

| Экран или требование | Адрес или файл | Состояние | Тест | Чего не хватает или чем отличается |
|---|---|---|---|---|
| UX-A-01 список и обращение рядом с 1440 px | `(agent)/agent/queues/QueuePreview.tsx` | сделано | `tests/e2e/agent.spec.ts` | Решение 0031 |
| UX-A-02 палитра команд | `src/ui/agent/CommandPalette.tsx` | сделано | `tests/e2e/agent.spec.ts` | По аудиту 06.12 (Р-6, открыта) палитра знает не все разделы и не открывается мышью; не перепроверял |
| UX-A-03 горячие клавиши | `src/ui/hotkeys/registry.ts`, `src/ui/agent/ShortcutsHelp.tsx` | сделано | `tests/unit/hotkeys.test.ts`, `tests/e2e/agent.spec.ts` | |
| UX-A-04 "Отправить и к следующему" | `(agent)/agent/tickets/[number]/Composer.tsx` | сделано | `tests/e2e/agent.spec.ts`, `tests/integration/agent-queues.test.ts` | |
| UX-A-05 "/" шаблоны, "@" упоминания | `(agent)/agent/tickets/[number]/TemplatePicker.tsx` | сделано | `tests/unit/template-picker.test.ts`, `tests/unit/mentions.test.ts` | |
| UX-A-06 кто открыл, кто печатает, что изменилось | `(agent)/agent/tickets/[number]/PresenceBar.tsx`, `ChangedWarning.tsx` | сделано | `tests/integration/stale-actions.test.ts`, `tests/e2e/agent.spec.ts` | |
| UX-A-07 черновик ответа на сервере | `(agent)/agent/tickets/[number]/Composer.tsx` | нет теста | `tests/integration/agent-messages.test.ts` | Только интеграционный тест |
| UX-A-08 срок текстом и цветом | `src/ui/agent/SlaBadge.tsx` | сделано | `tests/unit/sla-badge.test.tsx` | Решение 0281. Открыта С10 |
| UX-A-09 сохранённые фильтры и сортировка | `(agent)/agent/queues/page.tsx` | частично | `tests/integration/agent-queues.test.ts` | Отбор только по очереди, тексту и тегу; по приоритету, исполнителю, статусу, организации, каналу отбора нет (Р-9, открыта) |
| UX-A-10 массовые действия | `(agent)/agent/queues/BulkBar.tsx` | сделано | `tests/e2e/agent.spec.ts`, `tests/integration/merge.test.ts` | "Закрыть как дубль" для многих без подтверждения (Р-9) |
| UX-A-11 "Отложить" | `(agent)/agent/tickets/[number]/TicketControls.tsx` | сделано | `tests/unit/snooze.test.ts`, `tests/e2e/agent.spec.ts` | Решение 0039 |
| UX-A-12 блок AI | `(agent)/agent/tickets/[number]/AiBlock.tsx` | сделано | `tests/e2e/ai-first-line.spec.ts` | |
| UX-A-13 решение в ответ одним нажатием | `(agent)/agent/tickets/[number]/RelatedSolutions.tsx`, `InsertSolutionLink.tsx` | частично | нет | Вставляется только адрес статьи, без краткого текста (Р-14, открыта с 28.11) |
| UX-A-14 просмотр картинок и PDF | `(agent)/agent/tickets/[number]/Timeline.tsx` | нет теста | `tests/integration/agent-ticket.test.ts` | Только интеграционный тест |
| UX-A-15 что изменилось с прошлого визита | `(agent)/agent/tickets/[number]/SeenMark.tsx` | нет теста | `tests/integration/agent-ticket.test.ts` | Только интеграционный тест |
| UX-A-16 макросы | `(agent)/agent/settings/macros/MacroEditor.tsx`, `(agent)/agent/tickets/[number]/MacroMenu.tsx` | сделано | `tests/e2e/macros.spec.ts` | |
| UX-A-17 цикл с клавиатуры | `src/ui/agent/AgentHotkeys.tsx` | сделано | `tests/e2e/agent.spec.ts` | |

#### 8.8 Удобство автора

| Экран или требование | Адрес или файл | Состояние | Тест | Чего не хватает или чем отличается |
|---|---|---|---|---|
| Макет "Редактор решения" | `(agent)/agent/solutions/[number]/SolutionWorkspace.tsx`, `src/ui/doc/editor/SolutionEditor.tsx` | сделано | `tests/e2e/solutions-editor.spec.ts` | |
| UX-W-01 форма из трёх блоков | `(agent)/agent/solutions/new/page.tsx` | сделано | `tests/e2e/solutions-editor.spec.ts` | |
| UX-W-02 шаги, перетаскивание | `src/ui/doc/editor/extensions.ts` | нет теста | `tests/unit/doc-editor-ids.test.ts` | Перетаскивание в браузере не проверяется |
| UX-W-03 разметка скриншота | `src/ui/doc/ScreenshotMarkup.tsx` | сделано | `tests/unit/doc-markup.test.ts`, `tests/e2e/solutions-editor.spec.ts` | |
| UX-W-04 автосохранение, история | `(agent)/agent/solutions/[number]/workspace/panels/History.tsx` | сделано | `tests/e2e/solutions-editor.spec.ts` | |
| UX-W-05 предпросмотр | `(agent)/agent/solutions/[number]/preview/page.tsx` | сделано | `tests/e2e/solutions-editor.spec.ts` | |
| UX-W-06 перевод рядом | `(agent)/agent/solutions/[number]/TranslationSideBySide.tsx` | сделано | `tests/e2e/solutions-ai.spec.ts`, `tests/e2e/kb-sk3.spec.ts` | Перевод на заглушке модели |
| UX-W-07 панель готовности | `(agent)/agent/solutions/[number]/workspace/SidePanel.tsx` | сделано | `tests/e2e/solutions-publish.spec.ts` | Часть пунктов только предупреждает (решения 0241, 0243) |
| UX-W-08 замечания AI | `(agent)/agent/solutions/[number]/workspace/panels/QualityPanel.tsx` | отличается | `tests/e2e/kb-quality.spec.ts`, `tests/unit/quality-panel.test.tsx` | Вместо замечаний модели проверки качества кодом, решение 0242 |
| UX-W-09 "Создать из обращения" | `(agent)/agent/tickets/[number]/SolutionBlock.tsx` | сделано | `tests/e2e/solutions-ai.spec.ts` | Черновик пишет заглушка модели |
| UX-W-10 "Мои задачи" | `(agent)/agent/kb/tasks/page.tsx` | сделано | `tests/e2e/kb-block-review.spec.ts`, `tests/e2e/kb-review.spec.ts` | Решения 0213, 0214 |
| UX-W-11 вставка из Word | `src/ui/doc/editor/word-paste.ts` | сделано | `tests/e2e/editor-trial.spec.ts` | |
| UX-W-12 шаблоны статей | `(agent)/agent/kb/templates/page.tsx` | сделано | `tests/e2e/kb-list.spec.ts` | |
| UX-W-13 команда "/" | `src/ui/doc/editor/SlashMenu.tsx` | сделано | `tests/e2e/kb-editor-blocks.spec.ts` | Решения 0201, 0219, 0220 |
| UX-W-14 замечания рецензента | `(agent)/agent/kb/review/[number]/CommentThread.tsx` | сделано | `tests/e2e/kb-review.spec.ts` | |
| UX-W-15 глоссарий | `src/ui/doc/editor/glossary-highlight.ts` | сделано | `tests/e2e/kb-glossary.spec.ts` | |
| UX-W-16 черновик поверх опубликованной | `(agent)/agent/solutions/[number]/workspace/actions/StartEdit.tsx` | сделано | `tests/e2e/kb-sk2.spec.ts` | |
| UX-W-17 "Что изменилось" | `(agent)/agent/solutions/[number]/workspace/actions/WhatChanged.tsx` | сделано | `tests/e2e/kb-sk2.spec.ts` | Решение 0202 |
| UX-W-18 поиск персональных данных на снимке | `src/ui/doc/ScreenshotMarkup.tsx` | частично | `tests/unit/screenshot-blur.test.ts` | Распознавание выключено, движок отложен владельцем (решение 0208, записано в ТЗ) |
| UX-W-19 проверка ссылок | `(agent)/agent/solutions/[number]/LinkChecks.tsx`, `(agent)/agent/kb/links/page.tsx` | сделано | `tests/e2e/kb-links.spec.ts` | |

#### 8.11 Единая концепция

| Экран или требование | Адрес или файл | Состояние | Тест | Чего не хватает или чем отличается |
|---|---|---|---|---|
| Токены в три слоя | `src/ui/tokens.css`, `docs/design/smartup-tokens.scss` | сделано | `tests/unit/tokens.test.ts` | Решение 0006 |
| UX-S-01 только токены | `scripts/checks/ui-rules.mjs` | сделано | `pnpm check` | Исключение для печати, решение 0253 |
| UX-S-02 размеры Smartup Web | `src/ui/tokens.css` | сделано | `tests/e2e/client-tap-targets.spec.ts` | Фактические размеры видны только глазами |
| UX-S-03 пять образцов экрана | весь `src/app` | частично | нет | Машинной проверки нет, держится на проверке глазами |
| UX-S-04 витрина компонентов | `(dev)/dev/ui/page.tsx` | отличается | `tests/e2e/showcase.visual.spec.ts` | Адрес `/{locale}/dev/ui`, а не `/agent/dev/ui` (решение 0008). Режимов плотности на витрине нет: ТЗ в 8.11 сам отменил плотный режим, а UX-S-04 его требует |
| UX-S-05 снимки витрины в CI | `tests/e2e/showcase.visual.spec.ts` | сделано | шесть эталонов в `tests/e2e/__screenshots__` | |
| UX-S-06 единые компоненты | `src/ui/components/StatusLabel.tsx`, `src/ui/agent/SlaBadge.tsx` | частично | `tests/unit/sla-badge.test.tsx` | У приоритета общего компонента нет: 10 мест с `toUpperCase()` в страницах (Р-11, открыта) |
| UX-S-07 заголовок, путь, одно действие | `src/ui/components/PageHeader.tsx` | сделано | `tests/e2e/agent-shell.spec.ts` | |
| UX-S-08 один набор значков | `src/ui/shell/client/nav-icons.tsx` | сделано | нет | Размер и толщина видны только глазами |
| UX-S-09 виджет берёт тему и язык | `src/ui/widget/WidgetFrame.tsx` | сделано | `tests/e2e/widget-host.spec.ts` | На ложной странице хозяина |
| UX-S-10 словарь и линтер слов | `glossary.csv`, `scripts/checks/messages.mjs` | сделано | `tests/unit/checks/messages.test.ts` | |
| UX-S-11 точки перестройки | `src/ui/tokens.css`, `scripts/checks/breakpoints.mjs` | сделано | `tests/e2e/agent-narrow.spec.ts` | Точки 600, 1024, 1200, 1280, 1440 заданы |
| UX-S-12 замена палитры слоем 1 | `src/ui/tokens.css` | сделано | `tests/e2e/acceptance.spec.ts` | |
| UX-S-13 страница списка как в Smartup Web | `(agent)/agent/queues/page.tsx` | частично | нет | В очередях нет строки итогов и карточек статусов со счётчиками (счётчики стоят в списке очередей слева). Решения не нашёл |
| UX-S-14 клавиши Smartup Web | `src/ui/hotkeys/registry.ts` | сделано | `tests/unit/hotkeys.test.ts` | F2, F3, F4, F7, Alt+A, E, S, Q есть; решения 0009, 0031 |
| UX-S-15 красный только для ошибок | `src/ui/tokens.css` | частично | нет | Проверки нет, видно только глазами |
| UX-S-16 шрифт из репозитория | `src/ui/font.css`, `src/ui/fonts/montserrat-400.woff2` | сделано | `tests/unit/font-coverage.test.ts` | |
| Оболочка рабочего места, группы панели | `src/ui/shell/agent/TopBar.tsx`, `src/ui/shell/agent/nav-config.ts` | сделано | `tests/e2e/agent-shell.spec.ts`, `tests/e2e/agent-layout.spec.ts` | Пять групп, "Чаты" и "Звонки" в "Работе". "Релизы" стоят в группе "Клиенты", а не "Знания"; "Пробелы в знаниях" без пункта меню (ссылка со страницы базы знаний). Открыты Р-6, Р-10 |
| Меню кабинета клиента | `src/ui/shell/client/nav-config.ts` | отличается | `tests/e2e/client-shell.spec.ts`, `tests/e2e/client-help-link.spec.ts` | Пятого пункта "База знаний" нет: ссылка "Справка" на главной и в меню пользователя (решения 0233, 0239, записано в ТЗ 18.9) |
| Вкладки виджета | `src/ui/widget/WidgetFrame.tsx` | сделано | `tests/e2e/widget-kb-help.spec.ts`, `tests/e2e/chat-c3.spec.ts` | Справка, Чат, Сообщить, Что нового, Мои обращения |
| Правило 5: таблица умеет закрепить шапку, выбрать столбцы, сохранить вид, выгрузить CSV | `(agent)/agent/queues/page.tsx`, `(agent)/agent/metrics/export/route.ts`, `(agent)/agent/settings/audit/export/route.ts` | частично | нет | Сохранённый вид есть только в очередях. CSV есть только у показателей и журнала аудита. Закреплённой шапки и выбора столбцов нет нигде. Решения не нашёл |
| Правило 2: подтверждение опасных действий | `(agent)/agent/settings/ConfirmDelete.tsx`, `(agent)/agent/settings/channels/page.tsx` | частично | `tests/e2e/channels-c0.spec.ts` | Настройки закрыты решением 0284. Массовое "Закрыть как дубль" и удаление сохранённого списка без подтверждения (Р-9) |
| Тема: светлая, тёмная, системная | `src/ui/theme/ThemeMenu.tsx` | сделано | `tests/e2e/theme.spec.ts` | |
| Цвета статусов | `src/ui/ticket-status.ts` | сделано | `tests/e2e/showcase.visual.spec.ts` | Шесть пар совпадают с таблицей ТЗ |

#### 8.12 Экраны блоков 7.13-7.22

| Экран или требование | Адрес или файл | Состояние | Тест | Чего не хватает или чем отличается |
|---|---|---|---|---|
| Блок AI в обращении | `(agent)/agent/tickets/[number]/AiBlock.tsx`, `FlagAiAnswer.tsx` | сделано | `tests/e2e/ai-first-line.spec.ts` | Резюме, найденные решения, "Принять", "Принять всё", "Проверьте приоритет" |
| Передача на вторую линию | `(agent)/agent/tickets/[number]/TransferDialog.tsx` | сделано | `tests/e2e/agent.spec.ts` | Причина, памятка, два поля, срок, кнопка неактивна до заполнения |
| Известная проблема | `(agent)/agent/problems/[number]/page.tsx` | сделано | `tests/e2e/agent-problems.spec.ts`, `tests/e2e/broadcast-partial.spec.ts` | Три вкладки, сведения, сигнатуры, задача разработки, обновление всем |
| Кандидаты в решения | `(agent)/agent/candidates/page.tsx`, `(agent)/agent/candidates/[id]/page.tsx` | сделано | `tests/e2e/candidates.spec.ts` | |
| Правило автоматизации | `(agent)/agent/settings/rules/RuleEditor.tsx` | сделано | `tests/e2e/rules.spec.ts`, `tests/e2e/builtin-rules.spec.ts` | Когда, если, то, пробный прогон |
| Очередь "Неопознанные" | `(agent)/agent/queues/unidentified/page.tsx`, `BindPanel.tsx` | сделано | `tests/e2e/email.spec.ts`, `tests/e2e/chat-c4.spec.ts` | Привязка, "Это не клиент", "Спам", подсказка по адресу |
| Знания из кода | `(agent)/agent/code-knowledge/page.tsx`, `(agent)/agent/tickets/[number]/CodeKnowledgeBlock.tsx` | сделано | `tests/e2e/code-knowledge.spec.ts`, `tests/e2e/code-s11.spec.ts`, `tests/e2e/code-client-hidden.spec.ts` | |
| AI-сотрудники | `(agent)/agent/settings/agents/page.tsx`, `TokenForm.tsx`, `IssuedToken.tsx` | сделано | `tests/e2e/agent-tokens.spec.ts` | |
| Сводки | `(agent)/agent/digests/page.tsx` | сделано | `tests/e2e/agent-digests.spec.ts` | |
| Разбор ответов AI | `(agent)/agent/ai-review/page.tsx` | сделано | `tests/e2e/ai-first-line.spec.ts` | |

#### 8.13 Бренд, Тез и голос

| Экран или требование | Адрес или файл | Состояние | Тест | Чего не хватает или чем отличается |
|---|---|---|---|---|
| UX-B-01 только файлы пакета, один компонент | `src/ui/brand/TezMark.tsx`, `src/ui/brand/tez-assets.ts` | сделано | `tests/unit/tez-assets.test.ts` | Прямых ссылок на файлы Теза вне компонента в `src` нет |
| UX-B-02 значок и подпись у сообщений AI | `(portal)/tickets/[number]/AiMessage.tsx`, `src/ui/widget/TezMessage.tsx` | сделано | `tests/e2e/ai-first-line.spec.ts` | |
| UX-B-03 анимация только "думает" и "Помогло" | `(portal)/tickets/[number]/AiThinking.tsx` | частично | нет | Пока Тез думает, значок пульсирует (`motion-safe:animate-pulse`), это не "взмахи". Анимации "Готово" после "Помогло" нет. В виджете анимации нет совсем |
| UX-B-04 один крупный Тез на экране | `src/ui/components/EmptyState.tsx` | сделано | `tests/e2e/client-shell.spec.ts` | Решение 0008 |
| UX-B-05 тексты по таблице голоса | `messages/ru.json` | сделано | `scripts/checks/messages.mjs` | Содержание фраз читается только человеком. Открыта К13 |
| UX-B-06 линтер текстов | `scripts/checks/messages.mjs`, `scripts/checks/dashes.mjs` | сделано | `tests/unit/checks/messages.test.ts` | "dala", "дала", "Smartup ERP", "гарантированн", "точно" в правилах есть |
| UX-B-07 апострофы в поиске | `src/modules/hdc/search/fold.ts` | сделано | `tests/unit/search-fold.test.ts` | |
| UX-B-08 кнопка глаголом в 1-2 слова | `messages/ru.json` | частично | нет | Проверки длины нет. Аудит Р-12, К4: "Не помогло, отправить обращение", "Применить к выбранным" и другие |
| UX-B-09 логотип | `src/ui/brand/Logo.tsx` | сделано | `tests/e2e/showcase.visual.spec.ts` | |
| UX-B-10 шаблон писем | `scripts/checks/mail-tokens.mjs` | сделано | `tests/unit/hdn-mail-render.test.ts` | |
| UX-B-11 шрифт из пакета | `src/ui/fonts/sources.json` | сделано | `tests/unit/font-coverage.test.ts` | |
| UX-B-12 словарь бренда | `glossary.csv` | сделано | `tests/e2e/kb-glossary.spec.ts` | |
| Состояния экранов с Тезом (позы) | `src/ui/brand/tez-assets.ts`, `src/ui/components/KnownProblemBanner.tsx` | частично | нет | Из поз используется одна, "вираж". "Взмах" (приветствие на главной) и "крылья сложены" (пусто, нет связи) не подключены, хотя файлы лежат в `docs/brand/tez`. Приветствия Теза на главной нет. Решения не нашёл |

#### 12.1 Страницы

| Экран или требование | Адрес или файл | Состояние | Тест | Чего не хватает или чем отличается |
|---|---|---|---|---|
| `/{locale}/login` | `(auth)/login/page.tsx` | сделано | `tests/e2e/client-login.spec.ts` | |
| `/{locale}/staff/login` | `(auth)/staff/login/page.tsx` | сделано | `tests/e2e/staff-login.spec.ts` | |
| `/{locale}` | `(portal)/page.tsx` | сделано | `tests/e2e/client-shell.spec.ts` | |
| `/tickets`, `/tickets/new`, `/tickets/{number}` | `(portal)/tickets/page.tsx`, `(portal)/tickets/new/page.tsx`, `(portal)/tickets/[number]/page.tsx` | сделано | `tests/e2e/tickets.spec.ts` | |
| `/help/a/{number}-{slug}` | `(portal)/help/a/[ref]/page.tsx` | сделано | `tests/e2e/kb-help.spec.ts` | |
| `/ideas`, `/ideas/new`, `/ideas/{number}`, `/ideas/cycles` | `(portal)/ideas/page.tsx`, `(portal)/ideas/new/page.tsx`, `(portal)/ideas/[number]/page.tsx`, `(portal)/ideas/cycles/page.tsx` | сделано | `tests/e2e/ideas-board.spec.ts`, `tests/e2e/ideas-submit.spec.ts` | |
| `/problems`, `/announcements` | `(portal)/problems/page.tsx`, `(portal)/announcements/page.tsx` | сделано | `tests/e2e/known-problem-client.spec.ts`, `tests/e2e/announcements.spec.ts` | |
| `/settings` | `(portal)/settings/page.tsx` | сделано | `tests/e2e/sessions.spec.ts`, `tests/e2e/notifications.spec.ts` | |
| `/org` | `(portal)/org/page.tsx` | сделано | `tests/e2e/invitations.spec.ts`, `tests/e2e/org-ai-consent.spec.ts` | |
| `/agent` и вложенные | `(agent)/agent/page.tsx` и 70 страниц | сделано | `tests/e2e/agent.spec.ts`, `tests/e2e/m10-settings-layout.spec.ts`, `tests/e2e/csp-all-pages.spec.ts` | |
| `/embed/report`, `/embed/tickets` | `(embed)/embed/report/page.tsx`, `(embed)/embed/tickets/page.tsx` | сделано | `tests/e2e/widget-report.spec.ts`, `tests/e2e/widget-tickets.spec.ts` | Страницы лежат под `[locale]`: адрес с языком, ТЗ пишет без него |
| `/m/report` | `(embed)/m/report/page.tsx` | сделано | `tests/e2e/widget-mobile.spec.ts` | |
| Дополнения 1.2: вход по ссылке и из бота, подтверждение адреса, настройка сотрудника, политика, первый вход | `(auth)/login/link/page.tsx`, `(auth)/login/tg/page.tsx`, `(auth)/confirm-email/page.tsx`, `(auth)/staff/setup/page.tsx`, `(public)/legal/privacy/page.tsx`, `(gate)/welcome/page.tsx` | сделано | `tests/e2e/login-link.spec.ts`, `tests/e2e/telegram.spec.ts`, `tests/e2e/legal.spec.ts` | |

#### 18.9 Экраны базы знаний (этап 2)

| Экран или требование | Адрес или файл | Состояние | Тест | Чего не хватает или чем отличается |
|---|---|---|---|---|
| Главная справки | `(public)/kb/page.tsx`, `src/ui/reader/ReaderShell.tsx` | частично | `tests/e2e/kb-public.spec.ts` | Нет блоков "Популярное" и "Что нового" (последние версии и "Все релизы"). Есть: поиск, разделы со счётчиками, язык, "Войти в кабинет", "Не нашли ответ? Создать обращение". Решения не нашёл |
| Страница статьи | `(public)/kb/a/[ref]/page.tsx`, `src/ui/reader/ArticleHeader.tsx` | сделано | `tests/e2e/kb-reading.spec.ts`, `tests/e2e/kb-public.spec.ts`, `tests/e2e/kb-print.spec.ts` | Путь, дата и версия, языки, "Коротко", оценка, похожие, печать |
| Поиск с ответом AI | `(public)/kb/search/page.tsx`, `src/ui/kb/AnswerCard.tsx`, `src/ui/kb/SearchResults.tsx` | сделано | `tests/e2e/kb-search-box.spec.ts`, `tests/e2e/kb-sk7.spec.ts` | Ответ на заглушке модели |
| Список статей | `(agent)/agent/kb/page.tsx`, `KbFilters.tsx`, `_flow/BulkBar.tsx` | сделано | `tests/e2e/kb-list.spec.ts`, `tests/e2e/kb-bulk.spec.ts` | Фильтра "Состояние" нет, это записано в ТЗ (решение 0219) |
| Редактор статьи | `(agent)/agent/solutions/[number]/SolutionWorkspace.tsx` | сделано | `tests/e2e/kb-editor-blocks.spec.ts`, `tests/e2e/kb-quality.spec.ts`, `tests/e2e/kb-sk2.spec.ts` | |
| Проверка рецензентом | `(agent)/agent/kb/review/[number]/page.tsx`, `BlockDiff.tsx` | сделано | `tests/e2e/kb-review.spec.ts` | "Было" и "Стало", замечание к абзацу, вернуть, утвердить |
| Перевод рядом с оригиналом | `(agent)/agent/solutions/[number]/TranslationSideBySide.tsx`, `(agent)/agent/kb/translations/page.tsx` | сделано | `tests/e2e/kb-sk3.spec.ts`, `tests/e2e/solutions-ai.spec.ts` | Решение 0240 |
| Пробелы в знаниях | `(agent)/agent/kb/gaps/page.tsx` | сделано | `tests/e2e/kb-gaps.spec.ts` | |
| Редактор релиза | `(agent)/agent/releases/page.tsx`, `ReleaseForm.tsx`, `ReleasePublication.tsx` | частично | `tests/e2e/kb-release-publication.spec.ts` | Нет панели "Связи" (сколько идей, проблем, статей) и блока "После публикации" (сколько идей станут выпущенными, сколько голосовавших получат письмо, сколько статей уйдут на проверку). Пункты, виды, связи пункта, черновик от AI и публикация есть |
| Виджет "Справка" | `(embed)/embed/help/page.tsx`, `src/ui/widget/HelpView.tsx` | сделано | `tests/e2e/widget-kb-help.spec.ts`, `tests/e2e/kb-context-bindings.spec.ts` | Решение 0250 |
| Дополнения 1.3: пространства, медиатека, шаблоны, блоки, "Мои задачи" | `(agent)/agent/kb/spaces/page.tsx`, `(agent)/agent/kb/media/page.tsx`, `(agent)/agent/kb/templates/page.tsx`, `(agent)/agent/kb/blocks/page.tsx`, `(agent)/agent/kb/tasks/page.tsx` | сделано | `tests/e2e/kb-spaces.spec.ts`, `tests/e2e/kb-media.spec.ts`, `tests/e2e/kb-reusable.spec.ts` | |
| "Требуют внимания", поиск в кабинете | `(agent)/agent/kb/attention/page.tsx`, `(portal)/help/search/page.tsx` | нет теста | `tests/e2e/csp-all-pages.spec.ts` | Адреса открывает только общий обход страниц, своего сценария нет |

#### 19.14 Экраны каналов (этап 3)

| Экран или требование | Адрес или файл | Состояние | Тест | Чего не хватает или чем отличается |
|---|---|---|---|---|
| Обращение с несколькими каналами | `(agent)/agent/tickets/[number]/page.tsx`, `Composer.tsx`, `Timeline.tsx` | частично | `tests/e2e/channels-c0.spec.ts`, `tests/e2e/channels-c1.spec.ts`, `tests/e2e/channels-c2.spec.ts` | Есть: выбор канала в ответе, "портал: всегда", пометка окна WhatsApp, метка канала и состояние доставки у каждого сообщения. В правой колонке нет блоков "Звонки" и "Доставка" (доставка показана у сообщения). Строка "Каналы: ..." и кнопка "Все каналы и звонки": в работе (C7) |
| Раздел "Чаты" | `(agent)/agent/chats/page.tsx`, `ChatsLive.tsx`, `WaitTimer.tsx` | отличается | `tests/e2e/chat-c3.spec.ts` | Три списка со ссылками на страницу обращения, переписки справа нет (решение 0268 п.9). Состояние "На линии", таймеры, "Мои (n из предела)", число сотрудников на линии есть |
| Раздел "Звонки" | `(agent)/agent/calls/page.tsx` | сделано | `tests/e2e/calls-c6.spec.ts` | На заглушке телефонии |
| Карточка входящего звонка | `(agent)/agent/calls/CallCard.tsx` | сделано | `tests/e2e/calls-c6.spec.ts` | Номер, таймер, "Возможно: ...", предупреждение, открытые обращения, "Новое обращение", "Не клиент", итог |
| Чат в виджете | `(embed)/embed/chat/page.tsx`, `src/ui/widget/ChatTab.tsx`, `src/ui/chat/ChatBar.tsx` | сделано | `tests/e2e/chat-c3.spec.ts` | Переиспользует экран обращения виджета (решение 0268 п.11) |
| Чат в портале | `(portal)/chat/page.tsx`, `src/ui/chat/PortalChatBar.tsx` | сделано | `tests/e2e/chat-c3.spec.ts` | Ссылка с главной, решение 0292 |
| Чат на сайте | `(public)/embed/site-chat/page.tsx`, `src/ui/site-chat/SiteChat.tsx` | сделано | `tests/e2e/chat-c4.spec.ts`, `tests/e2e/chat-c5.spec.ts` | Запуск ждёт ключей и адреса сайта |
| Профиль "Каналы связи" | `(portal)/settings/ChannelsSection.tsx`, `(portal)/settings/WhatsAppSection.tsx`, `src/ui/components/ClientChannelsForm.tsx` | сделано | `tests/e2e/channels-c1.spec.ts`, `tests/e2e/channels-c2.spec.ts`, `tests/e2e/telegram-notify.spec.ts` | Привязка и отвязка, согласие WhatsApp, куда присылать, письмо о привязке |
| Настройки каналов | `(agent)/agent/settings/channels/page.tsx`, `WhatsAppSection.tsx`, `TelephonySection.tsx`, `GroupsSection.tsx` | отличается | `tests/e2e/channels-c0.spec.ts`, `tests/e2e/channels-c2.spec.ts` | Вместо одной таблицы и кнопки "+ Подключить канал": блок на каждый канал и таблица учётных записей (название, вид, состояние, за месяц, последнее входящее). Столбцов "Расходы" и "Проверка" в таблице нет, расходы показаны только в блоке WhatsApp. Решения не нашёл. Открыта Н8 |
| Карточка клиента "Все каналы" | `(agent)/agent/organizations/[orgId]/page.tsx` | в работе (C7) | | План `docs/archive/plans/C7.md`, поток Б |
| Показатели каналов | `(agent)/agent/metrics/page.tsx` | в работе (C7) | | Поток В |
| Запись и расшифровка звонков | `(agent)/agent/calls/page.tsx` | в работе (C7) | | Поток А |

Макеты "Диалог с ботом в Telegram" и "Группа проекта" описывают сообщения в Telegram, а не экраны портала: в счёт не вошли, см. раздел 3.

---

### 2. Расхождения (по убыванию важности для пользователя)

1. **Главная клиента без поля ввода.** ТЗ 8.3: "Чем помочь? Опишите проблему или вопрос...". В коде `(portal)/page.tsx` заголовок и две кнопки, поля нет; комментарий обещает его с вехи M5. Решения нет. Задевает клиента: лишний экран до подсказки решения.
2. **Текст "чего ждать" не знает о нерабочем времени.** ТЗ UX-C-04: "Вне рабочего времени текст меняется". В коде одна строка `client.tickets.new.hours` с часами внутри перевода. Решение 0088 п.4 фиксирует, что не сделано. Задевает клиента ночью и в воскресенье.
3. **Решение вставляется в ответ только ссылкой.** ТЗ UX-A-13: "одним нажатием: ссылка и краткий текст". В коде `RelatedSolutions.tsx` передаёт только адрес. Открыто с аудита 28.11 (Р-14). Задевает сотрудника: текст дописывает руками.
4. **В очередях мало отборов.** ТЗ UX-A-09: "Сохранённые фильтры и своя сортировка". В коде отбор по очереди, тексту и тегу; приоритета, исполнителя, статуса, канала нет (Р-9). Задевает сотрудника и руководителя линии.
5. **Таблицы без общих возможностей.** ТЗ 8.11, правило 5: "закрепить шапку, выбрать столбцы, сохранить вид, выгрузить видимое в CSV". В коде: вид сохраняется только в очередях, CSV только у показателей и журнала аудита, шапка не закреплена, столбцы не выбираются. Решения нет. Задевает сотрудника.
6. **Страница списка без итогов и карточек статусов.** ТЗ UX-S-13: "строка итогов, карточки статусов со счётчиками, таблица". В очередях их нет, счётчики стоят в списке очередей. Решения нет. Задевает сотрудника.
7. **Обращение с каналами без блоков "Звонки" и "Доставка" справа.** ТЗ 19.14 рисует их в правой колонке. В коде доставка показана меткой у сообщения, звонков по обращению в колонке нет. Задевает сотрудника; часть уйдёт в C7 ("Все каналы и звонки").
8. **Главная справки без "Популярное" и "Что нового".** ТЗ 18.9 рисует оба блока. В `(public)/kb/page.tsx` только поиск и разделы. Решения нет. Задевает клиента и посетителя.
9. **Редактор релиза без предупреждения о последствиях.** ТЗ 18.9: "ПОСЛЕ ПУБЛИКАЦИИ ... 131 голосовавший получит письмо". В коде блока нет, кнопка "Опубликовать сохранённую версию" не показывает, сколько писем уйдёт. Задевает автора: рассылка без числа получателей (и правило 2 раздела 8.11).
10. **Нет состояния "нет сети" в кабинете клиента.** ТЗ 8.5: "сохранить введённый текст и предложить повторить". Текст сохраняется черновиком, сообщения и кнопки повтора в формах кабинета нет (в виджете есть). Задевает клиента с плохой связью.
11. **Скелетона загрузки нет у экранов клиента.** ТЗ 8.5: "Загрузка (скелетон)" для каждого экрана. `loading.tsx` есть только у `/org`. Для рабочего места отступление принято (0164, 0291), для кабинета клиента решения нет. Задевает клиента на медленной сети.
12. **Тез: одна поза и нет анимации "Готово".** ТЗ 8.13: приветствие "Взмах", пусто "Крылья сложены", "Два взмаха и отметка, один раз". В коде одна поза "вираж", пульсация вместо взмахов, приветствия на главной нет. Решения нет. Задевает клиента (узнаваемость), на работу не влияет.
13. **Настройки каналов устроены иначе.** ТЗ 19.14: одна таблица со столбцами "Расходы" и "Проверка" и кнопка "+ Подключить канал". В коде блок на канал и таблица без этих столбцов. Решения нет. Задевает администратора.
14. **Приоритет без общего компонента.** ТЗ UX-S-06: "Статус, приоритет, срок SLA ... едиными компонентами". В коде 10 мест с `toUpperCase()` (Р-11). Задевает сотрудника (разный вид в разных местах).
15. **Принятые отступления (расхождением не считаю).** Раздел "Чаты" без переписки справа (0268 п.9); замечания AI заменены проверками качества (0242); витрина по адресу `/dev/ui` (0008); "Справка" вместо пятого пункта меню клиента (0233, 0239); скелетон рабочего места (0164, 0291); распознавание данных на снимке отложено (0208); оценка из письма в два нажатия (0040).

Замечание к самому ТЗ: UX-S-04 требует на витрине "оба режима плотности", а раздел 8.11 выше говорит, что отдельного плотного режима нет. Адрес витрины в ТЗ (`/agent/dev/ui`) устарел после решения 0008.

---

### 3. Не проверяется чтением кода

Нужно посмотреть глазами на стенде:

- Вид на телефоне 360 px и при масштабе 200%: главная, новое обращение, страница обращения, идеи, чат (UX-C-12), и что "Нужен сотрудник" виден без прокрутки (UX-C-15).
- Виджет внутри настоящего Smartup: ширина 400 px, полный экран на телефоне, тема и язык от хозяина (UX-S-09). Сейчас проверено только на ложной странице хозяина.
- Соответствие экранов пяти образцам и "одна основная кнопка на одном месте" (UX-S-03, правило 1).
- Красный только для ошибок и нарушенных сроков (UX-S-15); значки 24 px толщиной 2 (UX-S-08); фактические высоты шапки, строки, кнопки, поля (UX-S-02).
- Тёмная тема на всех экранах, а не только на витрине; узбекские подписи на 20-30% длиннее: не обрезаются ли кнопки и заголовки.
- Тез: охранное поле, один крупный Тез на экране в реальных сценариях, как выглядит пульсация "думает" и уместна ли она вместо взмахов.
- Тексты от имени Теза и подписи кнопок на соответствие таблице голоса (UX-B-05, UX-B-08): линтер ловит только запрещённые слова.
- Скорость на телефоне среднего класса в 4G (UX-C-16): тесты есть, числа дают только прогон.
- Камера и галерея при добавлении файла на телефоне (UX-C-03); перетаскивание шагов в редакторе (UX-W-02).
- Раздел "Чаты" в работе при нескольких живых чатах: хватает ли трёх списков без переписки справа (решение 0268 п.9).
- Карточка звонка поверх страниц рабочего места на настоящей АТС; сейчас телефония на заглушке.
- Диалог с ботом и группа проекта в Telegram (19.14): кнопки и тексты бота нужно смотреть в самом Telegram.
- Письма портала в почтовых программах (UX-B-10).
- Все тесты, на которые ссылаются таблицы: в этой проверке они не запускались.

---

### 4. Итоговые числа

Всего строк в таблицах: 153.

| Состояние | Число |
|---|---|
| сделано | 119 |
| частично | 20 |
| отличается | 5 (4 с решением, 1 без: настройки каналов) |
| нет теста | 6 |
| в работе (C7) | 3 |
| перенесено | 0 |
| нет | 0 |

По разделам (сделано / частично / отличается / нет теста / C7): 8.3: 5/2/0/0/0. 8.4: 2/0/0/0/0. 8.5: 3/2/0/0/0. 8.6: 16/1/0/1/0. 8.7: 12/2/0/3/0. 8.8: 17/1/1/1/0. 8.11: 16/6/2/0/0. 8.12: 10/0/0/0/0. 8.13: 10/3/0/0/0. 12.1: 13/0/0/0/0. 18.9: 9/2/0/1/0. 19.14: 6/1/2/0/3.

Оговорки: "сделано" для экранов на заглушках (модель AI, телефония, WhatsApp, хозяин виджета) означает готовность интерфейса, а не работу с настоящим сервисом. Открытые находки аудита 06.12.2026 (Р-5, Р-6, Р-8 - Р-13, К2 - К13, Н2 - Н8) в таблицах упомянуты там, где касаются экрана, но заново не проверялись.

