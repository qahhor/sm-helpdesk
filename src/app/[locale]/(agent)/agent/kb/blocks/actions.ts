'use server';

import { resultRedirect } from '@/app/[locale]/(agent)/agent/kb/_flow/result-redirect';
import { getLocale, getTranslations } from 'next-intl/server';
import { isLocale, type Locale } from '@/i18n/locales';
import { isHdkError } from '@/modules/hdk/api/errors';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { archiveBlock, createBlock, listBlocks, publishBlock, saveBlockDraft, saveBlockMeta } from '@/modules/hdk/api/reusable';
import { decideBlockReview, requestBlockReview } from '@/modules/hdk/api/reusable-reviews';
import { requireStaffActor } from '@/modules/hdu/api';
import { spaceName } from '../spaces/names';

// Действия экранов повторно используемых блоков (веха K1, задача 6; KB-27, KB-66; решение 0206). Права, данные и
// журнал аудита проверяет модуль hdk (api/reusable.ts); действие собирает поля формы и открывает страницу заново с
// итогом кодом.

export type BlockActionResult = { ok: true } | { ok: false; code: string };

/** Аудитория и доступ к языку статьи берутся заново на сервере. В подбор уходят только подписи. */
export async function searchBlocksAction(number: number, locale: string, query: string) {
  const staff = await requireStaffActor();
  if (typeof query !== 'string' || query.length > 100 || !query.trim()) return [];
  const article = await solutionEditorState(staff, { number, locale });
  if (!article?.canWrite || article.archived) return [];
  const [blocks, spaces, lang, s] = await Promise.all([
    listBlocks(staff, { q: query, forAudience: article.audience }),
    visibleSections(staff), getLocale(), getTranslations('agent.solutions'),
  ]);
  const names = new Map(spaces.map(space => [space.code, spaceName(space.names, isLocale(lang) ? lang : 'ru', space.code)]));
  return blocks.map(block => ({
    blockId: block.blockId,
    name: block.name,
    spaceName: names.get(block.spaceCode) ?? block.spaceCode,
    published: Object.entries(block.languages).filter(([, version]) => version.published)
      .map(([code]) => s(`locales.${code as Locale}`)).join(', '),
  }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/** Итог действия: страница блока (или список) с done или error. */
async function run(blockId: string, done: string, action: () => Promise<unknown>): Promise<never> {
  const page = await getLocale();
  const back = UUID.test(blockId) ? `/${page}/agent/kb/blocks/${blockId}` : `/${page}/agent/kb/blocks`;
  let result: string;
  try {
    await action();
    result = `done=${done}`;
  } catch (error) {
    if (!isHdkError(error)) throw error;
    result = `error=${error.code}`;
  }
  resultRedirect(`${back}?${result}`);
}

export async function createBlockAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  let target: string;
  try {
    const { blockId } = await createBlock(staff, { spaceCode: text(form, 'spaceCode'), name: text(form, 'name'), audience: text(form, 'audience'), locale: text(form, 'locale') });
    target = `/${page}/agent/kb/blocks/${blockId}?done=created`;
  } catch (error) {
    if (!isHdkError(error)) throw error;
    target = `/${page}/agent/kb/blocks?error=${error.code}`;
  }
  resultRedirect(target);
}

export async function saveBlockMetaAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const blockId = text(form, 'blockId');
  await run(blockId, 'saved', () => saveBlockMeta(staff, { blockId, name: text(form, 'name'), audience: text(form, 'audience') }));
}

/** Черновик языка блока из редактора: итог кодом, страница не перезагружается. */
export async function saveBlockDraftAction(input: unknown): Promise<BlockActionResult> {
  const staff = await requireStaffActor();
  try {
    await saveBlockDraft(staff, input);
    return { ok: true };
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return { ok: false, code: error.code };
  }
}

export async function publishBlockAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const blockId = text(form, 'blockId');
  await run(blockId, 'published', () => publishBlock(staff, { blockId, locale: text(form, 'locale') }));
}

export async function archiveBlockAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const blockId = text(form, 'blockId');
  await run(blockId, 'archived', () => archiveBlock(staff, { blockId }));
}

/** Автор отправляет черновик языка блока публичной статьи на проверку (W15, строка A2.1; решение 0225). */
export async function requestBlockReviewAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const blockId = text(form, 'blockId');
  await run(blockId, 'review_requested', () => requestBlockReview(staff, { blockId, locale: text(form, 'locale'), reviewerId: text(form, 'reviewerId') }));
}

/** Решение назначенного рецензента по шагу проверки блока: утвердить или вернуть автору с причиной. */
export async function decideBlockReviewAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const blockId = text(form, 'blockId');
  const decision = text(form, 'decision');
  const next = text(form, 'nextReviewerId');
  const note = text(form, 'note');
  await run(blockId, decision === 'return' ? 'review_returned' : 'review_approved', () =>
    decideBlockReview(staff, {
      reviewId: text(form, 'reviewId'),
      decision,
      ...(decision === 'approve' && next ? { nextReviewerId: next } : {}),
      ...(decision === 'approve' && form.get('customerDataChecked') === 'on' ? { customerDataChecked: true } : {}),
      ...(decision === 'return' && note ? { note } : {}),
    }),
  );
}
