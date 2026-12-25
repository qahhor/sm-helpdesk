// Обход политики содержимого (план подготовки M9, задача 2, решение 2; ТЗ 14.4). Строка на каждую страницу
// (page.tsx) и каждый обработчик (route.ts) каталога src/app: маршрут как путь каталога, адрес для проверки и кто его
// открывает. Полноту списка сверяет pnpm check (scripts/checks/csp-pages.mjs): новая страница без строки не проходит.
// Значения в фигурных скобках подставляет tests/e2e/csp-all-pages.spec.ts из базы браузерных тестов; если строки
// нет, подставляется несуществующее значение, и проверяется страница "не найдено" того же маршрута (код 404).
// Файл без импортов: его читает и Node.js в проверке правил.

/** Кто открывает адрес: посетитель без входа, клиент ACME Trade или сотрудник с ролью admin. */
export type CspWho = 'guest' | 'client' | 'admin';

export type CspPage = {
  /** Путь каталога страницы от src/app, с группами маршрутов. */
  route: string;
  path: string;
  who: CspWho;
  /** Страница виджета с ключом сервера: frame-ancestors адресами сервера Smartup, а не 'none' (план M6, задача 3). */
  embedKey?: true;
  siteSearch?: true;
  /** Страница входит в браузерный обход с ловушкой нарушений (по одной на группу маршрутов и больше). */
  walk?: true;
  /** Ожидаемый код ответа, если не 200: перенаправление или "не найдено" для этого человека. */
  status?: 307 | 404;
};

export type CspHandler = { route: string; path: string; who: CspWho };

const A = '[locale]/(agent)/agent';

