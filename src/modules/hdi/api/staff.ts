import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { Locale } from '@/i18n/locales';
import type { StaffContext } from '@/modules/hdc/api';
import { searchIdeaDocuments } from '@/modules/hdk/api/idea-search';
import { findOrgIds, orgSummaries } from '@/modules/hdu/api/staff-lookup';
import { devTaskOfIdeaTx } from '@/modules/hdw/api/idea-links';
import type { DevTaskStatus, DevTrackerKind } from '@/modules/hdw/pref';
import { ideaCardsTx } from '../core/cards';
import { blockingOf, type FindingKind, ideaFindings } from '../core/findings';
import { followersTx } from '../core/notices';
import { ideaTextIds } from '../core/text-search';
import { staffDetailTx, type StaffIdeaRow, staffListTx, type StaffText, votesByOrgTx } from '../core/staff';
import { HdiError } from '../error';
import { ideaNumber, parseInput } from '../input';
import { BOARD_QUERY_MAX, BREAKDOWN_ORGS_MAX, IDEA_STATUSES, type IdeaStatus, SIMILAR_LIMIT, SIMILAR_QUERY_MAX, STAFF_ORDERS, transitionBy } from '../pref';
import { isIdeaModerator, requireIdeaModerator } from './moderator';

// Модуль hdi, слой api: идеи на рабочем месте (ТЗ FR-IDEA-15, 8.11; план M7, задача 6, решения 9, 24). Список и
// карточку читают все сотрудники; модерацию и разбивку голосов по организациям и категориям видят только product и
// admin. Имена голосовавших не выдаются никому, включая сотрудников. Организация автора видна сотрудникам всегда.
// HDI1: обе вкладки листаются по ключу, "Все" по голосам, разбивка до 50 организаций с остатком одной строкой,
// карточка называет блокирующие находки и число получателей письма, похожие опубликованные для объединения.

export type { StaffIdeaRow, StaffText };

const isModerator = isIdeaModerator;

export type StaffIdeaListRow = StaffIdeaRow & { orgName: string };

const listInput = z.discriminatedUnion('tab', [
  z.strictObject({ tab: z.literal('moderation'), after: ideaNumber.optional() }),
  z.strictObject({
    tab: z.literal('all'),
    order: z.enum(STAFF_ORDERS).default('new'),
    status: z.enum(IDEA_STATUSES).optional(),
    moduleId: z.uuid().optional(),
    orgId: z.uuid().optional(),
    org: z.string().max(BOARD_QUERY_MAX).optional(),
    q: z.string().max(BOARD_QUERY_MAX).optional(),
    original: z.boolean().optional(),
    after: ideaNumber.optional(),
  }),
]);

export async function staffIdeaList(ctx: StaffContext, input: unknown): Promise<{ items: StaffIdeaListRow[]; next: number | null }> {
  const data = parseInput(listInput, input);
  let orgIds: string[] | null = null;
  if (data.tab === 'all') {
    if (data.orgId) orgIds = [data.orgId];
    else if (data.org?.trim()) orgIds = await findOrgIds(ctx, data.org.trim());
  }
  const q = data.tab === 'all' ? data.q?.trim() || null : null;
  const textIds = q && data.tab === 'all' && !data.original ? await ideaTextIds(ctx.actor, q) : null;
  const page = await withActor(ctx.actor, (tx) =>
    staffListTx(
      tx,
      data.tab === 'moderation'
        ? { tab: 'moderation', after: data.after ?? null }
        : { tab: 'all', order: data.order, status: data.status ?? null, moduleId: data.moduleId ?? null, orgIds, q, after: data.after ?? null, textIds, original: data.original },
    ),
  );
  const orgs = await orgSummaries(ctx, [...new Set(page.rows.map((row) => row.orgId))]);
  return { items: page.rows.map((row) => ({ ...row, orgName: orgs.get(row.orgId)?.name ?? '' })), next: page.next };
}

