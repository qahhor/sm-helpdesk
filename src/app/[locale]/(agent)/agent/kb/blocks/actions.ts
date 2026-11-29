'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { isHdkError } from '@/modules/hdk/api/errors';
import { archiveBlock, createBlock, publishBlock, saveBlockDraft, saveBlockMeta } from '@/modules/hdk/api/reusable';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия экранов повторно используемых блоков (веха K1, задача 6; KB-27, KB-66; решение 0206). Права, данные и
// журнал аудита проверяет модуль hdk (api/reusable.ts); действие собирает поля формы и открывает страницу заново с
// итогом кодом.

export type BlockActionResult = { ok: true } | { ok: false; code: string };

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
  redirect(`${back}?${result}`);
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
  redirect(target);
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
