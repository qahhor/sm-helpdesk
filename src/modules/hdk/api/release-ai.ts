import 'server-only';
import * as z from 'zod';
import { and, eq } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { withActor, type SystemActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import { logEvent } from '@/lib/log';
import { releaseWording } from '@/modules/hda/api/release-wording';
import { consumeRateLimit, enqueueRequired, rateKey, type StaffContext } from '@/modules/hdc/api';
import { releaseIdeaSourcesTx } from '@/modules/hdi/api/release-sources';
import { releaseTaskSourcesTx } from '@/modules/hdw/api/release-sources';
import { errorCodeOf, HdkError } from '../error';
import { RELEASE_SUBJECT_MARK, type ReleaseItemInput } from '../release-draft';
import { releaseDraftJobs } from '../release-schema';
import { aiAuthoringEnabled } from './ai-authoring';
import { AI_DRAFT_RATE } from './ai-draft';
import { canEditReleases } from './release-editor';

const localeSchema = z.enum(LOCALES);
const inputSchema = z.strictObject({
  locale: localeSchema, ideaNumbers: z.array(z.number().int().positive().max(2147483647)).max(25),
  taskIds: z.array(z.uuid()).max(25),
}).refine((d) => d.ideaNumbers.length + d.taskIds.length > 0 && d.ideaNumbers.length + d.taskIds.length <= 25);
const jobInput = z.strictObject({ jobId: z.uuid() });

async function sources(tx: Tx, locale: Locale, numbers?: number[], ids?: string[]) {
  const ideas = await releaseIdeaSourcesTx(tx, locale, numbers);
  const tasks = await releaseTaskSourcesTx(tx, ids);
  return { ideas, tasks };
}

export async function getReleaseSources(ctx: StaffContext, input: unknown) {
  if (!canEditReleases(ctx)) throw new HdkError('forbidden');
  const parsed = z.strictObject({ locale: localeSchema }).safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return withActor(ctx.actor, (tx) => sources(tx, parsed.data.locale));
}

export async function requestReleaseItems(ctx: StaffContext, input: unknown) {
  if (!canEditReleases(ctx)) throw new HdkError('forbidden');
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  if (!await aiAuthoringEnabled()) throw new HdkError('not_ready');
  const limit = await consumeRateLimit(rateKey('kb-release-draft:user', ctx.actor.userId), AI_DRAFT_RATE);
  if (!limit.allowed) throw new HdkError('rate_limited');
  const d = parsed.data;
  const row = await withActor(ctx.actor, async (tx) => {
    const available = await sources(tx, d.locale, d.ideaNumbers, d.taskIds);
    if (available.tasks.length !== d.taskIds.length || available.ideas.length !== d.ideaNumbers.length) throw new HdkError('invalid_input');
    const [inserted] = await tx.insert(releaseDraftJobs).values(d).returning({ jobId: releaseDraftJobs.jobId });
    return inserted!;
  });
  // Задача ставится после фиксации: иначе она могла начаться раньше, чем строка запроса видна (план HDK2, К20). Сбой
  // очереди закрывает запрос как failed от имени системы (политика finish), экран не ждёт его вечно.
  try {
    await enqueueRequired('kb.release_draft', row);
  } catch (error) {
    await withActor(RELEASE_SYSTEM, (tx) => tx.update(releaseDraftJobs).set({ status: 'failed' }).where(and(eq(releaseDraftJobs.jobId, row.jobId), eq(releaseDraftJobs.status, 'pending'))));
    throw error;
  }
  return row;
}

const RELEASE_SYSTEM: SystemActor = { type: 'system', job: 'kb.release_draft', wide: 'portal' };

export async function runReleaseItemsJob(actor: SystemActor, input: unknown, lastAttempt = true): Promise<void> {
  const parsed = jobInput.safeParse(input);
  if (!parsed.success || actor.type !== 'system') return;
  const { jobId } = parsed.data;
  const pending = and(eq(releaseDraftJobs.jobId, jobId), eq(releaseDraftJobs.status, 'pending'));
  const [job] = await withActor(actor, (tx) => tx.select({ locale: releaseDraftJobs.locale, status: releaseDraftJobs.status }).from(releaseDraftJobs).where(eq(releaseDraftJobs.jobId, jobId)));
  if (!job) throw new HdkError('not_found');
  if (job.status !== 'pending') return;
  let result: { idea: string; task: string } | null = null;
  try {
    if (await aiAuthoringEnabled()) result = await releaseWording(actor, jobId, job.locale);
  } catch (error) {
    if (!lastAttempt) throw error;
    logEvent('warn', 'kb.release_wording_failed', { code: errorCodeOf(error) });
  }
  await withActor(actor, (tx) => tx.update(releaseDraftJobs).set({ wording: result, status: result ? 'ready' : 'failed' }).where(pending));
}

export async function getReleaseItemSuggestion(ctx: StaffContext, input: unknown): Promise<{ status: 'pending' | 'ready' | 'failed'; items: ReleaseItemInput[] }> {
  if (!canEditReleases(ctx)) throw new HdkError('forbidden');
  const parsed = jobInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return withActor(ctx.actor, async (tx) => {
    const [job] = await tx.select().from(releaseDraftJobs).where(eq(releaseDraftJobs.jobId, parsed.data.jobId));
    if (!job) throw new HdkError('not_found');
    const wording = job.wording;
    if (job.status !== 'ready' || !wording) return { status: job.status, items: [] };
    const selected = await sources(tx, job.locale, job.ideaNumbers, job.taskIds);
    function item(title: string, type: 'idea' | 'task', ideaNumber: number | null, moduleId: string | null): ReleaseItemInput {
      return {
        kind: type === 'idea' ? 'new' : 'improved', articleNumber: null, problemNumber: null, ideaNumber, moduleId,
        texts: { ru: '', uz: '', en: '', [job.locale]: wording![type].replace('{subject}', () => title) },
      };
    }
    return { status: 'ready', items: [
      ...selected.ideas.map((i) => item(i.title, 'idea', i.number, i.moduleId)),
      // Название и номер задачи трекера остаются в списке источников редактора: в текст пункта идёт метка (решение 0254).
      ...selected.tasks.map(() => item(RELEASE_SUBJECT_MARK, 'task', null, null)),
    ] };
  });
}
