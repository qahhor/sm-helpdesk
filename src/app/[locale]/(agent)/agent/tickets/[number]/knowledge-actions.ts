'use server';

import { isHdtError } from '@/modules/hdt/api';
import { markKnowledge, unmarkKnowledge } from '@/modules/hdt/api/knowledge-mark';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия блока "Ответ уже был в знаниях" (волна W9, задача 4; решение 0184). Права, данные и журнал аудита
// проверяет модуль hdt; итог возвращается коду блока, а не адресом страницы.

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
