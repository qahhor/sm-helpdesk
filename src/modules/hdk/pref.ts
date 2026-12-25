// Модуль hdk, слой pref: константы и коды знаний (docs/naming.md, раздел 5; план M5, задача 2).

/** Роли этапа 1 для сводки промахов подсказки (вне пространств, как app.kb_can_publish). Статьи: уровень 4 в пространстве. */
export const KB_PUBLISHER_ROLES = ['agent_l2', 'care', 'admin'] as const;

/** Вид статьи (KB-34, веха K0, решение 0191): правила вида в ARTICLE_TYPE_RULES. На этапе 1 было только решение. */
export const ARTICLE_TYPES = ['solution', 'instruction', 'faq', 'release_note', 'regulation', 'ai_fragment'] as const;
export type ArticleType = (typeof ARTICLE_TYPES)[number];
/** Виды черновика AI-сотрудника (веха K8, KB-56; решение 0259, ответ 3): только во "Внутреннем", база держит то же. */
export const AGENT_DRAFT_TYPES = ['solution', 'instruction', 'faq'] as const satisfies readonly ArticleType[];
export type AgentDraftType = (typeof AGENT_DRAFT_TYPES)[number];
/** Зоны просмотра статьи (веха K8, KB-53; миграция 0254): рабочее место, кабинет, открытая справка, виджет. */
export const ARTICLE_VIEW_ZONES = ['agent', 'cabinet', 'public', 'widget'] as const;
export type ArticleViewZone = (typeof ARTICLE_VIEW_ZONES)[number];
/** Срок хранения просмотров (решение 0259, ответ 4), как журнала поиска и исходов подсказки. */
export const ARTICLE_VIEWS_KEEP_MONTHS = 13;
/**
 * Сроки служебных данных знаний (разбор модуля hdk, план MR2, пункт Е; решение 0330, утверждены владельцем): отчёты
 * качества, запуски импорта и учтённые оценки 13 месяцев, отметки обхода ссылок 90 дней, файл импорта в базе и строка
 * истёкшей выгрузки 30 дней.
 */
/** Частей статьи в одном вызове сервиса векторов (HDK1 М1, решение 0513): ниже предела TEI по умолчанию (32). */
export const KB_EMBED_BATCH = 16;
/** Сколько подряд отказов сервиса векторов останавливают ночную сверку (HDK1 М2): остальное догонит следующая ночь. */
export const KB_RECONCILE_BREAKER = 3;
export const KB_SERVICE_KEEP = { months: 13, linkSweepDays: 90, importFileDays: 30, expiredExportDays: 30 } as const;
/** Кому видна опубликованная статья (KB-01): всем, вошедшим клиентам, только сотрудникам. public с вехи K0 (решение 0190). */
export const KB_AUDIENCES = ['internal', 'clients', 'public'] as const;
export type KbAudience = (typeof KB_AUDIENCES)[number];
/** Что ищут от имени клиента подсказка, помощник первой линии и виджет (ТЗ 18.5): публичное и для клиентов. */
export const CLIENT_AUDIENCES = ['public', 'clients'] as const satisfies readonly KbAudience[];
/** Аудитории, которые сотрудник ставит в K0 (решение 0190, решение владельца 0188, пункт 5): public только с K2. */
export const STAFF_AUDIENCES = ['internal', 'clients'] as const satisfies readonly KbAudience[];
export const ARTICLE_STATUSES = ['active', 'archived'] as const;
export type ArticleStatus = (typeof ARTICLE_STATUSES)[number];
/**
 * Состояния версии (ТЗ 18.8, строка 4363; веха K2, задача 1): черновик, на проверке, утверждена, запланирована,
 * опубликована, заменена, отклонена. Переходы в src/modules/hdk/flow.ts и в триггере базы (миграция 0160).
 */
export const VERSION_STATES = ['draft', 'in_review', 'approved', 'scheduled', 'published', 'superseded', 'rejected'] as const;
export type VersionState = (typeof VERSION_STATES)[number];
/** Рабочие состояния: такая версия у языка одна (индекс hdk_article_versions_u3, решение 2 плана K2). */
export const WORKING_STATES = ['draft', 'in_review', 'approved'] as const satisfies readonly VersionState[];
/** Состояние последней задачи модели для языка статьи (миграция 0073; план M5, задачи 6 и 7). */
export const AI_JOB_STATUSES = ['pending', 'ready', 'not_confident', 'failed', 'limited', 'unavailable', 'disabled', 'skipped'] as const;
export type AiJobStatus = (typeof AI_JOB_STATUSES)[number];
export const TRANSLATION_STATUSES = ['machine', 'reviewed', 'outdated'] as const;
export type TranslationStatus = (typeof TRANSLATION_STATUSES)[number];
export const FILE_MIMES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type FileMime = (typeof FILE_MIMES)[number];
export const FILE_SCAN_STATUSES = ['pending', 'clean', 'infected', 'rejected'] as const;
export type FileScanStatus = (typeof FILE_SCAN_STATUSES)[number];
export const SEARCH_KINDS = ['article', 'idea'] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];
export const DEFLECTION_OUTCOMES = ['helped', 'not_helped', 'ticket_created', 'left'] as const;
export type DeflectionOutcome = (typeof DEFLECTION_OUTCOMES)[number];
export const DEFLECTION_ZONES = ['portal', 'widget'] as const;
export type DeflectionZone = (typeof DEFLECTION_ZONES)[number];