export const CSP_PAGES: readonly CspPage[] = [
  { route: '[locale]/(public)/releases', path: '/ru/releases', who: 'guest', walk: true },
  { route: '[locale]/(public)/releases/[version]', path: '/ru/releases/99.999.9999', who: 'guest', status: 404 },
  { route: '[locale]/(portal)/help/releases', path: '/ru/help/releases', who: 'client', walk: true },
  { route: '[locale]/(portal)/help/releases/[version]', path: '/ru/help/releases/99.999.9999', who: 'client', status: 404 },
  { route: '[locale]/(embed)/embed/whats-new', path: '/ru/embed/whats-new?key={embedKey}', who: 'guest', embedKey: true },
  // Рабочее место сотрудника.
  { route: `${A}`, path: '/ru/agent', who: 'admin', walk: true },
  { route: `${A}/account`, path: '/ru/agent/account', who: 'admin' },
  // Неизвестный адрес рабочего места: "не найдено" внутри оболочки (проверка интерфейса, U7).
  { route: `${A}/[...rest]`, path: '/ru/agent/net-takoy-stranitsy', who: 'admin', status: 404 },
  { route: `${A}/ideas`, path: '/ru/agent/ideas', who: 'admin', walk: true },
  { route: `${A}/ideas/[number]`, path: '/ru/agent/ideas/{idea}', who: 'admin', walk: true },
  { route: `${A}/ideas/cycles`, path: '/ru/agent/ideas/cycles', who: 'admin' },
  { route: `${A}/metrics`, path: '/ru/agent/metrics', who: 'admin', walk: true },
  { route: `${A}/metrics/pilot`, path: '/ru/agent/metrics/pilot', who: 'admin', walk: true },
  // Подразделы показателей левой колонкой (U1-5, решение 0305).
  { route: `${A}/metrics/lines`, path: '/ru/agent/metrics/lines', who: 'admin', walk: true },
  // Показатели сотрудников (план INT1, решение 0431).
  { route: `${A}/metrics/staff`, path: '/ru/agent/metrics/staff', who: 'admin' },
  { route: `${A}/metrics/trend`, path: '/ru/agent/metrics/trend', who: 'admin' },
  { route: `${A}/metrics/channels`, path: '/ru/agent/metrics/channels', who: 'admin' },
  { route: `${A}/metrics/ai`, path: '/ru/agent/metrics/ai', who: 'admin' },
  { route: `${A}/metrics/nps`, path: '/ru/agent/metrics/nps', who: 'admin' },
  // Проверка ответов по чек-листу (план SQ1, решение 0425): форма без обращения даёт "не найдено".
  { route: `${A}/metrics/quality`, path: '/ru/agent/metrics/quality', who: 'admin' },
  { route: `${A}/metrics/quality/review`, path: '/ru/agent/metrics/quality/review', who: 'admin', status: 404 },
  { route: `${A}/contacts`, path: '/ru/agent/contacts', who: 'admin', status: 404 },
  { route: `${A}/client-care`, path: '/ru/agent/client-care', who: 'admin' },
  { route: `${A}/client-care/preview`, path: '/ru/agent/client-care/preview', who: 'admin' },
  { route: `${A}/client-care/prevention`, path: '/ru/agent/client-care/prevention', who: 'admin' },
  { route: `${A}/client-care/report`, path: '/ru/agent/client-care/report', who: 'admin' },
  { route: `${A}/client-care/[caseId]`, path: '/ru/agent/client-care/00000000-0000-7000-8000-000000000000', who: 'admin', status: 404 },
  { route: `${A}/metrics/clients`, path: '/ru/agent/metrics/clients', who: 'admin' },
  { route: `${A}/metrics/knowledge`, path: '/ru/agent/metrics/knowledge', who: 'admin' },
  { route: `${A}/metrics/documents`, path: '/ru/agent/metrics/documents', who: 'admin' },
  { route: `${A}/metrics/api`, path: '/ru/agent/metrics/api', who: 'admin' },
  { route: `${A}/metrics/releases`, path: '/ru/agent/metrics/releases', who: 'admin' },
  // Известные проблемы (веха M5c): последняя проблема базы браузерных тестов, если её нет, "не найдено".
  { route: `${A}/announcements`, path: '/ru/agent/announcements', who: 'admin' },
  // Кандидаты в решения (веха M5c, задача 10): несуществующий кандидат даёт "не найдено".
  { route: `${A}/candidates`, path: '/ru/agent/candidates', who: 'admin' },
  // Раздел "Чаты" (веха C3).
  { route: `${A}/chats`, path: '/ru/agent/chats', who: 'admin' },
  // Раздел "Звонки" (веха C6).
  { route: `${A}/calls`, path: '/ru/agent/calls', who: 'admin' },
  // Запись и расшифровка звонка и голосового сообщения (веха C7): несуществующий звонок и вложение - "не найдено".
  { route: `${A}/calls/[callId]`, path: '/ru/agent/calls/00000000-0000-7000-8000-000000000000', who: 'admin', status: 404 },
  { route: `${A}/calls/voice/[attachmentId]`, path: '/ru/agent/calls/voice/00000000-0000-7000-8000-000000000000', who: 'admin', status: 404 },
  { route: `${A}/candidates/[id]`, path: '/ru/agent/candidates/00000000-0000-7000-8000-000000000000', who: 'admin', status: 404 },
  // Сводки AI-сотрудника (веха M8b, задача 10).
  { route: `${A}/digests`, path: '/ru/agent/digests', who: 'admin' },
  { route: `${A}/digests/[id]`, path: '/ru/agent/digests/00000000-0000-7000-8000-000000000000', who: 'admin', status: 404 },
  { route: `${A}/code-knowledge`, path: '/ru/agent/code-knowledge', who: 'admin' },
  { route: `${A}/code-knowledge/[key]`, path: '/ru/agent/code-knowledge/missing.entry', who: 'admin', status: 404 },
  { route: `${A}/code-knowledge/scans`, path: '/ru/agent/code-knowledge/scans', who: 'admin' },
  { route: `${A}/code-knowledge/modules`, path: '/ru/agent/code-knowledge/modules', who: 'admin' },
  { route: `${A}/problems`, path: '/ru/agent/problems', who: 'admin' },
  { route: `${A}/dev-tasks`, path: '/ru/agent/dev-tasks', who: 'admin' },
  { route: `${A}/problems/[number]`, path: '/ru/agent/problems/{problem}', who: 'admin' },
  // Подтверждение рассылки: несуществующая рассылка даёт "не найдено".
  { route: `${A}/problems/[number]/broadcast/[id]`, path: '/ru/agent/problems/{problem}/broadcast/00000000-0000-7000-8000-000000000000', who: 'admin', status: 404 },
  { route: `${A}/ai-review`, path: '/ru/agent/ai-review', who: 'admin', walk: true },
  { route: `${A}/notifications`, path: '/ru/agent/notifications', who: 'admin' },
  // Переход из списка уведомлений (план HDN1, часть В): неизвестное уведомление ведёт в список.
  { route: `${A}/notifications/[id]`, path: '/ru/agent/notifications/00000000-0000-7000-8000-000000000000', who: 'admin', status: 307 },
  { route: `${A}/organizations`, path: '/ru/agent/organizations', who: 'admin' },
  { route: `${A}/organizations/[orgId]`, path: '/ru/agent/organizations/{org}', who: 'admin' },
  // Карточка клиента (веха C7): человека с таким идентификатором в организации нет, страница "не найдено".
  { route: `${A}/organizations/[orgId]/members/[userId]`, path: '/ru/agent/organizations/{org}/members/00000000-0000-7000-8000-000000000000', who: 'admin', status: 404 },
  { route: `${A}/playbooks`, path: '/ru/agent/playbooks', who: 'admin' },
  { route: `${A}/queues`, path: '/ru/agent/queues?queue=all', who: 'admin', walk: true },
  { route: `${A}/queues/shift`, path: '/ru/agent/queues/shift', who: 'admin', walk: true },
  { route: `${A}/queues/thanks`, path: '/ru/agent/queues/thanks', who: 'admin' },
  { route: `${A}/queues/unidentified`, path: '/ru/agent/queues/unidentified', who: 'admin' },
  { route: `${A}/settings`, path: '/ru/agent/settings', who: 'admin' },
  { route: `${A}/settings/audit`, path: '/ru/agent/settings/audit', who: 'admin' },
  { route: `${A}/settings/knowledge`, path: '/ru/agent/settings/knowledge', who: 'admin' },
  { route: `${A}/settings/search`, path: '/ru/agent/settings/search', who: 'admin' },
  { route: `${A}/settings/hrm`, path: '/ru/agent/settings/hrm', who: 'admin' },
  { route: `${A}/settings/functions`, path: '/ru/agent/settings/functions', who: 'admin' },
  { route: `${A}/settings/system`, path: '/ru/agent/settings/system', who: 'admin' },
  { route: `${A}/settings/ai`, path: '/ru/agent/settings/ai', who: 'admin' },
  // AI-сотрудники (веха M8b, задача 3): несуществующий токен даёт "не найдено".
  { route: `${A}/settings/agents`, path: '/ru/agent/settings/agents', who: 'admin' },
  { route: `${A}/settings/agents/[id]`, path: '/ru/agent/settings/agents/00000000-0000-7000-8000-000000000000', who: 'admin', status: 404 },
  { route: `${A}/settings/macros`, path: '/ru/agent/settings/macros', who: 'admin' },
  { route: `${A}/settings/macros/[macroId]`, path: '/ru/agent/settings/macros/{macro}', who: 'admin' },
  { route: `${A}/settings/macros/new`, path: '/ru/agent/settings/macros/new', who: 'admin', walk: true },
  { route: `${A}/settings/mail`, path: '/ru/agent/settings/mail', who: 'admin' },
  { route: `${A}/settings/channels`, path: '/ru/agent/settings/channels', who: 'admin' },
  { route: `${A}/settings/mail/queue`, path: '/ru/agent/settings/mail/queue', who: 'admin' },
  { route: `${A}/settings/modules`, path: '/ru/agent/settings/modules', who: 'admin' },
  { route: `${A}/settings/modules/[moduleId]`, path: '/ru/agent/settings/modules/{module}', who: 'admin' },
  { route: `${A}/settings/modules/import`, path: '/ru/agent/settings/modules/import', who: 'admin' },
  { route: `${A}/settings/modules/new`, path: '/ru/agent/settings/modules/new', who: 'admin' },
  { route: `${A}/settings/rules`, path: '/ru/agent/settings/rules', who: 'admin' },
  { route: `${A}/settings/rules/[ruleId]`, path: '/ru/agent/settings/rules/{rule}', who: 'admin', walk: true },
  { route: `${A}/settings/rules/new`, path: '/ru/agent/settings/rules/new', who: 'admin' },
  { route: `${A}/settings/servers`, path: '/ru/agent/settings/servers', who: 'admin' },
  { route: `${A}/settings/servers/[code]`, path: '/ru/agent/settings/servers/mock', who: 'admin', walk: true },
  { route: `${A}/settings/servers/new`, path: '/ru/agent/settings/servers/new', who: 'admin' },
  { route: `${A}/settings/sla`, path: '/ru/agent/settings/sla', who: 'admin' },
  { route: `${A}/settings/staff`, path: '/ru/agent/settings/staff', who: 'admin' },
  { route: `${A}/settings/tags`, path: '/ru/agent/settings/tags', who: 'admin' },
  { route: `${A}/settings/templates`, path: '/ru/agent/settings/templates', who: 'admin' },
  { route: `${A}/settings/templates/[templateId]`, path: '/ru/agent/settings/templates/{template}', who: 'admin' },
  { route: `${A}/settings/templates/new`, path: '/ru/agent/settings/templates/new', who: 'admin', walk: true },
  { route: `${A}/settings/webhooks`, path: '/ru/agent/settings/webhooks', who: 'admin' },
  { route: `${A}/settings/webhooks/[endpointId]`, path: '/ru/agent/settings/webhooks/{webhook}', who: 'admin' },
  { route: `${A}/settings/webhooks/new`, path: '/ru/agent/settings/webhooks/new', who: 'admin' },
  { route: `${A}/solutions`, path: '/ru/agent/solutions', who: 'admin', status: 307 },
  { route: `${A}/kb/report`, path: '/ru/agent/kb/report', who: 'admin' },
  { route: `${A}/solutions/[number]`, path: '/ru/agent/solutions/{solution}', who: 'admin', walk: true },
  { route: `${A}/solutions/[number]/preview`, path: '/ru/agent/solutions/{solution}/preview', who: 'admin', walk: true },
  { route: `${A}/solutions/new`, path: '/ru/agent/solutions/new', who: 'admin', status: 307 },
  // Пространства базы знаний (веха K0, задача 5): администратор управляет всеми тремя пространствами.
  { route: `${A}/kb/spaces`, path: '/ru/agent/kb/spaces', who: 'admin' },
  // План HDK3: мастер новой базы и документация API (у базы другого вида "не найдено").
  { route: `${A}/kb/spaces/new`, path: '/ru/agent/kb/spaces/new', who: 'admin' },
  { route: `${A}/kb/spaces/[code]/api`, path: '/ru/agent/kb/spaces/internal/api', who: 'admin', status: 404 },
  { route: `${A}/kb/spaces/[code]`, path: '/ru/agent/kb/spaces/internal', who: 'admin', walk: true },
  // Порядок статей раздела (KB-33, решение 0315): последний раздел "Внутреннего", если его нет, "не найдено".
  { route: `${A}/kb/spaces/[code]/sections/[number]`, path: '/ru/agent/kb/spaces/internal/sections/{internalSection}', who: 'admin' },
  // Список статей базы знаний и новая статья (веха K1, задача 9).
  { route: `${A}/kb`, path: '/ru/agent/kb', who: 'admin', walk: true },
  { route: `${A}/kb/new`, path: '/ru/agent/kb/new', who: 'admin' },
  // Чтение базы знаний сотрудником (план HDK3, часть Б). Раздела и статьи по этим адресам нет: "не найдено" с той же политикой.
  { route: `${A}/kb/read`, path: '/ru/agent/kb/read', who: 'admin', walk: true },
  { route: `${A}/kb/read/b/[code]`, path: '/ru/agent/kb/read/b/internal', who: 'admin' },
  { route: `${A}/kb/read/s/[ref]`, path: '/ru/agent/kb/read/s/999999999', who: 'admin', status: 404 },
  { route: `${A}/kb/read/a/[ref]`, path: '/ru/agent/kb/read/a/999999999', who: 'admin', status: 404 },
  { route: `${A}/kb/read/search`, path: '/ru/agent/kb/read/search?q=x', who: 'admin' },
  { route: `${A}/kb/read/releases`, path: '/ru/agent/kb/read/releases', who: 'admin' },
  { route: `${A}/kb/read/releases/[version]`, path: '/ru/agent/kb/read/releases/99.999', who: 'admin', status: 404 },
  // Повторно используемые блоки (веха K1, задача 6): последний блок базы браузерных тестов, если его нет, "не найдено".
  { route: `${A}/kb/blocks`, path: '/ru/agent/kb/blocks', who: 'admin' },
  { route: `${A}/kb/blocks/[id]`, path: '/ru/agent/kb/blocks/{reusableBlock}', who: 'admin', walk: true },
  { route: `${A}/kb/media`, path: '/ru/agent/kb/media', who: 'admin' },
  // Шаблоны статей (веха K1, задача 5): шаблон по умолчанию решения на русском пишет миграция 0151.
  { route: `${A}/kb/templates`, path: '/ru/agent/kb/templates', who: 'admin' },
  { route: `${A}/kb/templates/[id]`, path: '/ru/agent/kb/templates/019ad000-0000-7000-8000-000000000001', who: 'admin', walk: true },
  // Согласование (веха K2, задача 7): "Мои задачи" и страница рецензии решения.
  { route: `${A}/kb/tasks`, path: '/ru/agent/kb/tasks', who: 'admin' },
  // Очередь модерации комментариев клиентов к статьям (веха K3, задача В2).
  { route: `${A}/kb/comments`, path: '/ru/agent/kb/comments', who: 'admin' },
  { route: `${A}/kb/review/[number]`, path: '/ru/agent/kb/review/{solution}', who: 'admin', walk: true },
  // Пробелы в знаниях (веха K4, задача 5): список по частоте с фильтрами.
  { route: `${A}/kb/gaps`, path: '/ru/agent/kb/gaps', who: 'admin' },
  // Списки переводов (веха K5, поток А, задача 3): "Нужен перевод", "Устарели", "Машинные".
  { route: `${A}/kb/translations`, path: '/ru/agent/kb/translations', who: 'admin' },
  // Глоссарий статей (веха K5, поток Б, задача 5): список, поиск и форма термина управляющего.
  { route: `${A}/kb/glossary`, path: '/ru/agent/kb/glossary', who: 'admin' },
  // Нерабочие ссылки опубликованных статей (веха K5, задача 12).
  { route: `${A}/kb/tags`, path: '/ru/agent/kb/tags', who: 'admin' },
  { route: `${A}/kb/redirects`, path: '/ru/agent/kb/redirects', who: 'admin' },
  { route: `${A}/kb/links`, path: '/ru/agent/kb/links', who: 'admin' },
  // Статьи, требующие внимания (веха K8, KB-53).
  { route: `${A}/kb/attention`, path: '/ru/agent/kb/attention', who: 'admin' },
  { route: `${A}/kb/imports`, path: '/ru/agent/kb/imports', who: 'admin' },
  { route: `${A}/releases`, path: '/ru/agent/releases', who: 'admin' },
  { route: `${A}/tickets/[number]`, path: '/ru/agent/tickets/{ticket}', who: 'admin', walk: true },
  { route: `${A}/tickets/new`, path: '/ru/agent/tickets/new', who: 'admin' },
  // Вход и одноразовые ссылки.
  { route: '[locale]/(auth)/confirm-email', path: '/ru/confirm-email', who: 'guest' },
  { route: '[locale]/(auth)/invite', path: '/ru/invite', who: 'guest' },
  { route: '[locale]/(auth)/login', path: '/ru/login', who: 'guest', walk: true },
  { route: '[locale]/(auth)/login/link', path: '/ru/login/link', who: 'guest' },
  { route: '[locale]/(auth)/login/tg', path: '/ru/login/tg', who: 'guest' },
  { route: '[locale]/(auth)/rate', path: '/ru/rate', who: 'guest' },
  { route: '[locale]/(auth)/ai-answer', path: '/ru/ai-answer', who: 'guest' },
  { route: '[locale]/(auth)/staff/login', path: '/ru/staff/login', who: 'guest', walk: true },
  { route: '[locale]/(auth)/staff/setup', path: '/ru/staff/setup', who: 'guest' },
  // Витрина и пробный редактор (только при HUB_SHOWCASE=1).
  { route: '[locale]/(dev)/games', path: '/ru/games', who: 'admin', walk: true },
  { route: '[locale]/(dev)/dev/editor', path: '/ru/dev/editor', who: 'admin', walk: true },
  { route: '[locale]/(dev)/dev/ui', path: '/en/dev/ui', who: 'admin', walk: true },
  // Проверочная страница экрана ошибки (проверка интерфейса, U6): без параметра fail отвечает 200.
  { route: '[locale]/(dev)/dev/error', path: '/ru/dev/error', who: 'admin' },
  // Виджет в Smartup Web и страница мобильного приложения (план M6).
  { route: '[locale]/(embed)/embed/report', path: '/ru/embed/report?key={embedKey}', who: 'guest', embedKey: true, walk: true },
  { route: '[locale]/(embed)/embed/help', path: '/ru/embed/help?key={embedKey}', who: 'guest', embedKey: true },
  { route: '[locale]/(public)/embed/site-search', path: '/ru/embed/site-search', who: 'guest', siteSearch: true, walk: true },
  // Чат на сайте для посетителя (веха C4): встраивается теми же сайтами, что поиск по справке.
  { route: '[locale]/(public)/embed/site-chat', path: '/ru/embed/site-chat', who: 'guest', siteSearch: true, walk: true },
  // Вкладка "Чат" виджета (веха C3).
  { route: '[locale]/(embed)/embed/chat', path: '/ru/embed/chat?key={embedKey}', who: 'guest', embedKey: true },
  { route: '[locale]/(embed)/embed/tickets', path: '/uz/embed/tickets?key={embedKey}', who: 'guest', embedKey: true },
  { route: '[locale]/(embed)/embed/tickets/[number]', path: '/ru/embed/tickets/{clientTicket}?key={embedKey}', who: 'guest', embedKey: true },
  { route: '[locale]/(embed)/m/report', path: '/ru/m/report', who: 'guest', walk: true },
  // Шаги после входа клиента. Клиенту с одной организацией приветствие и выбор организации не нужны.
  { route: '[locale]/(gate)/no-organization', path: '/ru/no-organization', who: 'client', status: 307 },
  { route: '[locale]/(gate)/select-organization', path: '/ru/select-organization', who: 'client', walk: true },
  { route: '[locale]/(gate)/welcome', path: '/ru/welcome', who: 'client', status: 307 },
  // Кабинет клиента.
  { route: '[locale]/(portal)/(home)', path: '/ru', who: 'client', walk: true },
  // Справка в кабинете (веха K3, задача Б2): главная, раздел со статьёй, видимой клиенту, и статья.
  { route: '[locale]/(portal)/help/(home)', path: '/ru/help', who: 'client', walk: true },
  { route: '[locale]/(portal)/help/s/[ref]', path: '/ru/help/s/{helpSectionRef}', who: 'client' },
  { route: '[locale]/(portal)/help/a/[ref]', path: '/ru/help/a/{helpRef}', who: 'client', walk: true },
  { route: '[locale]/(portal)/help/a/[ref]/print', path: '/ru/help/a/{helpRef}/print', who: 'client' },
  // Поиск справки в кабинете (веха K4, поток Д): выдача и ответ AI приходят из API в браузере.
  { route: '[locale]/(portal)/help/search', path: '/ru/help/search?q=%D1%81%D0%BC%D0%B5%D0%BD%D0%B0', who: 'client', walk: true },
  { route: '[locale]/(portal)/ideas', path: '/ru/ideas', who: 'client', walk: true },
  { route: '[locale]/(portal)/ideas/[number]', path: '/ru/ideas/{idea}', who: 'client', walk: true },
  // Править можно только свою идею на модерации: чужая опубликованная не найдена.
  { route: '[locale]/(portal)/ideas/[number]/edit', path: '/ru/ideas/{idea}/edit', who: 'client', status: 404 },
  { route: '[locale]/(portal)/ideas/cycles', path: '/ru/ideas/cycles', who: 'client' },
  { route: '[locale]/(portal)/ideas/new', path: '/ru/ideas/new', who: 'client', walk: true },
  { route: '[locale]/(portal)/notifications', path: '/ru/notifications', who: 'client' },
  { route: '[locale]/(portal)/notifications/[id]', path: '/ru/notifications/00000000-0000-7000-8000-000000000000', who: 'client', status: 307 },
  // Страница организации открыта только её администратору, а клиент тестов обычный участник.
  { route: '[locale]/(portal)/org', path: '/ru/org', who: 'client', status: 404 },
  { route: '[locale]/(portal)/announcements', path: '/ru/announcements', who: 'client' },
  { route: '[locale]/(portal)/problems', path: '/ru/problems', who: 'client' },
  { route: '[locale]/(portal)/settings', path: '/ru/settings', who: 'client' },
  // "Чат с поддержкой" в портале (веха C3): без открытого чата поле первого сообщения.
  { route: '[locale]/(portal)/chat', path: '/ru/chat', who: 'client' },
  { route: '[locale]/(portal)/tickets/(list)', path: '/uz/tickets', who: 'client', walk: true },
  { route: '[locale]/(portal)/tickets/[number]', path: '/ru/tickets/{clientTicket}', who: 'client', walk: true },
  { route: '[locale]/(portal)/tickets/new', path: '/ru/tickets/new', who: 'client', walk: true },
  // Открытая зона и неизвестный адрес.
  // Политика обработки данных утверждена и включена (решение 0323, tests/e2e/legal.spec.ts).
  { route: '[locale]/(public)/legal/privacy', path: '/ru/legal/privacy', who: 'guest', walk: true },
  // Открытая справка (веха K3, задача Б1): главная, раздел и статья с публичной копией; прочий адрес под /kb без
  // строки перенаправления: "не найдено".
  { route: '[locale]/(public)/kb', path: '/ru/kb', who: 'guest', walk: true },
  { route: '[locale]/(public)/kb/s/[ref]', path: '/ru/kb/s/{publicSectionRef}', who: 'guest' },
  { route: '[locale]/(public)/kb/a/[ref]', path: '/ru/kb/a/{publicRef}', who: 'guest', walk: true },
  // Версия для печати (веха K3, задача Г3).
  { route: '[locale]/(public)/kb/a/[ref]/print', path: '/ru/kb/a/{publicRef}/print', who: 'guest' },
  // Поиск открытой справки (веха K4, поток Д): оболочка без данных, выдачу и ответ AI браузер берёт из API.
  { route: '[locale]/(public)/kb/search', path: '/ru/kb/search?q=%D1%81%D0%BC%D0%B5%D0%BD%D0%B0', who: 'guest', walk: true },
  { route: '[locale]/(public)/kb/[...rest]', path: '/ru/kb/net-takoy-stranitsy', who: 'guest', status: 404 },
  { route: '[locale]/[...rest]', path: '/en/no-such-page', who: 'guest', walk: true, status: 404 },
];

