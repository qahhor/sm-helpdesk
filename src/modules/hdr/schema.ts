import { sql } from 'drizzle-orm';
import { boolean, date, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { stampColumns } from '@/db/columns';
import type { TagColor } from './pref';

// Модуль hdr: справочники. Таблицы, ограничения и политики RLS создают миграции drizzle/0002_hdr_hdc_tables.sql
// (модули), 0019_sla_calendar.sql (сроки и календарь), 0025_line_transfers.sql (памятки), 0026_reply_templates.sql,
// 0055_hdr_hdt_tags.sql, 0302_hdr_calendar_special_days.sql, 0371_hdr_sla_category_policies.sql и 0604_hdr_module_order.sql. Здесь только
// описание колонок для запросов.

/** Текст по языкам. Русский вариант обязателен: он запасной для остальных языков. */
export type LocalizedText = { ru: string; uz?: string; en?: string } & Record<string, string | undefined>;

export type ModuleScreen = { code: string; name: LocalizedText };

export const productModules = pgTable('hdr_product_modules', {
  moduleId: uuid('module_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  parentId: uuid('parent_id'),
  name: jsonb('name').$type<LocalizedText>().notNull(),
  screens: jsonb('screens')
    .$type<ModuleScreen[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  state: text('state', { enum: ['active', 'passive'] })
    .notNull()
    .default('active'),
  code: text('code').notNull(),
  ...stampColumns,
  // Миграция 0604 добавила колонку в конец таблицы: порядок как в базе (проверка schema-drift).
  orderNo: integer('order_no').notNull().default(0),
});

export type ProductModule = typeof productModules.$inferSelect;

/** График недели: ключ "0".."6" (0 воскресенье), значение ["HH:MM", "HH:MM"] или null для выходного. */
export type WeekHours = Record<'0' | '1' | '2' | '3' | '4' | '5' | '6', [string, string] | null>;
/** Особые дни (миграция 0302, решение 0316): дата "ГГГГ-ММ-ДД" и часы работы в этот день. */
export type SpecialDays = Record<string, [string, string]>;
/** Названия праздников и особых дней по дате. */
export type DayNames = Record<string, string>;

export const businessCalendars = pgTable('hdr_business_calendars', {
  calendarId: uuid('calendar_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  code: text('code').notNull(),
  timezone: text('timezone').notNull(),
  weekHours: jsonb('week_hours').$type<WeekHours>().notNull(),
  holidays: date('holidays', { mode: 'string' })
    .array()
    .notNull()
    .default(sql`'{}'`),
  ...stampColumns,
  // Миграция 0302 добавила колонки в конец таблицы: порядок как в базе (проверка schema-drift).
  specialDays: jsonb('special_days').$type<SpecialDays>().notNull().default({}),
  dayNames: jsonb('day_names').$type<DayNames>().notNull().default({}),
});

export const slaPolicies = pgTable('hdr_sla_policies', {
  priority: text('priority', { enum: ['p1', 'p2', 'p3', 'p4'] }).primaryKey(),
  firstResponseMinutes: integer('first_response_minutes').notNull(),
  resolutionMinutes: integer('resolution_minutes'),
  resolutionDays: integer('resolution_days'),
  clock: text('clock', { enum: ['business', '24x7'] })
    .notNull()
    .default('business'),
  calendarId: uuid('calendar_id').notNull(),
  ...stampColumns,
});

export type PlaybookTicketType = 'bug' | 'question' | 'service_request';

export const playbooks = pgTable('hdr_l1_playbooks', {
  playbookId: uuid('playbook_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  moduleId: uuid('module_id'),
  ticketType: text('ticket_type').$type<PlaybookTicketType>().notNull(),
  body: text('body').notNull(),
  ownerId: uuid('owner_id').notNull(),
  ...stampColumns,
});

export const replyTemplates = pgTable('hdr_reply_templates', {
  templateId: uuid('template_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  shortcut: text('shortcut').notNull(),
  title: text('title').notNull(),
  body: jsonb('body').$type<LocalizedText>().notNull(),
  moduleId: uuid('module_id'),
  isEnabled: boolean('is_enabled').notNull().default(true),
  ...stampColumns,
});

/** Справочник тегов обращений (FR-AUTO-13, миграция 0055). Название уникально без учёта регистра. */
export const tags = pgTable('hdr_tags', {
  tagId: uuid('tag_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  name: text('name').notNull(),
  color: text('color').$type<TagColor>().notNull().default('gray'),
  ...stampColumns,
  /** Когда ставить тег (миграция 0614, колонка в конце таблицы: порядок как в базе). */
  description: text('description'),
});

/** Сроки SLA по категории клиента вместо общих сроков приоритета (план SQ1, решение 0424; миграция 0371). */
export const slaCategoryPolicies = pgTable('hdr_sla_category_policies', {
  category: text('category', { enum: ['A', 'B', 'C', 'D'] }).notNull(),
  priority: text('priority', { enum: ['p1', 'p2', 'p3', 'p4'] }).notNull(),
  firstResponseMinutes: integer('first_response_minutes').notNull(),
  resolutionMinutes: integer('resolution_minutes'),
  resolutionDays: integer('resolution_days'),
  ...stampColumns,
});

/** Версии сценариев (CC1). */
export const contactScripts = pgTable('hdr_contact_scripts', {
  scriptId: uuid('script_id').primaryKey().default(sql`uuidv7()`),
  goal: text('goal').notNull(),
  revision: integer('revision').notNull(),
  status: text('status').notNull(),
  steps: jsonb('steps').notNull(),
  ...stampColumns,
});
