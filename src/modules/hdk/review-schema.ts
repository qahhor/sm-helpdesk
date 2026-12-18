import { sql } from 'drizzle-orm';
import { boolean, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { stampColumns } from '@/db/columns';

export const hdkMaterialReviews = pgTable('hdk_material_reviews', {
  reviewId: uuid('review_id').notNull().default(sql`uuidv7()`),
  articleId: uuid('article_id').notNull(),
  versionId: uuid('version_id').notNull(),
  fingerprint: text('fingerprint').notNull(),
  checks: jsonb('checks').notNull(),
  reference: text('reference').notNull(),
  verdict: text('verdict').notNull(),
  reviewerId: uuid('reviewer_id').notNull(),
  ...stampColumns,
}, (t) => [primaryKey({ name: 'hdk_material_reviews_pk', columns: [t.reviewId] })]);

export const hdkReviewScopes = pgTable('hdk_review_scopes', {
  scopeId: uuid('scope_id').notNull().default(sql`uuidv7()`),
  spaceId: uuid('space_id').notNull(),
  settings: jsonb('settings').notNull(),
  reviewerId: uuid('reviewer_id').notNull(),
  ...stampColumns,
}, (t) => [primaryKey({ name: 'hdk_review_scopes_pk', columns: [t.scopeId] })]);

export const hdkApiCatalogs = pgTable('hdk_api_catalogs', {
  catalogId: uuid('catalog_id').notNull().default(sql`uuidv7()`),
  spaceId: uuid('space_id').notNull(),
  service: text('service').notNull(),
  version: text('version').notNull(),
  audience: text('audience').notNull(),
  fingerprint: text('fingerprint').notNull(),
  operations: jsonb('operations').notNull(),
  expected: integer('expected').notNull(),
  complete: boolean('complete').notNull(),
  reviewerId: uuid('reviewer_id').notNull(),
  ...stampColumns,
}, (t) => [primaryKey({ name: 'hdk_api_catalogs_pk', columns: [t.catalogId] })]);

export const hdkApiProfiles = pgTable('hdk_api_profiles', {
  catalogId: uuid('catalog_id').notNull(),
  profiles: jsonb('profiles').notNull(),
  ...stampColumns,
}, (t) => [primaryKey({ name: 'hdk_api_profiles_pk', columns: [t.catalogId] })]);

export const hdkReleaseApiPairs = pgTable('hdk_release_api_pairs', {
  pairId: uuid('pair_id').notNull().default(sql`uuidv7()`),
  releaseId: uuid('release_id').notNull(),
  baseId: uuid('base_id').notNull(),
  targetId: uuid('target_id').notNull(),
  reviewerId: uuid('reviewer_id').notNull(),
  revision: integer('revision').notNull(),
  isActive: boolean('is_active').notNull(),
  ...stampColumns,
}, (t) => [primaryKey({ name: 'hdk_release_api_pairs_pk', columns: [t.pairId] })]);

export const hdkApiLinks = pgTable('hdk_api_links', {
  linkId: uuid('link_id').notNull().default(sql`uuidv7()`),
  catalogId: uuid('catalog_id').notNull(),
  operation: text('operation').notNull(),
  articleId: uuid('article_id').notNull(),
  versionId: uuid('version_id').notNull(),
  fingerprint: text('fingerprint').notNull(),
  section: text('section').notNull(),
  checks: jsonb('checks').notNull(),
  verdict: text('verdict').notNull(),
  reviewerId: uuid('reviewer_id').notNull(),
  ...stampColumns,
}, (t) => [primaryKey({ name: 'hdk_api_links_pk', columns: [t.linkId] })]);

export const hdkReleaseScopes = pgTable('hdk_release_scopes', {
  scopeId: uuid('scope_id').notNull().default(sql`uuidv7()`),
  releaseId: uuid('release_id').notNull(),
  revision: integer('revision').notNull(),
  published: boolean('published').notNull(),
  items: jsonb('items').notNull(),
  reviewerId: uuid('reviewer_id').notNull(),
  ...stampColumns,
}, (t) => [primaryKey({ name: 'hdk_release_scopes_pk', columns: [t.scopeId] })]);

export const hdkReleaseChecks = pgTable('hdk_release_checks', {
  checkId: uuid('check_id').notNull().default(sql`uuidv7()`),
  releaseId: uuid('release_id').notNull(),
  revision: integer('revision').notNull(),
  articleId: uuid('article_id').notNull(),
  locale: text('locale').notNull(),
  initialId: uuid('initial_id'),
  dueOn: timestamp('due_on', { withTimezone: true }).notNull(),
  ownerId: uuid('owner_id'),
  verdict: text('verdict').notNull(),
  finalId: uuid('final_id'),
  reviewerId: uuid('reviewer_id'),
  ...stampColumns,
}, (t) => [primaryKey({ name: 'hdk_release_checks_pk', columns: [t.checkId] })]);

export const hdkInventoryReviews = pgTable('hdk_inventory_reviews', {
  reviewId: uuid('review_id').notNull().default(sql`uuidv7()`),
  termId: uuid('term_id'),
  articleTemplateId: uuid('article_template_id'),
  blockId: uuid('block_id'),
  fileId: uuid('file_id'),
  mediaId: uuid('media_id'),
  checkId: uuid('check_id'),
  linkId: uuid('link_id'),
  playbookId: uuid('playbook_id'),
  replyTemplateId: uuid('reply_template_id'),
  macroId: uuid('macro_id'),
  channelTemplateId: uuid('channel_template_id'),
  problemId: uuid('problem_id'),
  announcementId: uuid('announcement_id'),
  broadcastId: uuid('broadcast_id'),
  policyId: uuid('policy_id'),
  previousId: uuid('previous_id'),
  fingerprint: text('fingerprint').notNull(),
  checks: jsonb('checks').notNull(),
  verdict: text('verdict').notNull(),
  reviewerId: uuid('reviewer_id').notNull(),
  ...stampColumns,
}, (t) => [primaryKey({ name: 'hdk_inventory_reviews_pk', columns: [t.reviewId] })]);
