'use server';

import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { createTag, deleteTag, isHdrError, TAG_COLORS, updateTag } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { queryFor, readFilters, TAGS_PATH } from './directory';

export type TagState = { error?: string; reauth?: boolean; name?: string; color?: string };

const text = (form: FormData, name: string) => String(form.get(name) ?? '');

// FR-AUTO-13. Все изменения проходят через hdr со свежим входом и записью аудита.
// После операции возвращаем только проверенные параметры отбора, адрес страницы фиксирован.
export async function saveTagAction(_previous: TagState, form: FormData): Promise<TagState> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const page = '/' + await getLocale() + TAGS_PATH;
  const input = { name: text(form, 'name'), color: text(form, 'color') };
  const tagId = text(form, 'tagId');
  let selected: string;
  try {
    if (tagId) {
      await updateTag(staff, { tagId, ...input });
      selected = tagId;
    } else {
      selected = (await createTag(staff, input)).tagId;
    }
  } catch (error) {
    if (!isHdrError(error)) throw error;
    const t = await getTranslations('agent.settings.tags.errors');
    const code = ['stale_session', 'forbidden', 'tag_taken', 'not_found'].includes(error.code) ? error.code : 'invalid_input';
    return { ...input, error: t(code), reauth: code === 'stale_session' };
  }
  const filters = readFilters({ ...Object.fromEntries(form), color: text(form, 'filterColor') }, TAG_COLORS);
  redirect(page + queryFor(filters, { done: tagId ? 'saved' : 'created', selected }));
}

export async function deleteTagAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const page = '/' + await getLocale() + TAGS_PATH;
  const filters = readFilters(Object.fromEntries(form), TAG_COLORS);
  try {
    await deleteTag(staff, { tagId: text(form, 'tagId') });
  } catch (error) {
    if (!isHdrError(error)) throw error;
    redirect(page + queryFor(filters, { error: error.code }));
  }
  redirect(page + queryFor(filters, { done: 'deleted' }));
}
