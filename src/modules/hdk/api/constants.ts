// Константы модуля hdk для страниц и интерфейса (страницы берут у модуля только слой api, docs/naming.md, раздел 5).
export { AUTOSAVE_INTERVAL_MS, SOLUTION_LIST_STATUSES, type SolutionListStatus, TITLE_MAX } from '../pref';
// Веха K0, задача 5: виды статей, уровни и аудитории пространств для экранов рабочего места.
export { ARTICLE_TYPE_RULES, ARTICLE_TYPES, type ArticleType, KB_LEVEL_MAX, KB_LEVELS, KB_SPACE_ROLES, type KbSpaceRole, SECTION_DEPTH_MAX, SECTION_DESCRIPTION_MAX, SPACE_AUDIENCES, SPACE_CODE_PATTERN, SPACE_NAME_MAX, STAFF_AUDIENCES, type SpaceAudience } from '../pref';
export { ARTICLE_TAGS_MAX, TAG_NAME_MAX } from '../pref';
// Веха K1, задача 2: поле "коротко", версия Smartup и что изменилось (решение 0202).
export { RELEASE_SUBJECT_MARK, CHANGE_NOTE_MAX, PRODUCT_VERSION_MAX, PRODUCT_VERSION_PATTERN, SUMMARY_MAX } from '../pref';
export { countSentences, summaryIssue } from '../summary';
// Веха K1, задача 3: блокировка черновика (решение 0203).
export { EDITOR_PRESENCE_MS, LOCK_HEARTBEAT_MS, LOCK_POLL_MS, LOCK_TTL_MS } from '../pref';
// Веха K1, задача 5: виды с шаблоном и пределы полей шаблона.
export { TEMPLATE_NAME_MAX, TEMPLATE_POSITION_MAX, TEMPLATE_TYPES, type TemplateType } from '../pref';
// Веха K1, задача 7: предел заметки для сотрудников.
export { STAFF_NOTE_MAX } from '../pref';
// Веха K1, задача 6: предел названия повторно используемого блока.
export { REUSABLE_NAME_MAX } from '../pref';
// Веха K2, поток Г: состояния версии, группы "Мои задачи" и массовые действия.
export { BULK_ACTIONS, BULK_MAX, type BulkAction, type BulkRefusal, APPROVAL_STEPS_MAX, REVIEW_COMMENT_MAX, TASKS_GROUP_LIMIT, VERSION_STATES, type VersionState } from '../pref';
// Веха K2, задача 3: пределы срока актуальности пространства (решение 0211).
export { REVIEW_PERIOD_DAYS_MAX, REVIEW_PERIOD_DAYS_MIN } from '../pref';
// Веха K1, задача 1: предел и виды изображения для вставки из буфера (KB-59, решение 0201).
export { FILE_MIMES, MEDIA_MAX_BYTES, type FileMime, KB_AUDIENCES } from '../pref';
// Веха K3, поток В: причины плохой оценки и пределы текста оценки и комментария (решение 0232).
export { COMMENT_BODY_MAX, COMMENT_REJECT_REASON_MAX, COMMENTS_PAGE_LIMIT, FEEDBACK_COMMENT_MAX, FEEDBACK_REASONS, type FeedbackReason } from '../pref';
// Веха K4, поток Г: вид статьи, который показывается клиенту страницей (фрагмент для AI нет; решение 0229, п. 3).
export { isListedType, QUICK_ARTICLE_TYPE } from '../pref';
// Веха K5, поток А: виды списков работы переводчика и предел строк списка.
export { KB_LIST_QUERY_MAX, KB_LIST_LIMIT, TRANSLATION_LIST_KINDS, type TranslationListKind } from '../pref';
export const CONTEXT_LINKS_MAX = 100;
export const CONTEXT_POSITION_MAX = 2_147_483_647;
// EXT1-4d: отдельные справки (решение 0347): пространства по умолчанию, адрес и цвета справки.
export { HELP_SITE_ACCENTS, HELP_SITE_CODE_PATTERN, type HelpSiteAccent, SITE_FOOTER_LINKS_MAX, SITE_HOME_BLOCKS, SPACE_CODES } from '../pref';
// План HDK2, К22: задержка и предел длины подсказки, общие для экрана обращения и сервера подсказки.
export { SUGGEST_DEBOUNCE_MS, SUGGEST_QUERY_MAX } from '../pref';

// План HDK3, Ж3: курсор списков в адресе страницы.
export { listCursorParam } from '../list-cursor';
export { KB_DAY_TIME_ZONE, FOLLOW_UP_WORKING_DAYS } from '../pref';
export { followUpDueDate, localDate, type WorkDays } from '../freshness';
export { applyPolicyPreset, POLICY_PRESETS, policyPresetOf } from '../policy-preset';
// План HDK3, Г1: отбор и группы релизов читателя.
export { filterReleases, groupReleaseItems, RELEASE_KINDS, type ReleaseFilter, releaseFilterOf } from '../release-filter';
export { RELEASE_FIX_REASON_MAX, RELEASE_FIX_REASON_MIN, releaseTextChanges, type ReleaseTexts } from '../release-correction';