/** Заголовок решения: до 200 знаков. */
export const TITLE_MAX = 200;
/** Самый большой номер статьи, который принимает ввод. */
export const ARTICLE_NUMBER_MAX = 999_999_999_999;

/** Автосохранение черновика раз в 5 секунд (UX-W-04). */
export const AUTOSAVE_INTERVAL_MS = 5000;
/** Предел длины метки версии строки: текст timestamptz из базы. */
export const REVISION_MAX = 64;
/** Статусы решения в списке /agent/solutions: черновик без публикации, опубликовано, в архиве. */
export const SOLUTION_LIST_STATUSES = ['draft', 'published', 'archived'] as const;
export type SolutionListStatus = (typeof SOLUTION_LIST_STATUSES)[number];
/** Сколько строк показывает список решений за раз. */
export const SOLUTION_LIST_LIMIT = 200;
/**
 * Список на пересмотр (FR-SOL-19, план M5, решение 18): доля "не помогло" выше 40% при не менее чем 10 исходах.
 * Тот же порог задача 11 покажет на странице показателей.
 */
export const REVIEW_MIN_OUTCOMES = 10;
export const REVIEW_NOT_HELPED_PERCENT = 40;
/** Ключи хранилища файлов решений: карантин до проверки и постоянное место (решение 16). */
export const fileQuarantineKey = (fileId: string): string => `quarantine/kb/${fileId}`;
/** Настройка администратора: домены, на которые можно ссылаться из решения (FR-SOL-04). */
export const ALLOWED_DOMAINS_SETTING = 'kb.allowed_domains';
/** Сколько доменов принимает настройка. */
export const ALLOWED_DOMAINS_MAX = 50;

// --- Подсказка решений (план M5, задача 10; ТЗ 11.6, FR-SOL-08..14, решения 5, 8, 13, 17) ---

/** Сколько мест даёт каждый из трёх списков гибридного поиска (ТЗ 11.6). */
export const SEARCH_LIST_LIMIT = 20;
/** Смысловой список: косинусное расстояние меньше порога (начальный 0.45, решение 17; подбирается в задаче 11). */
export const SEMANTIC_MAX_DISTANCE = 0.45;
/**
 * Смысловой список (план HDK2, М3): индекс HNSW отдаёт столько ближайших строк индекса, из них по статье и языку берётся
 * лучшая часть. С запасом на части (до 5 на статью) и языки (до 3) при пределе списка в 20 статей.
 */
export const SEMANTIC_CANDIDATES = 300;
/**
 * Номер правила деления статьи на части (parts.ts; план HDK2, М29). Строка индекса помнит его: сверка не читает документ
 * копии, если копия не менялась и правило то же. Сменил правило деления: подними номер, и ночная сверка перестроит индекс.
 */
export const PARTS_RULE_VERSION = 1;
/** Обращений-источников на экране статьи без "Показать все" (план HDK2, М18). */
export const SOURCE_THREADS_SHOWN = 5;
/** Сколько обращений-источников читаются сразу (каждое своей транзакцией). */
export const SOURCE_THREADS_AT_ONCE = 3;
/**
 * Показатели статьи (план HDK2, М20): события последних METRICS_LIVE_DAYS суток и сегодняшнего дня показ считает сам,
 * более ранние берёт из ночного свода. Ночь пересчитывает METRICS_ROLLUP_DAYS дней перед живым окном (поздние
 * записи) и досчитывает не больше METRICS_BACKFILL_DAYS пропущенных дней.
 */
export const METRICS_LIVE_DAYS = 2;
export const METRICS_ROLLUP_DAYS = 3;
export const METRICS_BACKFILL_DAYS = 60;
/** Смысловое совпадение настолько близкое, что документ уверенный и из одного списка (решение 17). */
export const SEMANTIC_STRONG_DISTANCE = 0.25;
/** Триграммный список: сходство заголовка и запроса не ниже порога. */
export const TRIGRAM_MIN_SIMILARITY = 0.5;
/** Прибавка за совпадение модуля: множитель к оценке (решение 17). */
export const MODULE_BOOST = 1.1;
/** Множитель статей модулей Smartup организации клиента в выдаче справки (план EXT1-4, KX-1, решение 0344). */
export const ORG_MODULE_BOOST = 1.1;
/** Не больше трёх решений в подсказке (FR-SOL-08). */
export const SUGGEST_MAX = 3;
/** Сколько показанных решений помнит строка исходов сессии формы (ограничение hdk_deflection_events_c5, миграция 0077). */
export const SHOWN_PER_SESSION_MAX = 50;
/** Длина запроса подсказки: от 3 до 500 знаков (решение 13). */
export const SUGGEST_QUERY_MIN = 3;
export const SUGGEST_QUERY_MAX = 500;
/** Блок подсказки появляется через 400 мс после последнего символа (экран 8.3). */
export const SUGGEST_DEBOUNCE_MS = 400;
/** Вектор запроса ждём не дольше 150 мс, потом подсказка идёт без смыслового поиска (решение 5). */
export const QUERY_EMBED_TIMEOUT_MS = 150;
/** "Встречалось у N клиентов" показывается от трёх организаций (решение 8). */
export const ORG_COUNT_MIN = 3;

// --- Пространства, разделы, уровни доступа и виды статей (веха K0, задачи 2 и 3; ТЗ 18.5, KB-25, KB-33, KB-34;
// решения 0188 и 0191) ---

