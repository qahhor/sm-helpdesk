import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import { type SystemActor, withActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { type MailAccessCheck, type StaffContext, writeAudit } from '@/modules/hdc/api';
import { releaseIdeaTx } from '@/modules/hdi/api/development';
import { visibleIdeaNumbersTx } from '@/modules/hdi/api/board';
import { problemNumbersTx } from '@/modules/hdp/api/agent-drafts';
import { enqueueReleaseMailTx, wakeOutbox } from '@/modules/hdn/api/outbox';
import { hasActiveClientOrgTx } from '@/modules/hdu/api/orgs';
import { markNeedsReviewTx } from '../core/freshness';
import { HdkError } from '../error';
import { snapshotRelease } from './release-evidence';
import { RELEASE_SUBJECT_MARK } from '../release-draft';
import { canEditReleases, hasHiddenReleaseArticlesTx } from './release-editor';

const publication = z.strictObject({ releaseId: z.uuid(), revision: z.int().positive() });
const system: SystemActor = { type: 'system', job: 'kb.release_review' };

function requireProduct(ctx: StaffContext) {
  if (!canEditReleases(ctx)) throw new HdkError('forbidden');
}

/** Снимает задачу и ставит пометки в одной транзакции. При остановке процесса задача остаётся в очереди. */
export async function processReleaseReviews(actor: SystemActor, releaseId?: string): Promise<void> {
  if (actor.type !== 'system') throw new HdkError('forbidden');
  for (;;) {
    const done = await withActor(actor, async (tx) => {
      const next = await tx.execute<{ release_id: string }>(sql`
        delete from hdk_release_review_queue where release_id = (
          select release_id from hdk_release_review_queue
          ${releaseId ? sql`where release_id = ${releaseId}::uuid` : sql``}
          order by release_id limit 1
        ) returning release_id`);
      const id = next.rows[0]?.release_id;
      if (!id) return false;
      await tx.execute(sql`select set_config('app.release_review_id', ${id}, true)`);
      const modules = await tx.execute<{ id: string }>(sql`
        select unnest(module_ids) as id from hdk_releases where release_id = ${id}
        union select module_id from hdk_release_items where release_id = ${id} and module_id is not null`);
      await markNeedsReviewTx(tx, { reason: 'release', moduleIds: modules.rows.map((row) => row.id) });
      return true;
    });
    if (!done || releaseId) return;
  }
}

export async function publishRelease(ctx: StaffContext, input: unknown): Promise<{ published: boolean }> {
  requireProduct(ctx);
  const parsed = publication.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const { releaseId, revision } = parsed.data;
  const published = await withActor(ctx.actor, async (tx) => {
    const claimed = await tx.execute<{ version: string; audience: string; released_at: string }>(sql`
      update hdk_releases set status = 'published', revision = revision + 1
       where release_id = ${releaseId} and status = 'draft' and revision = ${revision}
       returning version, audience, released_at::text`);
    const release = claimed.rows[0];
    if (!release) {
      const current = await tx.execute<{status: string}>(sql`select status from hdk_releases where release_id = ${releaseId}`);
      if (!current.rows.length) throw new HdkError('not_found');
      if (current.rows[0]!.status === 'published') return false;
      throw new HdkError('conflict');
    }
    const readiness = await tx.execute(sql`select 1
      where exists (select 1 from hdk_release_translations where release_id = ${releaseId} and btrim(title) <> '')
        and exists (select 1 from hdk_release_items where release_id = ${releaseId})
        and not exists (
          select 1 from hdk_release_items i where i.release_id = ${releaseId}
          and not exists (select 1 from hdk_release_item_translations t where t.item_id = i.item_id and btrim(t.text) <> '')
        )
        and not exists (
          select 1 from hdk_release_items i join hdk_release_item_translations t on t.item_id = i.item_id
          where i.release_id = ${releaseId} and strpos(t.text, ${RELEASE_SUBJECT_MARK}) > 0
        )`);
    if (!readiness.rows.length) throw new HdkError('not_ready');
    const ideas = await tx.execute<{idea_id: string}>(sql`select distinct idea_id from hdk_release_items where release_id = ${releaseId} and idea_id is not null`);
    if (ideas.rows.length && release.audience === 'internal') throw new HdkError('release_audience_conflict');
    if (await hasHiddenReleaseArticlesTx(tx, releaseId)) throw new HdkError('forbidden');
    const numbers = await visibleIdeaNumbersTx(tx, ideas.rows.map((row) => row.idea_id));
    if (numbers.size !== ideas.rows.length) throw new HdkError('not_ready');
    for (const number of [...numbers.values()].sort((a, b) => a - b)) {
      try {
        await releaseIdeaTx(tx, { number, version: release.version, releasedOn: release.released_at }, true);
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'bad_transition') throw new HdkError('not_ready');
        throw error;
      }
    }
    if (release.audience !== 'internal') {
      const subscriptions = await tx.execute<{ user_id: string }>(sql`select user_id from hdk_release_subscriptions`);
      await enqueueReleaseMailTx(tx, subscriptions.rows.map((s) => s.user_id), releaseId, release.version);
    }
    await tx.execute(sql`insert into hdk_release_review_queue (release_id) values (${releaseId})`);
    await snapshotRelease(tx,releaseId,revision+1);
    await writeAudit(tx, { action: 'kb.release_published', objectType: 'kb_release', objectId: releaseId, diff: { version: release.version, status: 'published' } });
    return true;
  });
  // Очереди уже записаны. При сбое после COMMIT их подберут фоновые задачи.
  await processReleaseReviews({ ...system, wide: 'portal' }, releaseId).catch(() => logEvent('error', 'kb.release_review_pending', { releaseId }));
  if (published) await wakeOutbox();
  return { published };
}

export const releaseMailAccess: MailAccessCheck = async ({ userId, payload }) => {
  const releaseId = z.uuid().safeParse(payload.releaseId);
  if (!releaseId.success || !z.uuid().safeParse(userId).success) return false;
  return withActor(system, async (tx) => {
    const rows = await tx.execute(sql`select 1 from hdk_releases r
      where r.release_id = ${releaseId.data} and r.status = 'published' and r.audience in ('public','clients')
        and exists (select 1 from hdk_release_subscriptions where user_id = ${userId})`);
    return rows.rows.length > 0 && await hasActiveClientOrgTx(tx, userId);
  });
};

export async function problemsToReview(ctx: StaffContext, releaseId: string): Promise<number[]> {
  requireProduct(ctx);
  if (!z.uuid().safeParse(releaseId).success) throw new HdkError('invalid_input');
  return withActor(ctx.actor, async (tx) => {
    const rows = await tx.execute<{known_problem_id: string}>(sql`select distinct i.known_problem_id
      from hdk_releases r join hdk_release_items i using (release_id)
      where r.release_id = ${releaseId} and r.status = 'published' and i.known_problem_id is not null`);
    const numbers = await problemNumbersTx(tx, rows.rows.map((row) => row.known_problem_id), { excludeClosed: true });
    return [...numbers.values()].sort((a, b) => a - b);
  });
}