export type Category = 'A' | 'B' | 'C' | 'D';
export type VoteBreakdown = {
  /** Организации с наибольшим числом голосов, не больше BREAKDOWN_ORGS_MAX. */
  orgs: { orgId: string; name: string; category: Category | null; votes: number }[];
  /** Остальные организации одной строкой; все поместились: null. */
  more: { orgs: number; votes: number } | null;
  /** Категории по всем голосам, включая остаток. */
  categories: Record<Category | 'none', number>;
};

async function breakdownOf(ctx: StaffContext, ideaId: string): Promise<VoteBreakdown> {
  const rows = await withActor(ctx.actor, (tx) => votesByOrgTx(tx, ideaId));
  // Категорию знает карточка организации: её читают для всех, имена нужны только показанным строкам.
  const orgs = await orgSummaries(ctx, rows.map((row) => row.orgId));
  const categories: Record<Category | 'none', number> = { A: 0, B: 0, C: 0, D: 0, none: 0 };
  for (const row of rows) categories[orgs.get(row.orgId)?.category ?? 'none'] += row.votes;
  const shown = rows.slice(0, BREAKDOWN_ORGS_MAX).map((row) => {
    const org = orgs.get(row.orgId);
    return { orgId: row.orgId, name: org?.name ?? '', category: org?.category ?? null, votes: row.votes };
  });
  const rest = rows.slice(BREAKDOWN_ORGS_MAX);
  return { orgs: shown, more: rest.length > 0 ? { orgs: rest.length, votes: rest.reduce((sum, row) => sum + row.votes, 0) } : null, categories };
}

/** Разбивка голосов идеи по организациям и категориям A-D (FR-IDEA-15): только product и admin. */
export async function voteBreakdown(ctx: StaffContext, input: unknown): Promise<VoteBreakdown> {
  if (!isModerator(ctx)) throw new HdiError('forbidden');
  const { number } = parseInput(z.strictObject({ number: ideaNumber }), input);
  const detail = await withActor(ctx.actor, (tx) => staffDetailTx(tx, number));
  if (!detail) throw new HdiError('not_found');
  return breakdownOf(ctx, detail.idea.ideaId);
}

export type StaffIdeaCard = {
  ideaId: string;
  number: number;
  status: IdeaStatus;
  authorName: string;
  orgId: string;
  /** Организация автора: сотрудникам всегда (решение 7). */
  orgName: string;
  showOrg: boolean;
  moduleId: string | null;
  voteCount: number;
  orgCount: number;
  commentCount: number;
  declineReason: string | null;
  findingsChecked: boolean;
  publishedOn: Date | null;
  createdOn: Date;
  mergedInto: number | null;
  selectedCycle: string | null;
  releasedIn: string | null;
  releasedOn: string | null;
  texts: StaffText[];
  /** Виды находок проверки текста в оригинале (решение 9). */
  findings: FindingKind[];
  /** Из них блокирующие публикацию без отметки "Проверено" (решение 9). */
  blocking: FindingKind[];
  /** Сколько человек получит письмо при отклонении или объединении: автор, проголосовавшие и подписчики. */
  recipients: number;
  attachments: { attachmentId: string; fileName: string; mime: string; scanStatus: string }[];
  canModerate: boolean;
  /** Переходы, доступные модератору из текущего статуса (решение 19). */
  transitions: IdeaStatus[];
  /** Разбивка только у product и admin (решение 24), у остальных null. */
  breakdown: VoteBreakdown | null;
  /** Задача разработки идеи (решение 18): номер, ссылка, статус и версия. Видят все сотрудники; нет привязки: null. */
  devTask: { externalId: string; url: string; title: string; status: DevTaskStatus; version: string | null; tracker: DevTrackerKind } | null;
};