/** Постоянные коды трёх пространств по умолчанию (миграция 0144): Справка, Для клиентов, Внутреннее. */
export const SPACE_CODES = ['help', 'clients', 'internal'] as const;
export type SpaceCode = (typeof SPACE_CODES)[number];
/** Код пространства: строчная латиница, цифры и подчёркивание (ограничение hdk_spaces_c1). */
export const SPACE_CODE_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;
/** Самая широкая аудитория статей пространства (hdk_spaces_c2). */
export const SPACE_AUDIENCES = ['internal', 'clients', 'public'] as const;
export type SpaceAudience = (typeof SPACE_AUDIENCES)[number];
/** Вид базы (план HDK3, часть В): статьи или документация API из спецификации. */
export const SPACE_KINDS = ['help', 'api'] as const;
export type SpaceKind = (typeof SPACE_KINDS)[number];
/** Уровни доступа к пространству (ТЗ 18.5): уровень N включает права всех уровней ниже. */
export const KB_LEVELS = { none: 0, reader: 1, author: 2, reviewer: 3, publisher: 4, manager: 5 } as const;
export type KbLevel = (typeof KB_LEVELS)[keyof typeof KB_LEVELS];
export const KB_LEVEL_MAX = 5;
/** Роли сотрудников, у которых есть запись уровня в пространстве (hdk_space_members_c2). */
/** sales: роль продаж читает справку, в том числе внутреннюю (EXT1-5, решение 0348; миграция 0328). */
export const KB_SPACE_ROLES = ['agent_l1', 'agent_l2', 'care', 'product', 'admin', 'sales'] as const;
export type KbSpaceRole = (typeof KB_SPACE_ROLES)[number];
/** Уровни ролей K0, одинаковые во всех пространствах (права этапа 1, решение 0188, пункт 4; миграция 0144). */
export const K0_ROLE_LEVELS: Record<KbSpaceRole, KbLevel> = { agent_l1: 2, agent_l2: 4, care: 4, product: 1, admin: 5, sales: 1 };
/**
 * Уровни ролей по умолчанию с вехи K2 (ТЗ 18.5, строки 4229-4236; решение владельца 0220, пункт 2, вариант Б;
 * решение 0211): по таблице 18.5, но agent_l1 во "Внутреннем" остаётся автором. Те же числа пишет миграция 0163;
 * продажи читают все три (миграция 0328).
 */
export const DEFAULT_ROLE_LEVELS: Record<SpaceCode, Record<KbSpaceRole, KbLevel>> = {
  help: { agent_l1: 2, agent_l2: 3, care: 4, product: 3, admin: 5, sales: 1 },
  clients: { agent_l1: 2, agent_l2: 4, care: 4, product: 3, admin: 5, sales: 1 },
  internal: { agent_l1: 2, agent_l2: 4, care: 4, product: 1, admin: 5, sales: 1 },
};
/** Уровни ролей нового пространства: как у пространства по умолчанию с той же аудиторией (решение 0211). */
export function defaultRoleLevels(maxAudience: SpaceAudience): Record<KbSpaceRole, KbLevel> {
  return DEFAULT_ROLE_LEVELS[maxAudience === 'public' ? 'help' : maxAudience];
}
/**
 * Правило согласования нового пространства по аудитории (KB-43, решение 80; план HDK2, Б12): открытое пространство
 * (отдельная справка) как Справка, два шага, автор сам не публикует, последний шаг Customer Care; закрытое как прежде.
 */
export function defaultApprovalPolicy(maxAudience: SpaceAudience): { steps: number; self_publish: boolean; final_roles?: KbSpaceRole[] } {
  return maxAudience === 'public' ? { steps: 2, self_publish: false, final_roles: ['care'] } : { steps: 1, self_publish: true };
}
/** Разделы до трёх уровней вложенности (KB-33, триггер t_hdk_sections_guard). */
export const SECTION_DEPTH_MAX = 3;
/** Название пространства и раздела до 120 знаков, описание пространства до 500. */
export const SPACE_NAME_MAX = 120;
export const SPACE_DESCRIPTION_MAX = 500;
/** Описание раздела до 300 знаков (план IMP2, решение 10; ограничение hdk_section_translations_c4). */
export const SECTION_DESCRIPTION_MAX = 300;
/** Правило согласования (KB-43): шагов от 1 до 3. Хранится с K0, действует с K2. Схема правила: src/modules/hdk/policy.ts. */
export const APPROVAL_STEPS_MAX = 3;
/**
 * Срок актуальности пространства (KB-21, KB-09 "раз в заданный срок"; решение 16 плана K2, решения 0211 и 0220, п. 7):
 * hdk_spaces.review_period_days от 30 до 730 суток, по умолчанию 180; пусто: без напоминания.
 */
export const REVIEW_PERIOD_DAYS_DEFAULT = 180;
export const REVIEW_PERIOD_DAYS_MIN = 30;
export const REVIEW_PERIOD_DAYS_MAX = 730;

/**
 * Правила вида статьи (KB-34). audiences: какие аудитории допускает вид (regulation только internal, это проверяет и
 * база ограничением hdk_articles_c12). requiresModule, requiresSteps: обязательные поля публикации. template: заготовка
 * нового документа (template.ts). Поля "коротко" и версия продукта добавят K1 и K6, полные шаблоны K1 (KB-31).
 */
