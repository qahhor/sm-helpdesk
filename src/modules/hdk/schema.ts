import { sql } from 'drizzle-orm';
import { bigint, bit, boolean, customType, date, integer, json, jsonb, pgTable, primaryKey, smallint, text, timestamp, uuid, vector } from 'drizzle-orm/pg-core';
import { stampColumns } from '@/db/columns';

import type { Locale } from '@/i18n/locales';
import type { AnswerPick } from './kb-search-types';
import type { Difference } from './api-diff';
import type { JsonObject } from './transfer/openapi';
// Веха K5, поток В (миграции 0230, 0231): отчёты и замечания проверки качества.
import type { HelpSiteAccent, SiteDomainStatus, SiteFooterLink, SiteHomeBlock, QualityFindingState, QualityKind, QualityReportState, QualitySource } from './pref';
import type {
  AnswerLeadId,
  AnswerMode,
  AnswerStatus,
  ArticleStatus,
  AiJobStatus,
  ArticleType,
  ArticleViewZone,
  DeflectionOutcome,
  DeflectionZone,
  FileMime,
  FileScanStatus,
  GapSource,
  GapStatus,
  KbActorKind,
  KbAudience,
  KbSpaceRole,
  LinkKind,
  LinkState,
  MediaAlt,
  NeedsReviewReason,
  OcrFinding,
  OcrStatus,
  ReviewKind,
  ReviewState,
  BlockReviewState,
  SearchKind,
  SearchLogActor,
  SearchLogZone,
  SpaceAudience,
  SpaceKind,
  TranslationStatus,
  VersionState,
} from './pref';

export * from './release-schema';
export * from './review-schema';

export const kbReleaseReviewQueue = pgTable('hdk_release_review_queue', {
  releaseId: uuid('release_id').primaryKey(),
});

// Модуль hdk: знания. Таблицы, ограничения, триггеры и политики RLS создаёт миграция drizzle/0071_hdk_knowledge.sql.
// Здесь только описание колонок для запросов под ролью hub_app (withActor). Клиент читает только hdk_published и
// hdk_search_documents с аудиторией clients; остальные таблицы ему закрыты политиками.

/** Полнотекстовый вектор PostgreSQL. Заполняет триггер базы (задача 9), приложение его не пишет. */
const tsvector = customType<{ data: string }>({
  dataType: () => 'tsvector',
});

/** Документ решения в базе. Перед записью и отрисовкой его проверяет схема (doc-schema.ts). */
type StoredDoc = { version: 1; blocks: unknown[] };