const NO_ID = '00000000-0000-7000-8000-000000000000';

export const CSP_HANDLERS: readonly CspHandler[] = [
  { route: '(public)/robots.txt', path: '/robots.txt', who: 'guest' },
  { route: '(public)/llms.txt', path: '/llms.txt', who: 'guest' },
  { route: '(public)/llms-full.txt', path: '/llms-full.txt', who: 'guest' },
  { route: '(public)/sitemap.xml', path: '/sitemap.xml', who: 'guest' },
  { route: '(public)/sitemap-ru.xml', path: '/sitemap-ru.xml', who: 'guest' },
  { route: '(public)/sitemap-uz.xml', path: '/sitemap-uz.xml', who: 'guest' },
  { route: '(public)/sitemap-en.xml', path: '/sitemap-en.xml', who: 'guest' },
  { route: '(public)/sites/[code]/sitemap.xml', path: '/sites/no-such-site/sitemap.xml', who: 'guest' },
  { route: '(public)/sites/[code]/llms.txt', path: '/sites/no-such-site/llms.txt', who: 'guest' },
  { route: '[locale]/(public)/kb/a/[ref]/markdown', path: '/ru/kb/a/{publicRef}.md', who: 'guest' },
  { route: `${A}/ideas/[number]/files/[id]`, path: `/ru/agent/ideas/{idea}/files/${NO_ID}`, who: 'admin' },
  { route: `${A}/metrics/export`, path: '/ru/agent/metrics/export', who: 'admin' },
  { route: `${A}/queues/export`, path: '/ru/agent/queues/export?queue=all', who: 'admin' },
  { route: `${A}/settings/modules/export`, path: '/ru/agent/settings/modules/export', who: 'admin' },
  { route: `${A}/settings/audit/export`, path: '/ru/agent/settings/audit/export', who: 'admin' },
  { route: `${A}/solutions/[number]/files/[id]`, path: `/ru/agent/solutions/{solution}/files/${NO_ID}`, who: 'admin' },
  { route: `${A}/kb/media/[id]/file`, path: `/ru/agent/kb/media/${NO_ID}/file`, who: 'admin' },
  { route: `${A}/app.webmanifest`, path: '/ru/agent/app.webmanifest', who: 'admin' },
  { route: '[locale]/(auth)/login/smartup', path: '/ru/login/smartup', who: 'guest' },
  { route: '[locale]/(dev)/dev/editor/sample-image', path: '/ru/dev/editor/sample-image', who: 'admin' },
  { route: '[locale]/(portal)/help/a/[ref]/files/[id]', path: `/ru/help/a/{helpRef}/files/${NO_ID}`, who: 'client' },
  { route: '[locale]/(public)/kb/a/[ref]/files/[id]', path: `/ru/kb/a/{publicRef}/files/${NO_ID}`, who: 'guest' },
  // Лента RSS открытой справки (веха K3, задача Г2): XML без страницы.
  { route: '[locale]/(public)/kb/feed.xml', path: '/ru/kb/feed.xml', who: 'guest' },
  { route: '[locale]/(public)/releases/feed.xml', path: '/ru/releases/feed.xml', who: 'guest' },
  { route: '[locale]/(portal)/ideas/[number]/files/[id]', path: `/ru/ideas/{idea}/files/${NO_ID}`, who: 'client' },
  // Код привязки Telegram создаётся только по переходу со страницы портала: без входа здесь перенаправление.
  { route: '[locale]/(portal)/settings/telegram', path: '/ru/settings/telegram', who: 'guest' },
  // "Продолжить в Telegram или WhatsApp" (CR-12, решение 0526): код привязки только по переходу со страницы обращения.
  { route: '[locale]/(portal)/tickets/[number]/continue', path: '/ru/tickets/SUP-1/continue?via=telegram', who: 'guest' },
  // Код привязки Telegram сотрудника для пересылки (веха C1, CH-29): без входа перенаправление на вход сотрудника.
  { route: `${A}/account/telegram`, path: '/ru/agent/account/telegram', who: 'guest' },
  // Служебные запросы рабочего места (план IMP2, решение 3): без сессии сотрудника 401, POST только JSON со своей страницы.
  { route: 'api/agent/presence', path: '/api/agent/presence?number=1', who: 'admin' },
  { route: 'api/agent/seen', path: '/api/agent/seen', who: 'admin' },
  { route: 'api/agent/care-feed', path: '/api/agent/care-feed', who: 'admin' },
  { route: 'api/agent/care-trend', path: '/api/agent/care-trend', who: 'admin' },
  { route: 'api/agent/care-month', path: '/api/agent/care-month', who: 'admin' },
  { route: 'api/agent/activity', path: '/api/agent/activity', who: 'admin' },
  { route: 'api/agent/unread', path: '/api/agent/unread', who: 'admin' },
  { route: 'api/agent/call-card', path: '/api/agent/call-card', who: 'admin' },
  { route: 'api/agent/palette', path: '/api/agent/palette', who: 'admin' },
  { route: 'api/attachments/[id]', path: `/api/attachments/${NO_ID}`, who: 'client' },
  // Прослушивание записи звонка (веха C7, ТЗ 19.16): без записи и без права - 404 без перенаправления.
  { route: 'api/calls/[id]/recording', path: `/api/calls/${NO_ID}/recording`, who: 'admin' },
  { route: 'api/auth/[...all]', path: '/api/auth/get-session', who: 'guest' },
  // Онлайн-чат (веха C3): без входа 401, сообщение и "печатает" только POST со страницы портала или виджета.
  { route: 'api/chat/messages', path: '/api/chat/messages', who: 'guest' },
  { route: 'api/chat/typing', path: '/api/chat/typing', who: 'guest' },
  { route: 'api/chat/visitor-session', path: '/api/chat/visitor-session', who: 'guest' },
  { route: 'api/chat/visitor-handoff', path: '/api/chat/visitor-handoff', who: 'guest' },
  { route: 'api/chat/visitor-rate', path: '/api/chat/visitor-rate', who: 'guest' },
  { route: 'api/chat/visitor-voice', path: '/api/chat/visitor-voice', who: 'guest' },
  { route: 'api/chat/visitor-widget', path: '/api/chat/visitor-widget', who: 'guest' },
  { route: 'api/csp-report', path: '/api/csp-report', who: 'guest' },
  { route: 'api/embed/form', path: '/api/embed/form', who: 'guest' },
  { route: 'api/embed/help', path: '/api/embed/help?locale=ru', who: 'guest' },
  { route: 'api/embed/whats-new', path: '/api/embed/whats-new?locale=ru', who: 'guest' },
  { route: 'api/embed/help/[number]', path: '/api/embed/help/1?locale=ru', who: 'guest' },
  { route: 'api/embed/help/[number]/media/[fileId]', path: `/api/embed/help/1/media/${NO_ID}`, who: 'guest' },
  { route: 'api/embed/announcements', path: '/api/embed/announcements', who: 'guest' },
  { route: 'api/embed/problems/affected', path: '/api/embed/problems/affected', who: 'guest' },
  { route: 'api/embed/replies', path: '/api/embed/replies', who: 'guest' },
  { route: 'api/embed/session', path: '/api/embed/session', who: 'guest' },
  { route: 'api/embed/solutions/[ref]', path: '/api/embed/solutions/{helpRef}', who: 'guest' },
  { route: 'api/embed/tickets', path: '/api/embed/tickets', who: 'guest' },
  { route: 'api/embed/tickets/[number]', path: '/api/embed/tickets/{clientTicket}', who: 'guest' },
  { route: 'api/embed/unread', path: '/api/embed/unread', who: 'guest' },
  { route: 'api/health', path: '/api/health', who: 'guest' },
  // Страница для Chromium: только POST с короткоживущей подписью фонового процесса.
  { route: 'api/internal/kb-domain', path: '/api/internal/kb-domain?domain=docs.example.com', who: 'guest' },
  { route: 'api/internal/kb-export/print', path: '/api/internal/kb-export/print', who: 'guest' },
  { route: 'api/internal/kb-export/media/[id]', path: `/api/internal/kb-export/media/${NO_ID}`, who: 'guest' },
  { route: 'api/ideas/similar', path: '/api/ideas/similar', who: 'client' },
  // Поиск по справке (веха K4): зона site отвечает посетителю без входа.
  { route: 'api/kb/search', path: '/api/kb/search?q=test&locale=ru&zone=site', who: 'guest' },
  // Отметка выбранной статьи в журнале поиска: только POST, GET отвечает 405 (веха K4, задача 4).
  { route: 'api/kb/search/click', path: '/api/kb/search/click', who: 'guest' },
  // Сигнал просмотра статьи открытой справки: только POST, GET отвечает 405 (веха K8, KB-53).
  { route: 'api/kb/view', path: '/api/kb/view', who: 'guest' },
  { route: 'api/kb/exports', path: '/api/kb/exports', who: 'client' },
  { route: 'api/kb/exports/[id]', path: '/api/kb/exports/00000000-0000-4000-8000-000000000001', who: 'client' },
  { route: 'api/kb/exports/[id]/download', path: '/api/kb/exports/00000000-0000-4000-8000-000000000001/download', who: 'client' },
  { route: 'api/kb/imports', path: '/api/kb/imports', who: 'admin' },
  { route: 'api/kb/api-docs', path: '/api/kb/api-docs', who: 'admin' },
  { route: 'api/kb/site', path: '/api/kb/site', who: 'guest' },
  // Ответ AI по справке (веха K4, задача 7): GET без токена опроса отвечает 400, POST ставит вопрос.
  { route: 'api/kb/answer', path: '/api/kb/answer?zone=site', who: 'guest' },
  // Оценка статьи посетителем (веха K3, задача В1): только POST, GET отвечает 405.
  { route: 'api/kb/feedback', path: '/api/kb/feedback', who: 'guest' },
  { route: 'api/me', path: '/api/me', who: 'guest' },
  // Сервер MCP: только POST по токену AI-сотрудника, GET отвечает 405 (план M8b, решение 4).
  { route: 'api/mcp', path: '/api/mcp', who: 'guest' },
  { route: 'api/ready', path: '/api/ready', who: 'guest' },
  { route: 'api/ready/worker', path: '/api/ready/worker', who: 'guest' },
  { route: 'api/suggest', path: '/api/suggest', who: 'client' },
  { route: 'api/uploads/complete', path: '/api/uploads/complete', who: 'client' },
  { route: 'api/uploads/local', path: '/api/uploads/local', who: 'client' },
  { route: 'api/uploads/presign', path: '/api/uploads/presign', who: 'client' },
  // Поток событий (веха C0): без входа 401.
  { route: 'api/stream', path: '/api/stream?topic=queue', who: 'guest' },
  // Вебхук канала связи (веха C0): неизвестный ключ отвечает 404 без тела.
  { route: 'api/webhooks/channels/[key]', path: '/api/webhooks/channels/unknown-key', who: 'guest' },
  // Вебхук АТС (веха C6): неизвестный ключ отвечает 404 без тела.
  { route: 'api/webhooks/telephony/[key]', path: '/api/webhooks/telephony/unknown-key', who: 'guest' },
  { route: 'api/webhooks/email', path: '/api/webhooks/email', who: 'guest' },
  { route: 'api/webhooks/tracker', path: '/api/webhooks/tracker', who: 'guest' },
];