export const ARTICLE_TYPE_RULES: Record<ArticleType, { audiences: readonly KbAudience[]; requiresModule: boolean; requiresSteps: boolean; template: 'solution' | 'steps' | 'blank' }> = {
  solution: { audiences: ['internal', 'clients'], requiresModule: true, requiresSteps: true, template: 'solution' },
  instruction: { audiences: ['internal', 'clients'], requiresModule: false, requiresSteps: true, template: 'steps' },
  faq: { audiences: ['internal', 'clients'], requiresModule: false, requiresSteps: false, template: 'blank' },
  release_note: { audiences: ['internal', 'clients'], requiresModule: false, requiresSteps: false, template: 'blank' },
  regulation: { audiences: ['internal'], requiresModule: false, requiresSteps: false, template: 'blank' },
  ai_fragment: { audiences: ['internal', 'clients'], requiresModule: false, requiresSteps: false, template: 'blank' },
};

/** Теги (веха K0, задача 4; решение 0192): название до 60 знаков на языке (hdk_tags_c1, c2), у статьи до 20 тегов. */
export const TAG_NAME_MAX = 60;
export const ARTICLE_TAGS_MAX = 20;

// --- Веха K1, задача 2: версии, поле "коротко", версия Smartup (KB-02, KB-61; решение 0202) ---

/** Поле "коротко": до 300 знаков (hdk_article_versions_c7, hdk_published_c9) и не больше двух предложений (код). */
export const SUMMARY_MAX = 300;
export const SUMMARY_SENTENCES_MAX = 2;
/**
 * Обязательность поля "коротко" при публикации (решение владельца 0220, пункт 6; решение 0209): пустое поле закрывает
 * публикацию всех видов, кроме ai_fragment. false вернул бы пункт готовности к предупреждению.
 */
export const SUMMARY_REQUIRED = true;
/** Версия Smartup, для которой актуальна статья: 5.12 или 5.12.3 (hdk_article_versions_c8, hdk_published_c10). */
export const RELEASE_SUBJECT_MARK = '[...]';
export const PRODUCT_VERSION_PATTERN = /^[0-9]{1,2}\.[0-9]{1,3}(\.[0-9]{1,4})?$/;
export const PRODUCT_VERSION_MAX = 12;
/** Что изменилось в версии, для истории: до 500 знаков (hdk_article_versions_c9). */
export const CHANGE_NOTE_MAX = 500;

// --- Веха K1, задача 3: блокировка черновика (KB-45; решение 0203) ---

/** Блокировка истекает через 2 минуты без сохранения или сигнала редактора. */
export const LOCK_TTL_MS = 120_000;
/** Сигнал открытого редактора держателя: раз в 30 секунд. */
export const LOCK_HEARTBEAT_MS = 30_000;
/** Второй сотрудник проверяет, свободен ли черновик, раз в 5 секунд, пока ждёт передачи. */
export const LOCK_POLL_MS = 5_000;

// --- EXT1-4c: правка статьи вдвоём (KX-5; решение 0346) ---

/** Строка соавтора и занятый им блок действуют минуту после сигнала: ушедший освобождает блок быстро. */
export const EDITOR_TTL_MS = 60_000;
/** Сигнал присутствия редактора: раз в 20 секунд и при переходе в другой блок. */
export const EDITOR_PRESENCE_MS = 20_000;
// --- Шаблоны статей (веха K1, задача 5; KB-31, UX-W-12; решение 0205) ---

/** Виды с шаблоном (hdk_templates_c1): у ai_fragment шаблона нет (KB-28 в K4). */
export const TEMPLATE_TYPES = ['solution', 'instruction', 'faq', 'release_note', 'regulation'] as const satisfies readonly ArticleType[];
export type TemplateType = (typeof TEMPLATE_TYPES)[number];
/** Название шаблона до 120 знаков (hdk_templates_c3), порядок от 0 до 10000 (c5). */
export const TEMPLATE_NAME_MAX = 120;
export const TEMPLATE_POSITION_MAX = 10_000;

// --- Заметки для сотрудников (веха K1, задача 7; KB-38; решение 0207) ---

/** Заметка до 5000 знаков (hdk_staff_notes_c1); на экране статьи до 200 заметок. */
export const STAFF_NOTE_MAX = 5000;
export const STAFF_NOTES_LIMIT = 200;

// --- Список статей базы знаний (веха K1, задача 9; ТЗ 18.9; решение 18 плана K1) ---

/** Сколько строк показывает список /agent/kb за раз; поиск по заголовку до 200 знаков. */
export const KB_LIST_LIMIT = 200;
export const KB_LIST_QUERY_MAX = 200;
/** Статус языка в списке: нет, только черновик, опубликован, опубликован машинный, устарел после правки оригинала. */
export const KB_LANGUAGE_STATES = ['none', 'draft', 'published', 'machine', 'outdated'] as const;
export type KbLanguageState = (typeof KB_LANGUAGE_STATES)[number];

// --- Повторно используемые блоки (веха K1, задача 6; KB-27, KB-66; решение 0206) ---

/** Название блока до 120 знаков (hdk_reusable_blocks_c1); блоков в списке до 200. */
export const REUSABLE_NAME_MAX = 120;
export const REUSABLE_LIST_LIMIT = 200;

// --- Согласование (веха K2, поток А: задачи 2 и 6; ТЗ 18.7, 18.8 строки 4376-4377; решения 4-8, 19 плана K2) ---

