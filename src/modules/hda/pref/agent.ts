// Модуль hda, слой pref: AI-сотрудник, сервер MCP, токены, сводки и всплески сигнатур.

// --- AI-сотрудник и сервер MCP (веха M8b, задача 1; FR-AGT-02, 03, 04, 09; план M8b, решения 10, 14, 17, 18, 23) ---

/**
 * Инструменты чтения (FR-AGT-03, решение 17). Каталог закрытый: проверку перечня токена повторяет ограничение базы
 * hda_agent_tokens_c3. Инструментов ответа клиенту, смены статуса, приоритета, исполнителя и других из FR-AGT-05 нет.
 */
export const AGENT_READ_TOOLS = [
  'search_tickets',
  'get_ticket',
  'similar_tickets',
  'sla_risk_tickets',
  'unsolved_signatures',
  'signature_spikes',
  'search_solutions',
  'get_solution',
  'list_candidates',
  'list_known_problems',
  'list_ideas',
  'assistant_metrics',
  // Сохранённые выводы из кода (веха M8c, FR-CODE-08): записи каталога ошибок без выражений.
  'search_code_catalog',
  // Пробелы в знаниях без примеров запросов (веха K8, KB-56; решение 0259).
  'list_kb_gaps',
] as const;
/**
 * Инструменты записи (FR-AGT-04, решение 18): только то, что видят сотрудники. code_catalog_upsert: отчёт о
 * сканировании кода черновиками каталога ошибок (веха M8c, решение 3 плана M8c). draft_article: черновик статьи трёх
 * видов во "Внутреннем" (веха K8, KB-56; решение 0259).
 */
export const AGENT_WRITE_TOOLS = ['add_internal_note', 'draft_solution', 'draft_known_problem', 'create_report', 'code_catalog_upsert', 'submit_code_analysis', 'draft_article'] as const;
export const AGENT_TOOLS = [...AGENT_READ_TOOLS, ...AGENT_WRITE_TOOLS] as const;
export type AgentReadTool = (typeof AGENT_READ_TOOLS)[number];
export type AgentWriteTool = (typeof AGENT_WRITE_TOOLS)[number];
export type AgentTool = (typeof AGENT_TOOLS)[number];
/**
 * Инструменты, которые читают обращения или пишут в них (план MR3, задача О; решение 0360). Токен с code_catalog_upsert
 * вместе с ними выпускается только с подтверждением администратора, в журнал аудита пишется предупреждение: отчёт о
 * коде и переписка клиентов в одном токене расширяют утечку при его потере. Запрета нет, решение за командой агентов.
 */
export const AGENT_TICKET_TOOLS = ['search_tickets', 'get_ticket', 'similar_tickets', 'sla_risk_tickets', 'add_internal_note', 'submit_code_analysis'] as const satisfies readonly AgentTool[];
export const mixesCatalogWithTickets = (tools: readonly string[]): boolean =>
  tools.includes('code_catalog_upsert') && tools.some((tool) => (AGENT_TICKET_TOOLS as readonly string[]).includes(tool));
/** Перечень токена запуска по обращению (FR-AGT-12, решение 15): чтение обращения и одна заметка. */
export const AGENT_RUN_TOOLS = ['get_ticket', 'add_internal_note'] as const satisfies readonly AgentTool[];
/** Перечень токена запуска анализа по коду (веха M8c, решение 19): обращение, сохранённые выводы и одна заметка анализа. */
export const AGENT_CODE_RUN_TOOLS = ['get_ticket', 'search_code_catalog', 'submit_code_analysis'] as const satisfies readonly AgentTool[];

/** Итог вызова в журнале вызовов (решение 14). */
export const AGENT_CALL_STATUSES = ['ok', 'refused', 'invalid', 'rate_limited', 'error'] as const;
export type AgentCallStatus = (typeof AGENT_CALL_STATUSES)[number];

/** Виды сводок (решение 23): утренняя, гигиена решений, идеи, сканирование кода (M8c). */
export const REPORT_KINDS = ['morning', 'kb_hygiene', 'ideas', 'code_scan'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
/** Числа сводки для сообщения в чат команды (решение 24): только эти ключи, текст агента в чат не попадает. */
export const REPORT_CHAT_KEYS = ['new_tickets', 'ai_resolved', 'handed_off', 'sla_risk'] as const;
export type ReportChatKey = (typeof REPORT_CHAT_KEYS)[number];
/** Не больше стольких номеров обращений в сообщении чата команды. */
export const REPORT_CHAT_TICKETS_MAX = 20;
/** Пределы текстов записей агента (решение 18). */
export const AGENT_NOTE_MAX = 4000;
export const AGENT_RUN_NOTE_MAX = 2000;
export const AGENT_TITLE_MAX = 200;
export const AGENT_BODY_MAX = 20_000;
export const REPORT_STATUSES = ['unverified', 'reviewed'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/** Значение токена: приставка и 32 случайных байта base64url (решение 10). */
export const AGENT_TOKEN_PREFIX = 'hub_at_';
export const AGENT_TOKEN_BYTES = 32;
/** Срок токена обязателен и не больше 365 суток (решение 10, проверка базы в t_hda_agent_tokens_guard). */
export const AGENT_TOKEN_MAX_DAYS = 365;
/** Суточный предел вызовов: по умолчанию 2000, не больше 10000 (экран 8.12). */
export const AGENT_DAILY_LIMIT_DEFAULT = 2000;
export const AGENT_DAILY_LIMIT_MAX = 10_000;
export const AGENT_TOKEN_NAME_MAX = 80;
/** Не больше стольких сетей в списке адресов токена (проверка базы hda_agent_tokens_c4). */
export const AGENT_ALLOWED_IPS_MAX = 50;
/** Журнал вызовов токена на экране: страницами по столько строк (решение 28). */
export const AGENT_CALLS_PAGE = 50;
/** Настройки AI-сотрудника в hdc_settings: служебный чат команды для сообщений по сводкам (решение 24). */
export const AGENT_SETTINGS = { teamChatId: 'agent.team_chat_id', spikeOrgCount: 'agent.spike_org_count', spikeWindowMinutes: 'agent.spike_window_minutes' } as const;
/** Всплеск сигнатуры (решение 25): порог разных организаций и окно в минутах, по умолчанию 3 за 60 минут. */
export const SPIKE_DEFAULTS = { orgCount: 3, windowMinutes: 60 } as const;
export const SPIKE_LIMITS = { orgCount: { min: 2, max: 100 }, windowMinutes: { min: 5, max: 1440 } } as const;
/** Повтор всплеска той же сигнатуры не раньше чем через столько часов. */
export const SPIKE_REPEAT_HOURS = 24;
/** Идентификатор чата Telegram: число, у групп и каналов со знаком минус. */
export const TELEGRAM_CHAT_ID = /^-?\d{5,15}$/;