/** Статьи; на этапе 1 только решения (FR-SOL-01). */
export const kbArticles = pgTable('hdk_articles', {
  articleId: uuid('article_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  moduleId: uuid('module_id'),
  ownerId: uuid('owner_id'),
  /** Номер для адреса /help/a/<номер>-<slug>. Задаёт база. */
  number: bigint('number', { mode: 'number' })
    .notNull()
    .default(sql`nextval('hdk_articles_number_sq')`),
  type: text('type').$type<ArticleType>().notNull().default('solution'),
  audience: text('audience').$type<KbAudience>().notNull().default('clients'),
  originalLocale: text('original_locale').$type<Locale>().notNull(),
  shownCount: integer('shown_count').notNull().default(0),
  helpedCount: integer('helped_count').notNull().default(0),
  notHelpedCount: integer('not_helped_count').notNull().default(0),
  archivedOn: timestamp('archived_on', { withTimezone: true }),
  status: text('status').$type<ArticleStatus>().notNull().default('active'),
  ...stampColumns,
  /** Пригодилось сотрудникам (веха M5c, FR-CAND-04): источники кандидатов, объединённые сотрудником с решением. Миграция 0106. */
  staffUsefulCount: integer('staff_useful_count').notNull().default(0),
  /** Решение из кандидата (веха M5c, решение 30): находки недоверенного текста отмечаются по одной. Миграция 0107. */
  isUntrusted: boolean('is_untrusted').notNull().default(false),
  /** Черновик записал AI-сотрудник (веха M8b, решение 21). Миграция 0113. */
  isAgentDraft: boolean('is_agent_draft').notNull().default(false),
  /** Черновик AI-сотрудника предлагает правку этого решения. Миграция 0113. */
  revisesArticleId: uuid('revises_article_id'),
  /** Решение из записи каталога ошибок (веха M8c, FR-CODE-07). Миграция 0120. */
  codeEntryId: uuid('code_entry_id'),
  /** Совпадения черновика модели с решением без человека (волна 7, S-M8; FR-CAND-03). Миграция 0130. */
  machineMatchCount: integer('machine_match_count').notNull().default(0),
  /**
   * Пространство статьи (веха K0, миграция 0145). Не задано при вставке: триггер ставит пространство по аудитории
   * (internal во Внутреннее, clients в Для клиентов); смена аудитории между ними переносит статью (решение 9 плана K0).
   */
  spaceId: uuid('space_id')
    .notNull()
    .default(sql`null`),
  /** Раздел того же пространства (ключ hdk_articles_f6). Пусто: без раздела. */
  sectionId: uuid('section_id'),
  /** Повтор max_audience пространства для проверки "статья не шире пространства" (hdk_articles_c11). Пишет база. */
  spaceMaxAudience: text('space_max_audience')
    .$type<SpaceAudience>()
    .notNull()
    .default(sql`null`),
  /** Раздел для каскада в копию: section_id или нулевой идентификатор. Вычисляет база. */
  sectionKey: uuid('section_key')
    .notNull()
    .generatedAlwaysAs(sql`coalesce(section_id, '00000000-0000-0000-0000-000000000000'::uuid)`),
  /** Веха K2, задача 4 (KB-24, миграция 0164): когда снять в архив и какая статья заменяет эту. Ставит уровень 4. */
  archiveAt: timestamp('archive_at', { withTimezone: true }),
  replacedById: uuid('replaced_by_id'),
  /** Веха K2, задача 5 (KB-21, миграция 0165): проверена до (YYYY-MM-DD по Ташкенту), пометка "требует проверки". */
  verifiedUntil: date('verified_until', { mode: 'string' }),
  needsReviewReason: text('needs_review_reason').$type<NeedsReviewReason>(),
  needsReviewSince: timestamp('needs_review_since', { withTimezone: true }),
  reviewEscalatedOn: timestamp('review_escalated_on', { withTimezone: true }),
  /**
   * Место в разделе (KB-33, миграция 0301, решение 0315): новая и перенесённая статья встают в конец (триггер базы),
   * переставляет управляющий пространством. Отметок правки не меняет.
   */
  sectionPosition: integer('section_position').notNull().default(0),
});

/** Версии текста по языкам: черновик, опубликованная, прежние. */
export const kbArticleVersions = pgTable('hdk_article_versions', {
  versionId: uuid('version_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  articleId: uuid('article_id').notNull(),
  sourceVersionId: uuid('source_version_id'),
  locale: text('locale').$type<Locale>().notNull(),
  number: integer('number').notNull(),
  title: text('title').notNull().default(''),
  doc: jsonb('doc').$type<StoredDoc>().notNull(),
  isMachine: boolean('is_machine').notNull().default(false),
  state: text('state').$type<VersionState>().notNull().default('draft'),
  ...stampColumns,
  /** Отметки "Проверено" находок недоверенного текста (веха M5c, решение 30). Миграция 0107. */
  untrustedConfirmed: jsonb('untrusted_confirmed').$type<{ textHash: string; fingerprints: string[] }>(),
  // Веха K1, задача 2 (миграция 0148, решение 0202): "коротко", версия Smartup, что изменилось, основа черновика.
  summary: text('summary').notNull().default(''),
  productVersion: text('product_version'),
  changeNote: text('change_note').notNull().default(''),
  basedOnVersionId: uuid('based_on_version_id'),
  /** Веха K2, задача 1 (миграция 0160): время публикации запланированной версии (KB-24) и срочная правка (KB-44). */
  scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
  isUrgent: boolean('is_urgent').notNull().default(false),
  /** Веха K5, задача 1 (миграция 0222): хеши блоков машинного перевода, пишет только система. */
  machineHashes: jsonb('machine_hashes').$type<Record<string, string>>(),
  /** План HDK2, К19 (миграция 0548): неудачи публикации по дате подряд и кто назначил дату. */
  publishFailures: smallint('publish_failures').notNull().default(0),
  scheduledBy: uuid('scheduled_by'),
});

/** Языки статьи: строка на каждый язык, включая оригинал. */
export const kbArticleTranslations = pgTable('hdk_article_translations', {
  translationId: uuid('translation_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  articleId: uuid('article_id').notNull(),
  publishedVersionId: uuid('published_version_id'),
  draftVersionId: uuid('draft_version_id'),
  locale: text('locale').$type<Locale>().notNull(),
  slug: text('slug').notNull().default(''),
  status: text('status').$type<TranslationStatus>().notNull().default('reviewed'),
  ...stampColumns,
  // Миграция 0073 (задачи 6 и 7): состояние последней задачи модели для этого языка.
  aiStatus: text('ai_status').$type<AiJobStatus>(),
});

/** Обращения, из которых выросло решение (FR-SOL-02). Видны только сотрудникам. */
export const kbArticleSources = pgTable('hdk_article_sources', {
  orgId: uuid('org_id').notNull(),
  sourceId: uuid('source_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  articleId: uuid('article_id').notNull(),
  ticketId: uuid('ticket_id').notNull(),
  ...stampColumns,
});

export const kbContextLinks = pgTable('hdk_context_links', {
  linkId: uuid('link_id').primaryKey().default(sql`uuidv7()`),
  articleId: uuid('article_id').notNull(),
  moduleCode: text('module_code').notNull(),
  screenCode: text('screen_code'),
  position: integer('position').notNull(),
});

export const kbReleaseReads = pgTable('hdk_release_reads', {
  releaseId: uuid('release_id').notNull(),
  userId: uuid('user_id').notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.releaseId] })]);

export const kbReleaseSubscriptions = pgTable('hdk_release_subscriptions', {
  userId: uuid('user_id').primaryKey(),
});

/** Копия опубликованной версии для читателей: единственный источник текста решения для клиента. */
export const kbPublished = pgTable('hdk_published', {
  publishedId: uuid('published_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  articleId: uuid('article_id').notNull(),
  versionId: uuid('version_id').notNull(),
  articleNumber: bigint('article_number', { mode: 'number' }).notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  type: text('type').$type<ArticleType>().notNull().default('solution'),
  audience: text('audience').$type<KbAudience>().notNull(),
  title: text('title').notNull(),
  doc: jsonb('doc').$type<StoredDoc>().notNull(),
  bodyText: text('body_text').notNull(),
  slug: text('slug').notNull(),
  moduleIds: uuid('module_ids').array().notNull().default(sql`'{}'`),
  /** Файлы, на которые ссылается документ: клиент скачивает только их (решение 16). */
  fileIds: uuid('file_ids').array().notNull().default(sql`'{}'`),
  originalLocale: text('original_locale').$type<Locale>().notNull(),
  isMachine: boolean('is_machine').notNull().default(false),
  isOutdated: boolean('is_outdated').notNull().default(false),
  publishedOn: timestamp('published_on', { withTimezone: true }).notNull().defaultNow(),
  ...stampColumns,
  /** Пространство статьи (миграция 0145): ставит база при вставке и каскадом при переносе статьи. */
  spaceId: uuid('space_id')
    .notNull()
    .default(sql`null`),
  /** Раздел статьи или нулевой идентификатор: база ставит при вставке и держит каскадом от статьи. */
  sectionKey: uuid('section_key')
    .notNull()
    .default(sql`'00000000-0000-0000-0000-000000000000'`),
  /** Раздел статьи: повтор колонки section_key без нулевого идентификатора. Только чтение. */
  sectionId: uuid('section_id').generatedAlwaysAs(sql`nullif(section_key, '00000000-0000-0000-0000-000000000000'::uuid)`),
  /** Теги статьи для читателей (миграция 0146, решение 0192): ставит публикация и правка тегов публикующим. */
  tagIds: uuid('tag_ids').array().notNull().default(sql`'{}'`),
  /** "Коротко" и версия Smartup опубликованной версии (веха K1, задача 2, миграция 0148). */
  summary: text('summary').notNull().default(''),
  productVersion: text('product_version'),
  /** Повторно используемые блоки, подставленные в doc копии (веха K1, задача 6, миграция 0152). */
  reusableBlockIds: uuid('reusable_block_ids').array().notNull().default(sql`'{}'`),
  /** Место статьи в разделе (миграция 0301): следует за статьёй каскадом. Только чтение. */
  sectionPosition: integer('section_position').notNull().default(0),
  /** Метод и путь статьи справочника API (миграция 0616): ставит база. Только чтение. */
  apiOperation: text('api_operation'),
});

/** Изображения решений (решение 16). */
export const kbArticleFiles = pgTable('hdk_article_files', {
  fileId: uuid('file_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  articleId: uuid('article_id').notNull(),
  storageKey: text('storage_key').notNull(),
  fileName: text('file_name').notNull(),
  mime: text('mime').$type<FileMime>().notNull(),
  size: integer('size').notNull(),
  sha256: text('sha256'),
  scanStatus: text('scan_status').$type<FileScanStatus>().notNull().default('pending'),
  ...stampColumns,
});

/** Сигнатуры ошибок Smartup (FR-SOL-07, ТЗ 11.5). */
export const kbErrorSignatures = pgTable('hdk_error_signatures', {
  signatureId: uuid('signature_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  articleId: uuid('article_id'),
  moduleId: uuid('module_id'),
  signature: text('signature').notNull(),
  sampleCode: text('sample_code'),
  sampleMessage: text('sample_message'),
  orgCount: integer('org_count').notNull().default(0),
  occurrences: integer('occurrences').notNull().default(0),
  lastSeenOn: timestamp('last_seen_on', { withTimezone: true }),
  ...stampColumns,
});

/** Организации, у которых встречалась сигнатура (решение 8). */
export const kbSignatureOrgs = pgTable('hdk_signature_orgs', {
  orgId: uuid('org_id').notNull(),
  signatureOrgId: uuid('signature_org_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  signatureId: uuid('signature_id').notNull(),
  firstSeenOn: timestamp('first_seen_on', { withTimezone: true }).notNull().defaultNow(),
  lastSeenOn: timestamp('last_seen_on', { withTimezone: true }).notNull().defaultNow(),
  ...stampColumns,
});

/** Общий поисковый индекс (ТЗ 10.4): только опубликованное. Триггер tsv и индексы добавляет задача 9. */
export const kbSearchDocuments = pgTable('hdk_search_documents', {
  searchDocumentId: uuid('search_document_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  publishedId: uuid('published_id'),
  moduleId: uuid('module_id'),
  refId: uuid('ref_id').notNull(),
  kind: text('kind').$type<SearchKind>().notNull(),
  articleType: text('article_type').$type<ArticleType>(),
  locale: text('locale').$type<Locale>().notNull(),
  title: text('title').notNull(),
  bodyText: text('body_text').notNull(),
  tsv: tsvector('tsv'),
  embedding: vector('embedding', { dimensions: 1024 }),
  audience: text('audience').$type<KbAudience>().notNull().default('internal'),
  ...stampColumns,
  /** Пространство статьи строки индекса (миграция 0145, решение 12 плана K0): у идей пусто. Ставит база. */
  spaceId: uuid('space_id'),
  /** Часть статьи (веха K4, миграция 0200, решение 2 плана K4): 0 это "Коротко" и вступление либо вся статья. */
  part: integer('part').notNull().default(0),
  /** Заголовок раздела, с которого начинается часть; у части 0 пусто. */
  heading: text('heading'),
  /** Блоки верхнего уровня документа копии, вошедшие в часть. */
  blockIds: text('block_ids')
    .array()
    .notNull()
    .default(sql`'{}'`),
  /** Отпечаток разбиения копии на части (partsHash): одинаков у всех частей статьи на языке. */
  sourceHash: text('source_hash'),
  /** План HDK2, М24: заголовок для подсказки при вводе (строчные после app.hdk_search_text), хранится. */
  titleKey: text('title_key').generatedAlwaysAs(sql`lower(app.hdk_search_text(locale, title))`),
  /** План HDK2, М29: время изменения копии, с которой построена строка, и номер правила деления на части. */
  copyModifiedOn: timestamp('copy_modified_on', { withTimezone: true }),
  partsRule: smallint('parts_rule'),
  titleMask: bit('title_mask', { dimensions: 512 }).generatedAlwaysAs(sql`case when part = 0 then app.hdk_trgm_mask(lower(app.hdk_search_text(locale, title))) end`),
  titleTrigrams: integer('title_trigrams').generatedAlwaysAs(sql`case when part = 0 then cardinality(public.show_trgm(lower(app.hdk_search_text(locale, title)))) end`),
});

/** Показы подсказки и их исходы, строка на сессию формы (решение 12). */
export const kbDeflectionEvents = pgTable('hdk_deflection_events', {
  orgId: uuid('org_id').notNull(),
  deflectionEventId: uuid('deflection_event_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  userId: uuid('user_id').notNull(),
  ticketId: uuid('ticket_id'),
  sessionId: uuid('session_id').notNull(),
  queryHash: text('query_hash').notNull(),
  signature: text('signature'),
  shownArticleIds: uuid('shown_article_ids').array().notNull().default(sql`'{}'`),
  outcome: text('outcome').$type<DeflectionOutcome>().notNull().default('left'),
  zone: text('zone').$type<DeflectionZone>().notNull().default('portal'),
  ...stampColumns,
  // Колонки вехи K8 (миграция 0255) в базе стоят после колонок штампа: порядок как в базе (schema-drift.test.ts).
  /** Статьи, открытые из подсказки в сессии, только из показанных, до 50. */
  openedArticleIds: uuid('opened_article_ids').array().notNull().default(sql`'{}'`),
  /** Статья "Помогло" в сессии; считается только при исходе helped. */
  helpedArticleId: uuid('helped_article_id'),
});

/**
 * Запросы подсказки без результата (план W6, решение 17; миграция 0089): строка на сессию формы, текст после маски
 * данных, 90 дней. Пишет система, читают администратор и роли публикации решений.
 */
export const kbSuggestMisses = pgTable('hdk_suggest_misses', {
  missId: uuid('miss_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  moduleId: uuid('module_id'),
  sessionId: uuid('session_id').notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  queryText: text('query_text').notNull(),
  ...stampColumns,
});

// --- Пространства, разделы, уровни доступа (веха K0, задача 2; миграция 0144) ---

/**
 * Правило согласования пространства (KB-43, ограничение hdk_spaces_c3). final_roles: роли, которые утверждают последний
 * шаг; notify_email: письма о согласовании сверх колокольчика (миграция 0161, вопросы 3 и 8 плана K2).
 */
export type ApprovalPolicy = { steps: number; self_publish: boolean; final_roles?: KbSpaceRole[]; notify_email?: boolean };

/** Пространства базы знаний (KB-33). */
export const kbSpaces = pgTable('hdk_spaces', {
  spaceId: uuid('space_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  code: text('code').notNull(),
  maxAudience: text('max_audience').$type<SpaceAudience>().notNull(),
  approvalPolicy: jsonb('approval_policy').$type<ApprovalPolicy>().notNull(),
  position: integer('position').notNull().default(0),
  isDefault: boolean('is_default').notNull().default(false),
  ...stampColumns,
  /** Веха K2, задача 3 (миграция 0162, решение 0211): открыто AI-сотруднику; срок актуальности в сутках, пусто: без напоминания. */
  aiVisible: boolean('ai_visible').notNull().default(false),
  reviewPeriodDays: integer('review_period_days').default(180),
  /** План HDK3, часть В (миграция 0616): help (статьи) или api (методы публикуются из спецификации). */
  kind: text('kind').$type<SpaceKind>().notNull().default('help'),
  /** План HDK3, Ж2 (миграция 0624): когда база ушла в архив; пусто: действует. */
  archivedOn: timestamp('archived_on', { withTimezone: true }),
});

/** Название и описание пространства на языке. */
export const kbSpaceTranslations = pgTable('hdk_space_translations', {
  translationId: uuid('translation_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  spaceId: uuid('space_id').notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  ...stampColumns,
});

/** Разделы пространства, до трёх уровней. */
export const kbSections = pgTable('hdk_sections', {
  sectionId: uuid('section_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  spaceId: uuid('space_id').notNull(),
  parentId: uuid('parent_id'),
  position: integer('position').notNull().default(0),
  moduleId: uuid('module_id'),
  number: bigint('number', { mode: 'number' })
    .notNull()
    .default(sql`nextval('hdk_sections_number_sq')`),
  ...stampColumns,
});

/** Название и адрес раздела на языке. */
export const kbSectionTranslations = pgTable('hdk_section_translations', {
  translationId: uuid('translation_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  sectionId: uuid('section_id').notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  name: text('name').notNull(),
  slug: text('slug').notNull().default(''),
  ...stampColumns,
  /** Описание раздела до 300 знаков (план IMP2, решение 10; миграция 0307): колонка добавлена в конец таблицы. */
  description: text('description'),
});

/** Уровни доступа: запись роли (role) или личная запись сотрудника (userId). */
export const kbSpaceMembers = pgTable('hdk_space_members', {
  memberId: uuid('member_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  spaceId: uuid('space_id').notNull(),
  role: text('role').$type<KbSpaceRole>(),
  userId: uuid('user_id'),
  level: smallint('level').notNull(),
  ...stampColumns,
});

/** Пространства, уже разложенные командой hub kb:distribute (миграция 0147, решение 0199): повтор их пропускает. */
export const kbSpaceDistributions = pgTable('hdk_space_distributions', {
  spaceId: uuid('space_id').primaryKey(),
  distributedOn: timestamp('distributed_on', { withTimezone: true }).notNull().defaultNow(),
  ...stampColumns,
});

// Веха K0, задача 4 (миграция 0146, решение 0192): теги статей. Клиенту и посетителю тег виден только через tag_ids
// видимой им копии опубликованного; связи статьи с тегом только сотрудникам по уровню и системе.

/** Название тега по языкам: русское обязательно. */
export type TagName = { ru: string; uz?: string; en?: string };

/** Теги статей базы знаний (KB-16). */
export const kbTags = pgTable('hdk_tags', {
  tagId: uuid('tag_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  name: jsonb('name').$type<TagName>().notNull(),
  ...stampColumns,
});

/** Теги статьи: пара статья и тег уникальна, строка не меняется. */
export const kbArticleTags = pgTable('hdk_article_tags', {
  articleId: uuid('article_id').notNull(),
  tagId: uuid('tag_id').notNull(),
  ...stampColumns,
});

// --- Веха K1, задача 3: блокировка черновика (KB-45; миграция 0149, решение 0203) ---

/** Кто правит черновик статьи на языке. Строку меняют только автор по правилам триггера и система (уборка). */
export const kbDraftLocks = pgTable('hdk_draft_locks', {
  articleId: uuid('article_id').notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  userId: uuid('user_id').notNull(),
  lockedOn: timestamp('locked_on', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  requestedBy: uuid('requested_by'),
  requestedOn: timestamp('requested_on', { withTimezone: true }),
  ...stampColumns,
  // Решение владельца 0220, пункт 5 (миграция 0155, решение 0209): кто и когда принудительно снял блокировку.
  releasedBy: uuid('released_by'),
  releasedOn: timestamp('released_on', { withTimezone: true }),
});

// --- EXT1-4c: кто в черновике и какой блок правит (KX-5; миграция 0326, решение 0346) ---

/** Строка соавтора: продлевается сигналом редактора, блок верхнего уровня занят им, пока строка жива. */
export const kbDraftEditors = pgTable('hdk_draft_editors', {
  articleId: uuid('article_id').notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  userId: uuid('user_id').notNull(),
  blockId: text('block_id'),
  coAuthor: boolean('co_author').notNull().default(false),
  seenOn: timestamp('seen_on', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ...stampColumns,
});

// --- EXT1-4d: отдельные справки на основе открытых пространств (KX-2; миграция 0327, решение 0347) ---

export { HELP_SITE_ACCENTS, type HelpSiteAccent } from './pref';

/** Отдельная справка: главная /{язык}/kb/{code}, свои llms.txt и карта сайта; адреса статей прежние. */
export const kbHelpSites = pgTable('hdk_help_sites', {
  siteId: uuid('site_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  spaceId: uuid('space_id').notNull(),
  code: text('code').notNull(),
  accent: text('accent').$type<HelpSiteAccent>().notNull().default('brand'),
  ...stampColumns,
  /** План HDK3, Д2 и Д3 (миграция 0618): свой домен и оформление сайта. */
  domain: text('domain'),
  domainStatus: text('domain_status').$type<SiteDomainStatus>(),
  domainCheckedOn: timestamp('domain_checked_on', { withTimezone: true }),
  homeBlocks: text('home_blocks').array().$type<SiteHomeBlock[]>().notNull().default(sql`'{sections,popular,releases,ask}'`),
  footerLinks: jsonb('footer_links').$type<SiteFooterLink[]>().notNull().default([]),
});

// --- Веха K1, задачи 4 и 8: медиатека и поиск персональных данных на снимках (KB-41, UX-W-18; миграции 0150, 0154,
// решения 0204, 0208) ---

/** Изображение медиатеки: хранится один раз, используется во многих статьях. Идентификатор несёт узел image (fileId). */
export const kbMedia = pgTable('hdk_media', {
  mediaId: uuid('media_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  spaceId: uuid('space_id').notNull(),
  storageKey: text('storage_key').notNull(),
  fileName: text('file_name').notNull(),
  mime: text('mime').$type<FileMime>().notNull(),
  size: integer('size').notNull(),
  sha256: text('sha256'),
  width: integer('width'),
  height: integer('height'),
  /** Описание для незрячих по языкам (KB-41). */
  alt: jsonb('alt').$type<MediaAlt>().notNull().default({}),
  productVersion: text('product_version'),
  /** Самая широкая аудитория опубликованных копий с изображением: пересчитывает база. */
  audience: text('audience').$type<KbAudience>(),
  scanStatus: text('scan_status').$type<FileScanStatus>().notNull().default('pending'),
  ...stampColumns,
  /** Поиск персональных данных на снимке (миграция 0154): только вид находки и прямоугольник, без текста. */
  ocrStatus: text('ocr_status').$type<OcrStatus>().notNull().default('pending'),
  ocrFindings: jsonb('ocr_findings').$type<OcrFinding[]>().notNull().default([]),
  replacedBy: uuid('replaced_by'),
  replacedOn: timestamp('replaced_on', { withTimezone: true }),
});

/** Использование изображения в версии статьи: пишет только база (триггер версий статьи). */
export const kbMediaUsages = pgTable('hdk_media_usages', {
  mediaId: uuid('media_id').notNull(),
  versionId: uuid('version_id').notNull(),
  articleId: uuid('article_id').notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  ...stampColumns,
});

// Веха K1, задача 5 (миграция 0151, решение 0205): шаблоны статей по видам. Общие для всех пространств; читают
// сотрудники с уровнем 1, пишут с уровнем 5. Клиенту, посетителю и AI-сотруднику закрыты.

/** Шаблоны документа новой статьи (KB-31): вид, язык, название, документ. */
export const kbTemplates = pgTable('hdk_templates', {
  templateId: uuid('template_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  type: text('type').$type<Exclude<ArticleType, 'ai_fragment'>>().notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  name: text('name').notNull(),
  doc: jsonb('doc').$type<StoredDoc>().notNull(),
  position: integer('position').notNull().default(0),
  isDefault: boolean('is_default').notNull().default(false),
  ...stampColumns,
});

// Веха K1, задача 7 (миграция 0153, решение 0207): заметки для сотрудников к статье. Клиенту, посетителю и
// AI-сотруднику закрыты; в копию, индекс и модель не попадают.

/** Заметка для сотрудников (KB-38): текст без разметки, автор в created_by. */
export const kbStaffNotes = pgTable('hdk_staff_notes', {
  noteId: uuid('note_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  articleId: uuid('article_id').notNull(),
  body: text('body').notNull(),
  ...stampColumns,
});

// Веха K1, задача 6 (миграция 0152, решение 0206): повторно используемые блоки, их версии по языкам и использования в
// действующих версиях статей. Только сотрудники и система; читатели видят текст блока только в hdk_published.doc.

/** Повторно используемый блок (KB-27, KB-66): пространство-владелец, название, аудитория. */
export const kbReusableBlocks = pgTable('hdk_reusable_blocks', {
  blockId: uuid('block_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  spaceId: uuid('space_id').notNull(),
  name: text('name').notNull(),
  audience: text('audience').$type<KbAudience>().notNull(),
  originalLocale: text('original_locale').$type<Locale>().notNull(),
  status: text('status').$type<ArticleStatus>().notNull().default('active'),
  ...stampColumns,
});

/** Версии блока по языкам: черновик, опубликованная, прежние. */
export const kbReusableBlockVersions = pgTable('hdk_reusable_block_versions', {
  versionId: uuid('version_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  blockId: uuid('block_id').notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  number: integer('number').notNull(),
  doc: jsonb('doc').$type<StoredDoc>().notNull(),
  state: text('state').$type<VersionState>().notNull().default('draft'),
  ...stampColumns,
  // Находка B1 (решение 0216, миграция 0167): кто писал текст версии и кто её опубликовал. Заполняет база.
  authorIds: uuid('author_ids').array().notNull().default(sql`'{}'`),
  publishedBy: uuid('published_by'),
});

/** Использования блока в действующих версиях статей: пишет только база (триггер версий статьи). */
export const kbReusableBlockUsages = pgTable('hdk_reusable_block_usages', {
  blockId: uuid('block_id').notNull(),
  versionId: uuid('version_id').notNull(),
  articleId: uuid('article_id').notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  ...stampColumns,
});

/**
 * Запросы на проверку версии блока публичной статьи и решения рецензентов по шагам правила пространства (W15, строка
 * A2.1; миграция 0175, решение 0225). Видят сотрудники, которым виден блок, и система.
 */
export const kbReusableBlockReviews = pgTable('hdk_reusable_block_reviews', {
  reviewId: uuid('review_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  /** Блок версии. Ставит база по версии. */
  blockId: uuid('block_id').notNull(),
  versionId: uuid('version_id').notNull(),
  reviewerId: uuid('reviewer_id').notNull(),
  /** Кто назначил. Ставит база по актору. */
  requestedBy: uuid('requested_by'),
  round: integer('round').notNull(),
  step: smallint('step').notNull(),
  /** Отпечаток документа версии на момент запроса. Ставит база. */
  docHash: text('doc_hash').notNull(),
  customerDataChecked: boolean('customer_data_checked').notNull().default(false),
  /** Причина возврата автору. */
  note: text('note'),
  decidedOn: timestamp('decided_on', { withTimezone: true }),
  state: text('state').$type<BlockReviewState>().notNull().default('requested'),
  ...stampColumns,
});

// Веха K2, задача 2 (миграция 0161, решение 0210): рецензии версий и замечания к абзацу. Видят сотрудники по уровню в
// пространстве статьи и система; клиенту, посетителю и агенту закрыто.

/** Запросы на проверку версии и решения рецензентов по шагам правила пространства. */
export const kbReviews = pgTable('hdk_reviews', {
  reviewId: uuid('review_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  articleId: uuid('article_id').notNull(),
  versionId: uuid('version_id').notNull(),
  reviewerId: uuid('reviewer_id').notNull(),
  /** Кто назначил. Ставит база по актору. */
  requestedBy: uuid('requested_by'),
  /** Кто последним правил текст до отправки (шаг 1). Ставит база. */
  textEditorId: uuid('text_editor_id'),
  /** Действующая версия языка на момент утверждения. Ставит база. */
  baseVersionId: uuid('base_version_id'),
  locale: text('locale').$type<Locale>().notNull(),
  round: integer('round').notNull(),
  step: smallint('step').notNull(),
  kind: text('kind').$type<ReviewKind>().notNull().default('step'),
  customerDataChecked: boolean('customer_data_checked').notNull().default(false),
  decidedOn: timestamp('decided_on', { withTimezone: true }),
  state: text('state').$type<ReviewState>().notNull().default('requested'),
  ...stampColumns,
});

/** Замечания рецензента к блоку версии (attrs.id) и ответы на них. */
export const kbReviewComments = pgTable('hdk_review_comments', {
  commentId: uuid('comment_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  articleId: uuid('article_id').notNull(),
  versionId: uuid('version_id').notNull(),
  parentId: uuid('parent_id'),
  /** Кто написал. Ставит база по актору. */
  authorId: uuid('author_id'),
  resolvedBy: uuid('resolved_by'),
  locale: text('locale').$type<Locale>().notNull(),
  blockId: text('block_id'),
  body: text('body').notNull(),
  resolvedOn: timestamp('resolved_on', { withTimezone: true }),
  ...stampColumns,
});

// Веха K3, поток А, задача А2 (миграция 0182, решение 0230).

/** Прежние адреса справки, которые не найти по номеру (KB-42). Читает и пишет только система. */
export const kbRedirects = pgTable('hdk_redirects', {
  redirectId: uuid('redirect_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  /** Цель: статья. Пусто, если цель это путь. */
  toArticleId: uuid('to_article_id'),
  /** Прежний путь без языка, под /kb/. */
  fromPath: text('from_path').notNull(),
  /** Цель: внутренний путь справки без языка. Пусто, если цель это статья. */
  toPath: text('to_path'),
  hits: bigint('hits', { mode: 'number' }).notNull().default(0),
  ...stampColumns,
});

// --- Журнал поиска по справке (веха K4, задача 4; миграция 0205) ---

/**
 * Журнал поиска (KB-49): запрос после маски данных, язык, вид спрашивающего, зона, число результатов, выбранная
 * статья, ответ AI и его оценка. Пользователя, организации, адреса и сессии нет. Пишет система, читает сотрудник с
 * уровнем 2 хотя бы в одном пространстве; хранится 13 месяцев.
 */
export const kbSearchLog = pgTable('hdk_search_log', {
  /** Случайный идентификатор (не uuidv7): уходит в браузер вместе с выдачей. */
  logId: uuid('log_id')
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  clickedArticleId: uuid('clicked_article_id'),
  queryClean: text('query_clean').notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  actorKind: text('actor_kind').$type<SearchLogActor>().notNull(),
  zone: text('zone').$type<SearchLogZone>().notNull(),
  resultsCount: integer('results_count').notNull(),
  clickedOn: timestamp('clicked_on', { withTimezone: true }),
  aiAnswered: boolean('ai_answered'),
  /** Истина: ответ помог; ложь: не помог. */
  aiRating: boolean('ai_rating'),
  ...stampColumns,
});

// --- Просмотры статей (веха K8, KB-53; миграция 0254) ---

/** Просмотры по дням: статья, язык, зона, день, число. Без пользователя и адреса. Пишет система, 13 месяцев. */
export const kbArticleViews = pgTable(
  'hdk_article_views',
  {
    articleId: uuid('article_id').notNull(),
    locale: text('locale').$type<Locale>().notNull(),
    zone: text('zone').$type<ArticleViewZone>().notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    count: integer('count').notNull().default(1),
    ...stampColumns,
  },
  (t) => [primaryKey({ name: 'hdk_article_views_pk', columns: [t.articleId, t.day, t.zone, t.locale] })],
);

/**
 * Свод показателей статьи по дням (план HDK2, М20; миграция 0554): показы в подсказке, "помогло", обращение после
 * чтения, ответы справки AI. Только числа. Пишет ночная задача kb.metrics_daily, читает и удаляет только система.
 */
export const kbArticleMetricsDaily = pgTable(
  'hdk_article_metrics_daily',
  {
    articleId: uuid('article_id').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    shown: integer('shown').notNull().default(0),
    helped: integer('helped').notNull().default(0),
    ticketsAfter: integer('tickets_after').notNull().default(0),
    answers: integer('answers').notNull().default(0),
    ...stampColumns,
  },
  (t) => [primaryKey({ name: 'hdk_article_metrics_daily_pk', columns: [t.articleId, t.day] })],
);

// --- Пробелы в знаниях (веха K4, задача 5; миграция 0206) ---

/**
 * Пробелы в знаниях (KB-26): тема, по которой нет статьи. Строка на источник, модуль и ключ темы; текст после маски
 * данных, без пользователя, организации и обращения. Пишет ночная задача kb.gaps, читает сотрудник с уровнем 2,
 * состояние и статью меняет уровень 3 (остальные колонки сотруднику закрывает триггер).
 */
export const kbGaps = pgTable('hdk_gaps', {
  gapId: uuid('gap_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  moduleId: uuid('module_id'),
  articleId: uuid('article_id'),
  topic: text('topic').notNull(),
  /** Свёрнутый текст без стоп-слов (gap-topic.ts). */
  topicKey: text('topic_key').notNull(),
  source: text('source').$type<GapSource>().notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  examples: text('examples').array().notNull().default(sql`'{}'`),
  /** Сколько раз тема встретилась за окно сборки (90 суток). */
  count: integer('count').notNull(),
  lastSeenOn: timestamp('last_seen_on', { withTimezone: true }).notNull(),
  status: text('status').$type<GapStatus>().notNull().default('open'),
  ...stampColumns,
  /** Тему видит AI-сотрудник: все появления это поиск посетителя (веха K8, миграция 0257; решение 0259). */
  agentVisible: boolean('agent_visible').notNull().default(false),
});

// Веха K3, поток В (миграции 0188 и 0189; решение 0232): оценки статей и комментарии клиентов.

/**
 * Оценка статьи читателем (KB-03, KB-62). Клиент добавляет строку сам, посетитель через функцию базы
 * app.kb_feedback_add_public; читают сотрудники по уровню 1 в пространстве статьи и система.
 */
export const kbFeedback = pgTable('hdk_feedback', {
  feedbackId: uuid('feedback_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  articleId: uuid('article_id').notNull(),
  versionId: uuid('version_id').notNull(),
  /** Вошедший клиент; у посетителя пусто. */
  userId: uuid('user_id'),
  articleNumber: bigint('article_number', { mode: 'number' }).notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  /** Посетитель: HMAC адреса и строки браузера с суточной солью; у клиента пусто. */
  visitorHash: text('visitor_hash'),
  helpful: boolean('helpful').notNull(),
  reason: text('reason').$type<import('./pref').FeedbackReason>(),
  comment: text('comment'),
  /** Учтена в счётчиках статьи: ставит система. */
  appliedOn: timestamp('applied_on', { withTimezone: true }),
  /** Учтена в пометке "требует проверки": ставит система. */
  markedOn: timestamp('marked_on', { withTimezone: true }),
  createdOn: timestamp('created_on', { withTimezone: true }).notNull().defaultNow(),
  /** Посетитель для порога "требует проверки": HMAC только адреса (IPv6 по /64) с суточной солью (миграция 0216). */
  readerHash: text('reader_hash'),
});

/**
 * Комментарий клиента к статье (KB-04, KB-60). Клиент видит из таблицы только свои строки, чужие опубликованные
 * читает через представление hdk_comments_shown; модерирует сотрудник с уровнем 3 в пространстве статьи.
 */
export const kbComments = pgTable('hdk_comments', {
  orgId: uuid('org_id').notNull(),
  commentId: uuid('comment_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  articleId: uuid('article_id').notNull(),
  authorId: uuid('author_id').notNull(),
  moderatedBy: uuid('moderated_by'),
  articleNumber: bigint('article_number', { mode: 'number' }).notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  /** Имя автора на момент комментария, без организации; у обезличенного автора пусто. */
  authorName: text('author_name'),
  body: text('body').notNull(),
  rejectReason: text('reject_reason'),
  moderatedOn: timestamp('moderated_on', { withTimezone: true }),
  status: text('status').$type<import('./pref').CommentState>().notNull().default('pending'),
  createdOn: timestamp('created_on', { withTimezone: true }).notNull().defaultNow(),
});

// --- Ответы AI по справке (веха K4, поток В, задачи 6 и 7; миграции 0210 и 0211) ---

/** Найденная часть, показанная модели: только идентификаторы, без текста (hdk_answers.offered). */
export type AnswerOfferedRef = { articleId: string; locale: Locale; versionId: string; part: number; blockIds: string[] };

/**
 * Ответы AI (KB-14, KB-46): вопрос после очистки, язык, вид спрашивающего, показанное модели, выбор после сверки и
 * связующая фраза по шаблону. Без текста статей и без пользователя, организации, адреса и сессии: строку находит
 * браузер по токену опроса (в базе хеш). Пишет система, читает сотрудник с уровнем 2.
 */
export const kbAnswers = pgTable('hdk_answers', {
  /** Случайный идентификатор (не uuidv7): уходит в браузер. */
  answerId: uuid('answer_id')
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  searchLogId: uuid('search_log_id'),
  pollTokenHash: text('poll_token_hash').notNull(),
  questionClean: text('question_clean').notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  actorKind: text('actor_kind').$type<KbActorKind>().notNull(),
  status: text('status').$type<AnswerStatus>().notNull().default('pending'),
  offered: jsonb('offered').$type<AnswerOfferedRef[]>().notNull(),
  leadId: text('lead_id').$type<AnswerLeadId>(),
  blockRefs: jsonb('block_refs').$type<AnswerPick[]>(),
  articleIds: uuid('article_ids').array().notNull().default(sql`'{}'`),
  aiRunId: uuid('ai_run_id'),
  fromCache: boolean('from_cache').notNull().default(false),
  /** Истина: ответ помог; ложь: не помог. */
  rating: boolean('rating'),
  answeredOn: timestamp('answered_on', { withTimezone: true }),
  ...stampColumns,
  // Колонка добавлена миграцией 0504 после штампов: порядок как в базе (проверка schema-drift).
  /** Ответ блоками статей или уточнение между найденными статьями (решение 0510). */
  mode: text('mode').$type<AnswerMode>().notNull().default('answer'),
});

/** Сохранённые ответы посетителям (ТЗ 18.8, kb_answer_cache): HMAC вопроса и язык, выбор с версиями копий. Только система. */
export const kbAnswerCache = pgTable('hdk_answer_cache', {
  cacheId: uuid('cache_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  questionHash: text('question_hash').notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  leadId: text('lead_id').$type<AnswerLeadId>().notNull(),
  blockRefs: jsonb('block_refs').$type<AnswerPick[]>().notNull(),
  articleIds: uuid('article_ids').array().notNull(),
  expiresOn: timestamp('expires_on', { withTimezone: true }).notNull(),
  ...stampColumns,
});

// Веха K4, поток Г (миграция 0215; решение 0237): регламенты поддержки вместо памяток первой линии (KB-54).

/**
 * Привязка регламента (статья вида regulation) к модулю и типу обращения. Модуль пуст: общий регламент типа. Читают
 * сотрудники, которым видна статья, пишет уровень 4 в её пространстве и система при переносе памяток.
 */
export const kbRegulationBindings = pgTable('hdk_regulation_bindings', {
  bindingId: uuid('binding_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  articleId: uuid('article_id').notNull(),
  moduleId: uuid('module_id'),
  ticketType: text('ticket_type').$type<'bug' | 'question' | 'service_request'>().notNull(),
  /** Памятка первой линии, из которой перенесён регламент (hub kb:playbooks-transfer). */
  sourcePlaybookId: uuid('source_playbook_id'),
  ...stampColumns,
});

// --- Очередь сброса кеша Cloudflare (веха K3, задача Г1; миграция 0194, решение 0233) ---

/**
 * Адрес открытой справки, который нужно сбросить в кеше Cloudflare: статья, раздел или главная. Пишут только триггеры
 * базы в транзакции изменения; читает, отмечает и чистит система (задача kb.cdn_purge).
 */
export const kbCdnPurges = pgTable('hdk_cdn_purges', {
  purgeId: uuid('purge_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  kind: text('kind').$type<'article' | 'section' | 'home' | 'release'>().notNull(),
  /** Язык копии или названия раздела, от которого взят slug; у главной пусто. */
  locale: text('locale').$type<Locale>(),
  articleNumber: bigint('article_number', { mode: 'number' }),
  slug: text('slug'),
  sectionNumber: bigint('section_number', { mode: 'number' }),
  sectionSlug: text('section_slug'),
  /** Неудачи сброса; на пятой строка брошена. */
  attempts: smallint('attempts').notNull().default(0),
  doneOn: timestamp('done_on', { withTimezone: true }),
  failedOn: timestamp('failed_on', { withTimezone: true }),
  ...stampColumns,
  releaseVersion: text('release_version'),
});

// --- Веха K5, поток Б, задача 5: глоссарий статей (KB-40; миграция 0226, решение 0241) ---

/** Строки термина по языкам: русский обязателен (ограничение hdk_glossary_terms_c1). */
export type GlossaryTerms = { ru: string; uz?: string; en?: string };
/** Варианты по языкам: только заданные языки, у каждого 1-10 строк. */
export type GlossaryVariants = Partial<Record<Locale, string[]>>;

/**
 * Термин глоссария статей: общий для всех пространств. Читают сотрудники с уровнем 1 и система, пишут управляющий
 * (уровень 5 хотя бы в одном пространстве) и система; клиенту, посетителю и AI-сотруднику закрыт.
 */
export const kbGlossaryTerms = pgTable('hdk_glossary_terms', {
  termId: uuid('term_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  terms: jsonb('terms').$type<GlossaryTerms>().notNull(),
  allowed: jsonb('allowed').$type<GlossaryVariants>().notNull().default({}),
  forbidden: jsonb('forbidden').$type<GlossaryVariants>().notNull().default({}),
  /** Пояснение для сотрудников; в модель не уходит. */
  note: text('note'),
  ...stampColumns,
});

// --- Проверка ссылок статей (веха K5, поток Г, задача 12; миграция 0234, решение 0243) ---

/**
 * Итог последней проверки одной ссылки блока версии статьи (UX-W-19, K-T6). Пишет только система (задача kb.links по
 * кнопке и ночью), читает сотрудник с уровнем 1 в пространстве статьи.
 */
export const kbLinkChecks = pgTable('hdk_link_checks', {
  checkId: uuid('check_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  articleId: uuid('article_id').notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  versionId: uuid('version_id').notNull(),
  blockId: text('block_id').notNull(),
  /** Адрес как в документе; у блока "ссылка на статью" article:<номер>. */
  url: text('url').notNull(),
  kind: text('kind').$type<LinkKind>().notNull(),
  state: text('state').$type<LinkState>().notNull(),
  httpStatus: smallint('http_status'),
  /** Узел назначения переадресации (по нему никто не идёт). */
  locationHost: text('location_host'),
  /** Неудач подряд; две дают broken. */
  failCount: smallint('fail_count').notNull().default(0),
  checkedOn: timestamp('checked_on', { withTimezone: true }).notNull().defaultNow(),
  ...stampColumns,
});

/** Ночной обход ссылок: когда версия пройдена последний раз, в том числе без ссылок (миграция 0238, решение 0244). */
export const kbLinkSweeps = pgTable('hdk_link_sweeps', {
  versionId: uuid('version_id').primaryKey(),
  sweptOn: timestamp('swept_on', { withTimezone: true }).notNull().defaultNow(),
  ...stampColumns,
});

/** Задание читателя на выгрузку статьи или раздела базы знаний. */
export const kbExports = pgTable('hdk_exports', {
  exportId: uuid('export_id').primaryKey().default(sql`uuidv7()`),
  requestedBy: text('requested_by').notNull().default(sql`app.user_id()`),
  actorKind: text('actor_kind').notNull().default(sql`app.actor_type()`),
  orgId: uuid('org_id').default(sql`app.org_id()`),
  target: text('target').notNull(),
  targetNumber: bigint('target_number', { mode: 'number' }).notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  format: text('format').notNull(),
  status: text('status').notNull().default('queued'),
  storageKey: text('storage_key'),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  ...stampColumns,
  attempt: integer('attempt').notNull().default(0),
  leaseId: uuid('lease_id'),
  leaseUntil: timestamp('lease_until', { withTimezone: true }),
  nextAttemptOn: timestamp('next_attempt_on', { withTimezone: true }).notNull().defaultNow(),
  manifestHash: text('manifest_hash'),
  articleNumbers: bigint('article_numbers', { mode: 'number' }).array(),
});

/** Запуск импорта (K7): источник, отчёт и данные для повторной обработки. */
export const kbImportRuns = pgTable('hdk_import_runs', {
  runId: uuid('run_id').primaryKey().default(sql`uuidv7()`),
  spaceId: uuid('space_id').notNull(),
  source: text('source').$type<'notion' | 'markdown' | 'docx' | 'openapi' | 'site'>().notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  startedBy: text('started_by').notNull().default(sql`app.user_id()`),
  status: text('status').$type<'queued' | 'running' | 'completed' | 'partial' | 'failed'>().notNull().default('queued'),
  counts: jsonb('counts').$type<{ created: number; skipped: number; failed: number }>().notNull().default({ created: 0, skipped: 0, failed: 0 }),
  filename: text('filename'),
  upload: customType<{ data: Buffer }>({ dataType: () => 'bytea' })('upload'),
  urls: jsonb('urls').$type<string[]>(),
  mediaRefs: jsonb('media_refs').$type<Record<string, { id: string; stored: boolean }>>().notNull().default({}),
  leaseId: uuid('lease_id'),
  leaseUntil: timestamp('lease_until', { withTimezone: true }),
  createdOn: timestamp('created_on', { withTimezone: true }).notNull().defaultNow(),
  /** План HDK3, А7 (миграция 0620, колонка в конце таблицы: порядок как в базе): раздел той же базы для черновиков. */
  sectionId: uuid('section_id'),
});

/** Итог обработки материала, уникальный по исходному адресу в своём запуске. */
export const kbImportItems = pgTable('hdk_import_items', {
  runId: uuid('run_id').notNull(),
  sourceRef: text('source_ref').notNull(),
  title: text('title').notNull().default(''),
  articleId: uuid('article_id'),
  status: text('status').$type<'created' | 'skipped' | 'failed'>().notNull(),
  warnings: jsonb('warnings').$type<string[]>().notNull().default([]),
  oldPath: text('old_path'),
}, (table) => [primaryKey({ name: 'hdk_import_items_pk', columns: [table.runId, table.sourceRef] })]);

// Веха K5, поток В, задача 9 (миграции 0230, 0231; решение 0242): проверка качества Claude. Видят сотрудники по уровню в
// пространстве статьи и система; клиенту, посетителю и AI-сотруднику закрыто.

/** Блок, показанный модели: идентификатор и хеш узла на момент проверки, без текста. */
export type QualityShownBlock = { id: string; hash: string };

/** Отчёты проверки качества: запрос автора по версии (pending) и итог задачи kb.quality, один раз. */
export const kbQualityReports = pgTable('hdk_quality_reports', {
  reportId: uuid('report_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  articleId: uuid('article_id').notNull(),
  versionId: uuid('version_id').notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  aiRunId: uuid('ai_run_id'),
  model: text('model'),
  docHash: text('doc_hash'),
  shown: jsonb('shown').$type<QualityShownBlock[]>(),
  droppedCount: integer('dropped_count').notNull().default(0),
  finishedOn: timestamp('finished_on', { withTimezone: true }),
  state: text('state').$type<QualityReportState>().notNull().default('pending'),
  ...stampColumns,
});

/** Замечания к блокам версии: модели после сверки кодом или кода (глоссарий). Меняется только состояние. */
export const kbQualityFindings = pgTable('hdk_quality_findings', {
  findingId: uuid('finding_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  reportId: uuid('report_id').notNull(),
  articleId: uuid('article_id').notNull(),
  /** Кто принял или отклонил. Время ставит база. */
  resolvedBy: uuid('resolved_by'),
  blockId: text('block_id').notNull(),
  blockHash: text('block_hash').notNull(),
  source: text('source').$type<QualitySource>().notNull(),
  kind: text('kind').$type<QualityKind>().notNull(),
  text: text('text').notNull(),
  suggestion: text('suggestion'),
  orderNo: smallint('order_no').notNull(),
  resolvedOn: timestamp('resolved_on', { withTimezone: true }),
  status: text('status').$type<QualityFindingState>().notNull().default('open'),
  ...stampColumns,
});

// План HDK3, часть В (миграция 0616): база вида "Документация API". Клиенту и посетителю таблицы закрыты.

export type ApiSpecStatus = 'draft' | 'published' | 'superseded';
/** Версии спецификации OpenAPI базы. */
export const kbApiSpecs = pgTable('hdk_api_specs', {
  specId: uuid('spec_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  spaceId: uuid('space_id').notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  title: text('title').notNull(),
  version: text('version').notNull(),
  fileName: text('file_name').notNull(),
  fingerprint: text('fingerprint').notNull(),
  /** json, а не jsonb: порядок методов и полей из файла нужен справочнику. */
  source: json('source').$type<JsonObject>().notNull(),
  operationCount: integer('operation_count').notNull(),
  changes: jsonb('changes').$type<Difference[]>().notNull().default([]),
  status: text('status').$type<ApiSpecStatus>().notNull().default('draft'),
  publishedOn: timestamp('published_on', { withTimezone: true }),
  ...stampColumns,
});

/** Метод API и его статья: адрес статьи не меняется между версиями. */
export const kbApiMethods = pgTable('hdk_api_methods', {
  methodId: uuid('method_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  spaceId: uuid('space_id').notNull(),
  articleId: uuid('article_id').notNull(),
  operationKey: text('operation_key').notNull(),
  operation: text('operation'),
  ...stampColumns,
});
