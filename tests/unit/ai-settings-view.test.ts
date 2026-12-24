import { describe, expect, it } from 'vitest';
import { budgetState, firstReplyState, matchesSetting } from '@/app/[locale]/(agent)/agent/settings/ai/presentation';

describe('UX9. Состояния AI-помощника', () => {
  it('учитывает нулевой предел и превышение без деления на ноль', () => {
    expect(budgetState(0, 0)).toEqual({ phase: 'zero', value: 0, left: 0 });
    expect(budgetState(101, 100)).toEqual({ phase: 'full', value: 100, left: 0 });
    expect(budgetState(100, 100).phase).toBe('full');
  });
  it('отличает порог ограничения организаций от полного расхода', () => {
    expect(budgetState(79.99, 100)).toMatchObject({ phase: 'normal', value: 79 });
    expect(budgetState(80, 100)).toEqual({ phase: 'near', value: 80, left: 20 });
    expect(budgetState(99.99, 100).value).toBe(99);
  });
  it('не переносит ограничения посетителя и отдельной организации на всех', () => {
    const view = { enabled: true, spentUsd: 12, monthlyBudgetUsd: 100, cutoffs: [{ reason: 'budget_share' }, { reason: 'kb_public' }] };
    expect(firstReplyState(view)).toBe('on');
    expect(firstReplyState({ ...view, cutoffs: [{ reason: 'budget_total' }] })).toBe('blocked');
    expect(firstReplyState({ ...view, monthlyBudgetUsd: 0 })).toBe('blocked');
    expect(firstReplyState({ ...view, enabled: false })).toBe('off');
  });
  it('находит назначение и название модели, выражение или тему', () => {
    expect(matchesSetting(' Ответ SONNET ', ['Ответ первой линии', 'Claude Sonnet'])).toBe(true);
    expect(matchesSetting('отчёт', ['отчет'])).toBe(true);
    expect(matchesSetting('so‘rov', ["so'rov"])).toBe(true);
    expect(matchesSetting('ответ haiku', ['Ответ', 'Sonnet'])).toBe(false);
  });
});
