import { cache } from 'react';
import { type TriageBlockView, triageBlock } from '@/modules/hda/api/triage';
import type { StaffContext } from '@/modules/hdu/api';

// Полоса разбора Теза над перепиской (холст, метка М4; решение 0389 п.31). Предложения разбора и найденные решения
// читаются один раз за запрос: полоса над перепиской и блок AI в правой колонке берут один и тот же результат.

export const ticketTriage = cache((staff: StaffContext, ticketId: string, locale: string): Promise<TriageBlockView> => triageBlock(staff, { ticketId }, { locale }));

export type TriageStripParts = {
  module: string | null;
  type: string | null;
  title: string | null;
  solution: { number: number; title: string | null } | null;
};

/**
 * Что показать в полосе: ждущие модуль, тип и заголовок и первое найденное решение. Без ждущих предложений полосы нет:
 * найденное решение без них остаётся в блоке AI ("Ответить по решению").
 */
export function triageStripParts(view: TriageBlockView): TriageStripParts | null {
  const pending = (field: string) => view.suggestions.find((s) => s.field === field && s.status === 'pending')?.value ?? null;
  const parts = { module: pending('module'), type: pending('type'), title: pending('title') };
  if (parts.module === null && parts.type === null && parts.title === null) return null;
  const [first] = view.found;
  return { ...parts, solution: first ? { number: first.number, title: first.title } : null };
}
