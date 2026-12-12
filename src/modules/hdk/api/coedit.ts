import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import type { StaffContext } from '@/modules/hdc/api';
import { staffRoster } from '@/modules/hdu/api/automation';
import type { MergeFields } from '../coedit-merge';
import { leaveEditorTx, liveEditorsTx, touchEditorTx } from '../core/coedit';
import { articleByNumberTx, lockArticleTx, versionsTx } from '../core/editor';
import { levelTx } from '../core/spaces';
import { BLOCK_ID, safeParseSolutionDoc, type SolutionDoc } from '../doc-schema';
import { HdkError } from '../error';
import { ARTICLE_NUMBER_MAX, KB_LEVELS } from '../pref';

// Модуль hdk, слой api: правка статьи вдвоём (план EXT1-4, шаг 4c, KX-5; решение 0346). Сигнал редактора раз в 20 секунд
// и при переходе в другой блок: кто в статье, какой блок он правит, занят ли мой блок, и свежий черновик, если его
// изменил другой. Сотрудник с уровнем 1 только смотрит (строку не заводит), автор (уровень 2) заводит свою строку и
// занимает блок. Пользователь только из актора.

export type DraftEditor = { userId: string; name: string; blockId: string | null; mine: boolean };
export type DraftSnapshot = { versionId: string; revision: string; title: string; doc: SolutionDoc; fields: MergeFields };
export type PresenceOutcome = {
  editors: DraftEditor[];
  /** Мой блок: занят мной (ok), не занимал (none), занят другим (busy, его имя). */
  claim: { status: 'ok' | 'none' } | { status: 'busy'; name: string };
  /** Черновик изменился после knownRevision: его текущий текст (слить с открытым у себя). */
  draft: DraftSnapshot | null;
};

const ref = { number: z.coerce.number().int().positive().max(ARTICLE_NUMBER_MAX), locale: z.enum(LOCALES) };
// mode: look (только смотреть), edit (свой редактор держателя), join ("Править вместе": право писать при чужой блокировке).
const presenceInput = z.strictObject({ ...ref, blockId: z.string().regex(BLOCK_ID).nullable(), knownRevision: z.string().max(64).nullable(), mode: z.enum(['look', 'edit', 'join']) });
const leaveInput = z.strictObject(ref);

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}

function requireStaff(ctx: StaffContext): void {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
}

async function names(userIds: string[]): Promise<Map<string, string>> {
  const wanted = new Set(userIds);
  return new Map((await staffRoster()).filter((member) => wanted.has(member.userId)).map((member) => [member.userId, member.name]));
}

/**
 * Сигнал редактора. edit и join: автор правит (заводит или продлевает свою строку, занимает blockId); join ещё и
 * отмечает соавтора. look (читатель или автор, который только смотрит): ничего не пишется.
 */
export async function draftPresence(ctx: StaffContext, input: unknown): Promise<PresenceOutcome> {
  requireStaff(ctx);
  const data = parse(presenceInput, input);
  const me = ctx.actor.userId;
  const result = await withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number);
    if (!article) throw new HdkError('not_found');
    const level = await levelTx(tx, article.spaceId);
    if (level < KB_LEVELS.reader) throw new HdkError('forbidden');
    const writes = data.mode !== 'look';
    if (writes && level < KB_LEVELS.author) throw new HdkError('forbidden');
    let claim: { claim: 'ok' | 'none' } | { claim: 'busy'; by: string } = { claim: 'none' };
    if (writes) {
      // Два автора не займут один блок: сигналы одной статьи идут по очереди.
      await lockArticleTx(tx, article.articleId);
      claim = await touchEditorTx(tx, article.articleId, data.locale, me, data.blockId, data.mode === 'join');
    }
    const editors = await liveEditorsTx(tx, article.articleId, data.locale);
    const draft = (await versionsTx(tx, article.articleId, data.locale)).find((version) => version.state === 'draft') ?? null;
    const fresh = draft && data.knownRevision !== null && draft.revision !== data.knownRevision ? draft : null;
    return { editors, claim, fresh };
  });
  const known = await names([...result.editors.map((row) => row.userId), ...(result.claim.claim === 'busy' ? [result.claim.by] : [])]);
  const doc = result.fresh ? safeParseSolutionDoc(result.fresh.doc) : null;
  return {
    editors: result.editors.map((row) => ({ userId: row.userId, name: known.get(row.userId) ?? '', blockId: row.blockId, mine: row.userId === me })),
    claim: result.claim.claim === 'busy' ? { status: 'busy', name: known.get(result.claim.by) ?? '' } : { status: result.claim.claim },
    draft:
      result.fresh && doc?.success
        ? {
            versionId: result.fresh.versionId,
            revision: result.fresh.revision,
            title: result.fresh.title,
            doc: doc.data,
            fields: { summary: result.fresh.summary, changeNote: result.fresh.changeNote, productVersion: result.fresh.productVersion },
          }
        : null,
  };
}

/** Выход из редактора: строка удаляется, блок свободен сразу. */
export async function leaveDraft(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parse(leaveInput, input);
  await withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number);
    if (!article) throw new HdkError('not_found');
    await leaveEditorTx(tx, article.articleId, data.locale, ctx.actor.userId);
  });
}
