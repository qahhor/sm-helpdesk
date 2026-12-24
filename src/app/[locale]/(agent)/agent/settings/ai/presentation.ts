// Состояние сохранённых параметров. У посетителей справки отдельный счётчик.
// Суммы для экрана округлены до центов, решение о вызове принимает модуль hda.
export function budgetState(spent: number, limit: number) {
  const value = limit > 0 ? Math.min(100, Math.floor((spent * 100) / limit)) : 0;
  const phase = limit <= 0 ? 'zero' : spent >= limit ? 'full' : value >= 80 ? 'near' : 'normal';
  return { value, phase, left: Math.max(0, limit - spent) };
}

export function firstReplyState(view: {
  enabled: boolean;
  spentUsd: number;
  monthlyBudgetUsd: number;
  cutoffs: readonly { reason: string }[];
}) {
  if (!view.enabled) return 'off';
  if (view.spentUsd >= view.monthlyBudgetUsd || view.cutoffs.some(c => c.reason === 'budget_total')) return 'blocked';
  return 'on';
}

const normalize = (value: string) => value.toLowerCase().replaceAll('ё', 'е').replace(/[’‘ʻʼ]/g, "'");

export function matchesSetting(query: string, fields: string[]) {
  const text = normalize(fields.join(' '));
  return normalize(query.trim()).split(/\s+/).every(word => text.includes(word));
}
