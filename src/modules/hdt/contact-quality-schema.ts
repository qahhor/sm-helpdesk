import { sql } from 'drizzle-orm';
import { integer, jsonb, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { stampColumns } from '@/db/columns';

export const contactReviewDrafts = pgTable('hdt_contact_review_drafts', {
  orgId: uuid('org_id').notNull(),
  draftId: uuid('draft_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  contactId: uuid('contact_id').notNull(),
  agentId: uuid('agent_id').notNull(),
  reviewerId: uuid('reviewer_id').notNull(),
  version: integer('version').notNull(),
  revision: integer('revision').notNull(),
  fields: jsonb('fields').notNull(),
  expiresOn: timestamp('expires_on', { withTimezone: true })
    .notNull()
    .default(sql`now()+interval '24 hours'`),
  ...stampColumns,
});