/** Вид строки рецензии: шаг правила, самопубликация по правилу в один шаг, последующая проверка срочной правки. */
export const REVIEW_KINDS = ['step', 'self', 'follow_up'] as const;
export type ReviewKind = (typeof REVIEW_KINDS)[number];
/** Состояние строки рецензии (hdk_reviews_c2). */
export const REVIEW_STATES = ['requested', 'approved', 'changes_requested', 'reset', 'cancelled'] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];
/** Состояние строки рецензии блока публичной статьи (hdk_reusable_block_reviews_c1; W15, решение 0225). */
export const BLOCK_REVIEW_STATES = ['requested', 'approved', 'changes_requested', 'cancelled'] as const;
export type BlockReviewState = (typeof BLOCK_REVIEW_STATES)[number];
/** Замечание и ответ рецензии до 2000 знаков (hdk_review_comments_c1). */
export const REVIEW_COMMENT_MAX = 2000;
/** Правило Справки по умолчанию (миграция 0161; решение 0220): два шага, последний утверждает care (решение 80 ТЗ). */
export const HELP_DEFAULT_POLICY = { steps: 2, self_publish: false, final_roles: ['care'] } as const;

// Веха K2, поток Г (задачи 7 и 8; решения 0214, 0215).
/** Строк в группе "Мои задачи" (UX-W-10): больше открывается списком статей. */
export const TASKS_GROUP_LIMIT = 50;
/** Статей в одном массовом действии (KB-55, решение 20 плана K2). */
export const BULK_MAX = 200;
export const BULK_ACTIONS = ['move', 'owner', 'tag', 'verify'] as const;
export type BulkAction = (typeof BULK_ACTIONS)[number];
/** Почему статья не вошла в массовое действие: не видна, нет уровня, не помещается в пространство, владелец без уровня автора. */
export const BULK_REFUSALS = ['not_found', 'forbidden', 'conflict', 'owner_level'] as const;
export type BulkRefusal = (typeof BULK_REFUSALS)[number];

// --- Публикация и актуальность (веха K2, поток В: задачи 4 и 5; KB-21, KB-24, KB-44; решения 10-12, 16, 17 плана K2) ---

/** Дата отложенной публикации не раньше чем через 5 минут (решение 11 плана K2). */
export const SCHEDULE_MIN_LEAD_MS = 5 * 60_000;
/** Дата архива и отложенной публикации не дальше двух лет. */
export const SCHEDULE_MAX_AHEAD_MS = 2 * 366 * 24 * 60 * 60_000;
/**
 * Сроки согласования (вопросы 4 и 5 плана K2, решения 0213 и 0220, п. 7, сроки подтверждены владельцем): последующая проверка срочной правки за 3
 * рабочих дня по рабочему календарю. Срок актуальности задаёт пространство (review_period_days, решение 0211; по
 * умолчанию REVIEW_PERIOD_DAYS_DEFAULT), у статей, опубликованных до K2, от даты выкладки (миграция 0165).
 */
export const FOLLOW_UP_WORKING_DAYS = 3;
/** Задача актуальности, не закрытая 14 суток, уходит управляющим пространства один раз (SK7, ТЗ 4306). */
export const VERIFY_ESCALATION_DAYS = 14;
/** Сколько просроченных статей задача kb.freshness помечает одной транзакцией (W15, строка A2.4; долг K2 B12). */
export const FRESHNESS_BATCH = 200;
/** Причины пометки "требует проверки" (hdk_articles_c14): срок истёк, релиз модуля (K6), отзывы (K3), вручную. */
export const NEEDS_REVIEW_REASONS = ['expired', 'release', 'feedback', 'manual'] as const;
export type NeedsReviewReason = (typeof NEEDS_REVIEW_REASONS)[number];
/** Часовой пояс календарных дат актуальности ("проверена до") и рабочих дней последующей проверки. */
export const KB_DAY_TIME_ZONE = 'Asia/Tashkent';

// --- Медиатека и персональные данные на снимках (веха K1, задачи 4 и 8; KB-41, KB-59, UX-W-18; решения 0204, 0208) ---

/** Новое изображение медиатеки до 5 МБ (KB-59, как в ТЗ; решение владельца 0220, пункт 8). Перенесённые изображения этапа 1 до 10 МБ остаются. */
export const MEDIA_MAX_BYTES = 5 * 1024 * 1024;
/** Описание изображения на языке до 300 знаков (hdk_media_c6). */
export const MEDIA_ALT_MAX = 300;
/** Описание изображения по языкам: пустой язык не хранится. */
export type MediaAlt = Partial<Record<'ru' | 'uz' | 'en', string>>;
/** Сколько строк показывает медиатека за раз. */
export const MEDIA_LIST_LIMIT = 200;
/** Ключи хранилища изображения медиатеки: карантин до проверки (тот же, что у файлов решения) и постоянное место (ключи хранилища начинаются с quarantine или files). */
export const mediaQuarantineKey = (mediaId: string): string => `quarantine/kb/${mediaId}`;
export const mediaStorageKey = (mediaId: string): string => `files/kb/media/${mediaId}`;
/**
 * Ключи хранилища, которые удаляются вместе с изображением (решение 0218): карантин и постоянный ключ медиатеки, у
 * перенесённого файла решения этапа 1 его ключ files/kb/<статья>/<id>. Чужой ключ строки (записанный в обход) не
 * удаляется никогда.
 */