/** Карточка идеи на рабочем месте. Несуществующая: null. */
export async function staffIdeaCard(ctx: StaffContext, input: unknown): Promise<StaffIdeaCard | null> {
  const { number } = parseInput(z.strictObject({ number: ideaNumber }), input);
  const read = await withActor(ctx.actor, async (tx) => {
    const found = await staffDetailTx(tx, number);
    if (!found) return null;
    const { idea } = found;
    // Получатели те же, что у писем отклонения и объединения (notifyDeclinedTx, mergeRecipientsTx).
    const recipients = idea.publishedOn ? (await followersTx(tx, idea.ideaId, idea.authorId, { voters: true })).length : 1;
    return { detail: found, task: await devTaskOfIdeaTx(tx, idea.ideaId), recipients };
  });
  if (!read) return null;
  const { detail, task, recipients } = read;
  const { idea } = detail;
  const moderator = isModerator(ctx);
  const original = detail.texts.find((t) => t.status === 'original');
  const findings = original ? ideaFindings(original.title, original.body) : [];
  const org = (await orgSummaries(ctx, [idea.orgId])).get(idea.orgId);
  return {
    ideaId: idea.ideaId,
    number: idea.number,
    status: idea.status,
    authorName: idea.authorName,
    orgId: idea.orgId,
    orgName: org?.name ?? '',
    showOrg: idea.showOrg,
    moduleId: idea.moduleId,
    voteCount: idea.voteCount,
    orgCount: idea.orgCount,
    commentCount: idea.commentCount,
    declineReason: idea.declineReason,
    findingsChecked: idea.findingsChecked,
    publishedOn: idea.publishedOn,
    createdOn: idea.createdOn,
    mergedInto: detail.mergedInto,
    selectedCycle: idea.selectedCycle,
    releasedIn: idea.releasedIn,
    releasedOn: idea.releasedOn,
    texts: detail.texts,
    findings,
    blocking: blockingOf(findings),
    recipients,
    attachments: detail.attachments,
    canModerate: moderator,
    transitions: moderator ? IDEA_STATUSES.filter((to) => transitionBy(idea.status, to) === 'moderator') : [],
    breakdown: moderator ? await breakdownOf(ctx, idea.ideaId) : null,
    devTask: task ? { externalId: task.externalId, url: task.url, title: task.title, status: task.status, version: task.version, tracker: task.tracker } : null,
  };
}

export type ModerationSimilar = { number: number; title: string; locale: Locale; status: IdeaStatus; voteCount: number; orgCount: number };

/** Цели объединения не предлагаются: на модерации, отклонённые и объединённые (решение 6). */
const NOT_TARGET: IdeaStatus[] = ['pending_review', 'declined', 'merged'];

/**
 * Похожие опубликованные идеи для объединения (HDI1, часть Г): тот же поиск, что подсказка клиенту при подаче, по
 * заголовку и началу описания оригинала. Только product и admin; сама идея в ответ не входит.
 */
export async function similarForModeration(ctx: StaffContext, input: unknown): Promise<ModerationSimilar[]> {
  requireIdeaModerator(ctx);
  const { number } = parseInput(z.strictObject({ number: ideaNumber }), input);
  const detail = await withActor(ctx.actor, (tx) => staffDetailTx(tx, number));
  if (!detail) throw new HdiError('not_found');
  const original = detail.texts.find((t) => t.status === 'original');
  if (!original) return [];
  const text = `${original.title} ${original.body}`.slice(0, SIMILAR_QUERY_MAX);
  const hits = await searchIdeaDocuments(ctx.actor, { text, locale: original.locale, limit: SIMILAR_LIMIT * 2 });
  const ids = hits.map((hit) => hit.ideaId).filter((id) => id !== detail.idea.ideaId);
  const cards = await withActor(ctx.actor, (tx) => ideaCardsTx(tx, ids, { locale: original.locale, userId: null, exclude: NOT_TARGET }));
  return cards.slice(0, SIMILAR_LIMIT).map((card) => ({ number: card.number, title: card.title, locale: card.locale, status: card.status, voteCount: card.voteCount, orgCount: card.orgCount }));
}
