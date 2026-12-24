import { date, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import type { Locale } from '@/i18n/locales';
import type { KbAudience } from './pref';

export const releaseDraftJobs = pgTable('hdk_release_draft_jobs', {
  jobId: uuid('job_id').primaryKey().default(sql`uuidv7()`),
  requestedBy: uuid('requested_by').notNull().default(sql`app.user_id()::uuid`),
  locale: text('locale').$type<Locale>().notNull(),
  ideaNumbers: integer('idea_numbers').array().notNull(),
  taskIds: uuid('task_ids').array().notNull(),
  status: text('status', { enum: ['pending','ready','failed'] }).notNull().default('pending'),
  wording: jsonb('wording').$type<{ idea: string; task: string }>(),
  createdOn: timestamp('created_on', { withTimezone: true }).notNull().defaultNow(),
});

export const releases = pgTable('hdk_releases', {
  releaseId: uuid('release_id').primaryKey().default(sql`uuidv7()`),
  version: text('version').notNull(),
  releasedAt: date('released_at', { mode: 'string' }).notNull(),
  status: text('status', { enum: ['draft', 'published'] }).notNull().default('draft'),
  audience: text('audience').$type<KbAudience>().notNull(),
  moduleIds: uuid('module_ids').array().notNull().default(sql`'{}'::uuid[]`),
  revision: integer('revision').notNull().default(1),
});
export const releaseTranslations = pgTable('hdk_release_translations', {
  releaseId: uuid('release_id').notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  title: text('title').notNull(),
  intro: text('intro').notNull(),
}, (t) => [primaryKey({ columns: [t.releaseId, t.locale] })]);
export const releaseItems = pgTable('hdk_release_items', {
  itemId: uuid('item_id').primaryKey().default(sql`uuidv7()`),
  releaseId: uuid('release_id').notNull(),
  kind: text('kind', { enum: ['new', 'improved', 'fixed'] }).notNull(),
  moduleId: uuid('module_id'),
  position: integer('position').notNull(),
  articleId: uuid('article_id'),
  ideaId: uuid('idea_id'),
  knownProblemId: uuid('known_problem_id'),
});
export const releaseItemTranslations = pgTable('hdk_release_item_translations', {
  itemId: uuid('item_id').notNull(),
  locale: text('locale').$type<Locale>().notNull(),
  text: text('text').notNull(),
}, (t) => [primaryKey({ columns: [t.itemId, t.locale] })]);

export const releaseLinks = pgTable('hdk_release_links', {
  linkId: uuid('link_id').primaryKey().default(sql`uuidv7()`),
  releaseId: uuid('release_id').notNull(),
  devTaskId: uuid('dev_task_id'),
  ticketId: uuid('ticket_id'),
});