export function ownMediaKeys(mediaId: string, storageKey: string): string[] {
  const id = mediaId.toLowerCase();
  const keys = [mediaQuarantineKey(id), mediaStorageKey(id)];
  if (new RegExp(`^files/kb/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/${id}$`).test(storageKey)) keys.push(storageKey);
  return keys;
}
/** Префикс постоянных ключей: новые изображения (files/kb/media/<id>) и перенесённые файлы решений этапа 1 (files/kb/<статья>/<id>). */
export const MEDIA_STORED_PREFIXES = ['files/kb/'] as const;
/** Состояние поиска персональных данных на снимке (hdk_media_c10). */
export const OCR_STATUSES = ['pending', 'clean', 'found', 'skipped', 'failed'] as const;
export type OcrStatus = (typeof OCR_STATUSES)[number];
/** Что ищется на снимке: то же, что в тексте статьи (findInText), без серверов и путей. */
export const OCR_FINDING_KINDS = ['phone', 'email', 'inn', 'pinfl'] as const;
export type OcrFindingKind = (typeof OCR_FINDING_KINDS)[number];
/** Прямоугольник находки в долях стороны снимка (0..1): разметка переводит его в точки холста. */
export type OcrBox = { x: number; y: number; w: number; h: number };
/** Находка без распознанного текста (hdk_media_c11). */
export type OcrFinding = { kind: OcrFindingKind; box: OcrBox };
/** Находок на одном снимке не больше 200: остальные не сохраняются (предложение размыть уже есть). */
export const OCR_FINDINGS_MAX = 200;
/** Заменённый размытым снимок без использований удаляет уборка через сутки. */
export const MEDIA_REPLACED_TTL_MS = 24 * 60 * 60 * 1000;

// --- Веха K3 "Чтение", задача 0: договор потоков (решения 5, 8-10 плана K3). Потоки берут перечни отсюда и не правят
// блок; своё добавляют в конец файла. ---

/**
 * Виды статей, которые читатель открывает страницей справки и кабинета (решение 5 плана K3): без фрагмента для AI
 * (KB-28) и регламента. Фильтр стоит в функциях чтения ядра (core/reader.ts), а не в страницах.
 */
export const READER_TYPES = ['solution', 'instruction', 'faq', 'release_note'] as const satisfies readonly ArticleType[];
export type ReaderType = (typeof READER_TYPES)[number];
/**
 * Виды, которые открывает читателем сотрудник (план HDK3, часть Б): к видам справки добавлен регламент, он всегда
 * внутренний (hdk_articles_c12). Фрагмент для AI остаётся в редакторе: статьёй он не читается (KB-28).
 */
export const STAFF_READER_TYPES = [...READER_TYPES, 'regulation'] as const satisfies readonly ArticleType[];
export type StaffReaderType = (typeof STAFF_READER_TYPES)[number];
/** Вид статьи, созданной одним нажатием из дерева (план HDK3, А2): шаги без обязательного модуля. */
export const QUICK_ARTICLE_TYPE = 'instruction' satisfies ArticleType;
/** Причина плохой оценки статьи (KB-62; hdk_feedback, миграция 0188): устарела, непонятно, не мой случай, не помогло. */
export const FEEDBACK_REASONS = ['outdated', 'unclear', 'not_my_case', 'did_not_help'] as const;
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number];
/** Состояние комментария клиента (KB-04, KB-60; hdk_comments, миграция 0189): ждёт модерации, опубликован, отклонён. */
export const COMMENT_STATES = ['pending', 'published', 'rejected'] as const;
export type CommentState = (typeof COMMENT_STATES)[number];
/** Свободный текст клиента к оценке (решение 9 плана K3; hdk_feedback_c3). */
export const FEEDBACK_COMMENT_MAX = 500;
/** Плохих оценок разных читателей за FEEDBACK_WINDOW_DAYS суток, после которых статья "требует проверки" (KB-62). */
export const FEEDBACK_BAD_THRESHOLD = 3;
export const FEEDBACK_WINDOW_DAYS = 30;
/** Сколько оценок задача kb.feedback_apply учитывает одной транзакцией. */
export const FEEDBACK_APPLY_BATCH = 500;
/** Длина комментария клиента к статье (KB-60; hdk_comments_c1). */
export const COMMENT_BODY_MAX = 2000;
/** Длина причины отклонения комментария модератором (hdk_comments_c3). */
export const COMMENT_REJECT_REASON_MAX = 500;
/** Уровень в пространстве статьи, с которого сотрудник модерирует комментарии (ТЗ 18.8, kb_comments). */
export const COMMENT_MODERATION_LEVEL = 3;
/** Сколько комментариев показывает страница статьи и очередь модерации. */
export const COMMENTS_PAGE_LIMIT = 100;

// --- Веха K4 "Поиск и ответы AI", задача 0: договор потоков (решения 7, 9, 16 плана K4; ТЗ 18.8). Потоки берут
// перечни отсюда и не правят блок; своё добавляют в конец файла. ---

/**
 * Виды, которых нет в списках, выдаче, подсказках и которые не открываются страницей клиенту и посетителю (KB-28,
 * решение 16 плана K4, решение владельца 0229, п. 3). В поиске помощника первой линии и ответа AI они участвуют.
 */
