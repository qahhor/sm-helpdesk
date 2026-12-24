import { expect, test } from 'vitest';
import { applyPolicyPreset, POLICY_PRESETS, policyPresetOf } from '@/modules/hdk/policy-preset';

// План HDK3, часть А (У9): правило согласования выбирается одним из трёх готовых вариантов, подробности остаются в
// "Настроить". Вариант узнаётся по сохранённому правилу, выбор варианта даёт правило целиком.

const custom = { steps: 3, selfPublish: true, finalRoles: ['agent_l2'], notifyEmail: true } as const;

test('готовый вариант задаёт шаги и самопубликацию, письма остаются по выбору', () => {
  expect(applyPolicyPreset('none', { ...custom, finalRoles: [...custom.finalRoles] })).toEqual({ steps: 1, selfPublish: true, finalRoles: [], notifyEmail: true });
  expect(applyPolicyPreset('one', { ...custom, finalRoles: [...custom.finalRoles] })).toEqual({ steps: 1, selfPublish: false, finalRoles: [], notifyEmail: true });
  expect(applyPolicyPreset('two', { ...custom, finalRoles: [...custom.finalRoles] })).toEqual({ steps: 2, selfPublish: false, finalRoles: ['care'], notifyEmail: true });
  expect(applyPolicyPreset('custom', { ...custom, finalRoles: [...custom.finalRoles] })).toEqual(custom);
});

test('сохранённое правило показывается своим вариантом, отличие от него это "свои настройки"', () => {
  for (const preset of POLICY_PRESETS) expect(policyPresetOf(applyPolicyPreset(preset, { ...custom, finalRoles: [...custom.finalRoles] }))).toBe(preset);
  expect(policyPresetOf({ steps: 2, selfPublish: false, finalRoles: [], notifyEmail: false })).toBe('custom');
  expect(policyPresetOf({ steps: 1, selfPublish: false, finalRoles: ['care'], notifyEmail: false })).toBe('custom');
});

test('незнакомый вариант из формы не меняет правило', () => {
  expect(applyPolicyPreset('three', { ...custom, finalRoles: [...custom.finalRoles] })).toEqual(custom);
});
