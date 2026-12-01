'use server';

import { getLocale } from 'next-intl/server';
import { flagArticle } from '@/modules/hdk/api/article-flags';
import { HdkError } from '@/modules/hdk/api/errors';
import { isHdtError } from '@/modules/hdt/api';
import { markKnowledge, unmarkKnowledge } from '@/modules/hdt/api/knowledge-mark';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия блока "Ответ уже был в знаниях" (волна W9, задача 4; решение 0184). Права, данные и журнал аудита
// проверяет модуль hdt; итог возвращается коду блока, а не адресом страницы. Здесь же пометка "статью нужно исправить"
// из связанных статей (веха K4, задача 12): её проверяет модуль знаний.

export type KnowledgeMarkState = { status: 'idle' } | { status: 'done' } | { status: 'error'; code: KnowledgeMarkError };

const KNOWN = ['not_found', 'invalid_input', 'forbidden', 'transition_refused'] as const;
export type KnowledgeMarkError = (typeof KNOWN)[number] | 'other';

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

async function run(action: () => Promise<void>): Promise<KnowledgeMarkState> {
  try {
    await action();
  } catch (error) {
    if (!isHdtError(error)) throw error;
    return { status: 'error', code: (KNOWN as readonly string[]).includes(error.code) ? (error.code as KnowledgeMarkError) : 'other' };
  }
  return { status: 'done' };
}

export async function markKnowledgeAction(_prev: KnowledgeMarkState, form: FormData): Promise<KnowledgeMarkState> {
  const staff = await requireStaffActor();
  return run(() => markKnowledge(staff, { number: Number(text(form, 'number')), solution: text(form, 'solution') }));
}

export async function unmarkKnowledgeAction(_prev: KnowledgeMarkState, form: FormData): Promise<KnowledgeMarkState> {
  const staff = await requireStaffActor();
  return run(() => unmarkKnowledge(staff, { number: Number(text(form, 'number')) }));
}

// --- "Статью нужно исправить" (веха K4, поток Г, задача 12; KB-23) ---

export type ArticleFlagState = { status: 'idle' } | { status: 'done'; marked: boolean } | { status: 'error'; code: ArticleFlagError };
const FLAG_KNOWN = ['forbidden', 'not_found', 'invalid_input'] as const;
export type ArticleFlagError = (typeof FLAG_KNOWN)[number] | 'other';

/** Пометка статьи из связанных статей обращения: права, данные и журнал проверяет модуль знаний. */
export async function flagArticleAction(_prev: ArticleFlagState, form: FormData): Promise<ArticleFlagState> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  try {
    const { marked } = await flagArticle(staff, { number: Number(text(form, 'number')), ticketId: text(form, 'ticketId'), comment: String(form.get('comment') ?? ''), locale });
    return { status: 'done', marked };
  } catch (error) {
    if (!(error instanceof HdkError)) throw error;
    return { status: 'error', code: (FLAG_KNOWN as readonly string[]).includes(error.code) ? (error.code as ArticleFlagError) : 'other' };
  }
}