export const UNLISTED_TYPES = ['ai_fragment'] as const satisfies readonly ArticleType[];
/** Вид показывается в списках и выдаче. K3 применяет в списках, разделах, ленте, карте сайта и на странице статьи. */
export function isListedType(type: ArticleType): boolean {
  return !(UNLISTED_TYPES as readonly ArticleType[]).includes(type);
}
/** Зона поиска по справке в журнале поиска (ТЗ 18.8, kb_search_log.zone): открытая справка, кабинет, виджет. */
export const KB_SEARCH_ZONES = ['site', 'portal', 'widget'] as const;
export type KbSearchZone = (typeof KB_SEARCH_ZONES)[number];
/** Вид спрашивающего в журнале поиска и ответах: посетитель или клиент. Пользователя и организации в строке нет. */
export const KB_ACTOR_KINDS = ['public', 'client'] as const;
export type KbActorKind = (typeof KB_ACTOR_KINDS)[number];
/** Журнал поиска ведёт и поиск сотрудника в рабочем месте (план HDK3, Б2; миграция 0602): своя зона и свой вид. */
export const SEARCH_LOG_ZONES = [...KB_SEARCH_ZONES, 'agent'] as const;
export type SearchLogZone = (typeof SEARCH_LOG_ZONES)[number];
export const SEARCH_LOG_ACTORS = [...KB_ACTOR_KINDS, 'staff'] as const;
export type SearchLogActor = (typeof SEARCH_LOG_ACTORS)[number];
/** Источник пробела в знаниях (ТЗ 18.8, kb_gaps.source; решение 9 плана K4): поиск без результата, обращение, передача помощника. */
export const GAP_SOURCES = ['search', 'ticket', 'ai_handoff'] as const;
export type GapSource = (typeof GAP_SOURCES)[number];
/** Состояние пробела (ТЗ 18.8, kb_gaps.status): открыт, статья запланирована, закрыт. */
export const GAP_STATUSES = ['open', 'planned', 'closed'] as const;
export type GapStatus = (typeof GAP_STATUSES)[number];
/**
 * Связующая фраза ответа по справке (решение 0229: модель выбирает только идентификатор утверждённого шаблона, своего
 * текста читателю не пишет). Тексты в messages/*.json, пространство kb.answer: ключ lead.<идентификатор>.
 */
export const ANSWER_LEAD_IDS = ['direct_answer', 'steps', 'closest_match'] as const;
export type AnswerLeadId = (typeof ANSWER_LEAD_IDS)[number];

// --- Веха K4, поток В: ответ AI по справке (задачи 6 и 7; решения 10-14 плана K4; решение 0236). ---

/**
 * Итог ответа (hdk_answers.status): готовится, готов (выбор прошёл сверку), ответа нет (показываются статьи), предел
 * частоты или расходов, уточнение (MR12, решение 0510: модель выбрала 2-3 статьи из найденных, "Возможно, вы о...").
 */
export const ANSWER_STATUSES = ['pending', 'answered', 'clarify', 'no_answer', 'limited'] as const;
export type AnswerStatus = (typeof ANSWER_STATUSES)[number];
/**
 * Включение ответа AI (hdc_settings, решение владельца 0229): пока значение не true, ответ не готовится и модель не
 * вызывается, читатель получает статьи.
 */
export const KB_ANSWER_ENABLED_SETTING = 'kb.answer_enabled';
/** Режим строки ответа (миграция 0504): ответ блоками статей или уточнение между найденными статьями. */
export const ANSWER_MODES = ['answer', 'clarify'] as const;
export type AnswerMode = (typeof ANSWER_MODES)[number];
/**
 * Уточняющий вопрос на расплывчатый запрос (MR12, решение 0510): пока значение не true, при отсутствии уверенных частей
 * читатель сразу получает "ответа нет" и статьи. На production включается после прогона eval:kb с ключом модели.
 */
export const KB_ANSWER_CLARIFY_SETTING = 'kb.answer_clarify_enabled';

// --- Веха K5 "Переводы и качество", задача 0: договор потоков (решения 2, 4, 11-13, 17-20 плана K5; ТЗ 18.8). Потоки
// берут перечни отсюда и не правят. Ограничения миграций 0226, 0230, 0231 и 0234 пишут те же значения (сверка в
// tests/unit/kb-k5-pref.test.ts). ---

/**
 * Состояние блока перевода (решение 2 плана K5): same (как в источнике перевода), outdated (блок оригинала изменился
 * с версии, с которой сделан перевод), machine (текст машинного перевода, человек его не правил), edited (правлен
 * человеком), new (в переводе нет блока оригинала). Считает код, в базе не хранится.
 */
export const TRANSLATION_BLOCK_STATES = ['same', 'outdated', 'machine', 'edited', 'new'] as const;
export type TranslationBlockState = (typeof TRANSLATION_BLOCK_STATES)[number];
/** Списки работы над переводами (решение 4): нет опубликованного перевода на язык, устарел, машинный. */
export const TRANSLATION_LIST_KINDS = ['missing', 'outdated', 'machine'] as const;
export type TranslationListKind = (typeof TRANSLATION_LIST_KINDS)[number];
/** Вид замечания проверки качества (KB-10, решение 12): устройство, ясность, термин, пропущенный шаг, устарело. */
export const QUALITY_KINDS = ['structure', 'clarity', 'term', 'missing_step', 'outdated'] as const;
export type QualityKind = (typeof QUALITY_KINDS)[number];
/** Источник замечания: модель или код (термины глоссария проверяет код, решение 9 плана K5). */
export const QUALITY_SOURCES = ['model', 'code'] as const;
export type QualitySource = (typeof QUALITY_SOURCES)[number];
/**
 * Итог отчёта качества (решения 11, 12, 16): готовится, готов, сбой модели (ответ не прошёл схему), предел, модель
 * недоступна (нет ответа), отказ (выключена настройка kb.ai_authoring_enabled или в источниках статьи организация без
 * AI-обработки, решение 16; модель не вызывалась).
 */
