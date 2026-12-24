import type { KbSpaceRole } from './pref';

// Готовые варианты правила согласования (план HDK3, часть А, У9): "Без проверки", "Одна проверка", "Две проверки".
// Чистые функции: форма узнаёт вариант сохранённого правила, действие разворачивает выбранный вариант в правило. Само
// правило, его пределы и права проверяют прежние схема и политики.

export type PolicyFields = { steps: number; selfPublish: boolean; finalRoles: string[]; notifyEmail: boolean };
export const POLICY_PRESETS = ['none', 'one', 'two', 'custom'] as const;
export type PolicyPreset = (typeof POLICY_PRESETS)[number];

const RULES: Record<Exclude<PolicyPreset, 'custom'>, { steps: number; selfPublish: boolean; finalRoles: readonly KbSpaceRole[] }> = {
  none: { steps: 1, selfPublish: true, finalRoles: [] },
  one: { steps: 1, selfPublish: false, finalRoles: [] },
  // Как у "Справки" (HELP_DEFAULT_POLICY): последний шаг утверждает Customer Care.
  two: { steps: 2, selfPublish: false, finalRoles: ['care'] },
};
const isRule = (value: string): value is keyof typeof RULES => Object.hasOwn(RULES, value);

/** Правило по варианту; "свои настройки" и незнакомое значение оставляют поля формы как есть. */
export function applyPolicyPreset(preset: string, fields: PolicyFields): PolicyFields {
  if (!isRule(preset)) return fields;
  const rule = RULES[preset];
  return { steps: rule.steps, selfPublish: rule.selfPublish, finalRoles: [...rule.finalRoles], notifyEmail: fields.notifyEmail };
}

export function policyPresetOf(policy: Pick<PolicyFields, 'steps' | 'selfPublish'> & { finalRoles: readonly string[]; notifyEmail?: boolean }): PolicyPreset {
  const found = (Object.keys(RULES) as (keyof typeof RULES)[]).find((key) => {
    const rule = RULES[key];
    return rule.steps === policy.steps && rule.selfPublish === policy.selfPublish && rule.finalRoles.length === policy.finalRoles.length && rule.finalRoles.every((role) => policy.finalRoles.includes(role));
  });
  return found ?? 'custom';
}