export const QUALITY_REPORT_STATES = ['pending', 'ready', 'failed', 'limited', 'unavailable', 'refused'] as const;
export type QualityReportState = (typeof QUALITY_REPORT_STATES)[number];
/** Состояние замечания (решения 13, 14): открыто, применено, отклонено, блок изменён после проверки. */
export const QUALITY_FINDING_STATES = ['open', 'applied', 'rejected', 'stale'] as const;
export type QualityFindingState = (typeof QUALITY_FINDING_STATES)[number];
/** Замечаний в ответе модели не больше (решение 8 плана K5, схема qualityAnswer). */
export const QUALITY_FINDINGS_MAX = 30;
/** Источники черновика с Claude (KB-11, решение 0245): статьи, обращения, заметки о релизах и опубликованные релизы Smartup. */
export const AI_DRAFT_SOURCES = ['article', 'tickets', 'release_note', 'release'] as const;
export type AiDraftSource = (typeof AI_DRAFT_SOURCES)[number];
/** Обращений в источнике черновика не больше (решение 17; 14.3 ТЗ, решение владельца 0245). */
export const AI_DRAFT_TICKETS_MAX = 5;
/** Вид ссылки статьи (решение 18): на статью портала или на внешний сайт. */
export const LINK_KINDS = ['internal', 'external'] as const;
export type LinkKind = (typeof LINK_KINDS)[number];
/**
 * Итог проверки ссылки (решение 18): ok, redirect (переадресация не выполняется, узел назначения записан), broken (404,
 * 410 или две неудачи подряд; внутренняя статья не действует или не видна), unreachable, blocked (адрес отклонён слоем
 * outbound.ts), skipped (домен вне kb.allowed_domains, запрос не выполнялся).
 */
export const LINK_STATES = ['ok', 'redirect', 'broken', 'unreachable', 'blocked', 'skipped'] as const;
export type LinkState = (typeof LINK_STATES)[number];
/** Текущая версия Smartup для напоминания о старых снимках (решение 19, ответ владельца 0245): настройка администратора до K6. */
export const KB_CURRENT_PRODUCT_VERSION_SETTING = 'kb.current_product_version';
/**
 * "Часто ищут" под строкой поиска главной открытой справки (холст, экран "Справка"; решение 0389 п. 29): фразы задаёт
 * администратор по языкам, а не журнал поиска (в журнале запросы посетителей, их нельзя показывать всем).
 */
export const KB_POPULAR_QUERIES_SETTING = 'kb.popular_queries';
/** Фраз на язык и символов в фразе. */
export const POPULAR_QUERIES_MAX = 5;
export const POPULAR_QUERY_MAX = 40;
export type PopularQueries = Record<'ru' | 'uz' | 'en', string[]>;

/** Значение настройки "Часто ищут" неверного вида читается пустым; лишние и длинные фразы отбрасываются. */
export function asPopularQueries(value: unknown): PopularQueries {
  const of = (list: unknown): string[] =>
    Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string' && item.trim() !== '' && item.length <= POPULAR_QUERY_MAX).slice(0, POPULAR_QUERIES_MAX) : [];
  const record = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return { ru: of(record.ru), uz: of(record.uz), en: of(record.en) };
}
/**
 * Включение проверки качества и черновика с Claude (цели kb_quality и kb_article_draft, hdc_settings): пока значение не
 * true, задача не ставится и модель не вызывается, ответ refused.
 */
export const KB_AI_AUTHORING_SETTING = 'kb.ai_authoring_enabled';

// --- Статьи, требующие внимания (веха K8, KB-53; план K8-2, решения 8, 9) ---

/** Причины в списке "Требуют внимания", в порядке показа. */
export const ATTENTION_REASONS = ['needs_review', 'bad_outcomes', 'quality', 'broken_links', 'outdated_translation', 'tickets_after_reading', 'no_views'] as const;
export type AttentionReason = (typeof ATTENTION_REASONS)[number];
/** Окно признака "обращения после чтения" в сутках. */
export const ATTENTION_AFTER_READING_DAYS = 30;
/** Обращений после чтения за окно не меньше этого. */
export const ATTENTION_AFTER_READING_MIN = 5;
/** И не меньше этой доли показов в подсказке за окно, в процентах. */
export const ATTENTION_AFTER_READING_PERCENT = 20;
/** Нет просмотров столько суток у статьи, опубликованной раньше, и просмотры считаются не меньше этого срока. */
export const ATTENTION_NO_VIEWS_DAYS = 180;
/** Строк в списке не больше этого. */
export const ATTENTION_LIST_MAX = 200;

/** Адрес отдельной справки (EXT1-4d, миграция 0327, ограничение hdk_help_sites_c1): от двух знаков, без занятых слов. */
/** Свой домен сайта базы (план HDK3, Д3): ждёт запись DNS, ждёт сертификат, работает, отвечает другой сервер. */
export const SITE_DOMAIN_STATUSES = ['dns', 'certificate', 'active', 'error'] as const;
export type SiteDomainStatus = (typeof SITE_DOMAIN_STATUSES)[number];
/** Блоки главной сайта базы (Д2), порядок задаёт администратор. */
export const SITE_HOME_BLOCKS = ['sections', 'popular', 'releases', 'ask'] as const;
export type SiteHomeBlock = (typeof SITE_HOME_BLOCKS)[number];
export type SiteFooterLink = { label: string; url: string };
export const SITE_FOOTER_LINKS_MAX = 6;
export const HELP_SITE_CODE_PATTERN = /^(?!(?:search|releases|feed)$)[a-z][a-z0-9-]{1,29}$/;
/** Цвет полосы отдельной справки: только из списка цветов токенов (раздел 8.11 ТЗ; ограничение hdk_help_sites_c2). */
export const HELP_SITE_ACCENTS = ['brand', 'blue', 'green', 'orange', 'purple', 'teal'] as const;
export type HelpSiteAccent = (typeof HELP_SITE_ACCENTS)[number];
