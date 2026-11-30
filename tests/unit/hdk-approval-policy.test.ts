import { expect, test } from 'vitest';
import { HELP_DEFAULT_POLICY, REVIEW_PERIOD_DAYS_DEFAULT, REVIEW_PERIOD_DAYS_MAX, REVIEW_PERIOD_DAYS_MIN } from '@/modules/hdk/pref';
import { approvalPolicySchema, policyFromForm, reviewPeriodSchema } from '@/modules/hdk/policy';

// Веха K2, задача 3 (KB-43; решения 5 и 6 плана K2, решение 0211): правило согласования пространства. Схема повторяет
// ограничение базы hdk_spaces_c3: шагов 1..3, самопубликация, необязательные роли последнего шага и письма.

test('policy schema accepts 1..3 steps and known roles only', () => {
  for (const steps of [1, 2, 3]) expect(approvalPolicySchema.safeParse({ steps, self_publish: false }).success).toBe(true);
  for (const steps of [0, 4, 1.5, '2']) expect(approvalPolicySchema.safeParse({ steps, self_publish: false }).success, String(steps)).toBe(false);
  expect(approvalPolicySchema.safeParse({ steps: 2, self_publish: false, final_roles: ['care', 'admin'], notify_email: true }).success).toBe(true);
  // Неизвестная роль, роль агента, повтор, пустой список, лишний ключ: нет.
  for (const final_roles of [['owner'], ['agent_bot'], ['care', 'care'], []]) expect(approvalPolicySchema.safeParse({ steps: 1, self_publish: true, final_roles }).success, String(final_roles)).toBe(false);
  expect(approvalPolicySchema.safeParse({ steps: 1, self_publish: true, approvers: ['care'] }).success).toBe(false);
  expect(approvalPolicySchema.safeParse({ steps: 1 }).success).toBe(false);
});

test('Help default policy: two steps, no self-publishing, Customer Care approves the last step', () => {
  expect(approvalPolicySchema.parse(HELP_DEFAULT_POLICY)).toEqual({ steps: 2, self_publish: false, final_roles: ['care'] });
});

test('form values become the stored policy: empty role list drops the key, notify_email only when on', () => {
  expect(policyFromForm({ steps: 2, selfPublish: false, finalRoles: ['care'], notifyEmail: false })).toEqual({ steps: 2, self_publish: false, final_roles: ['care'] });
  expect(policyFromForm({ steps: 1, selfPublish: true, finalRoles: [], notifyEmail: true })).toEqual({ steps: 1, self_publish: true, notify_email: true });
});

test('review period: 30..730 days or empty (no reminder), 180 by default', () => {
  expect([REVIEW_PERIOD_DAYS_MIN, REVIEW_PERIOD_DAYS_DEFAULT, REVIEW_PERIOD_DAYS_MAX]).toEqual([30, 180, 730]);
  for (const days of [30, 180, 730, null]) expect(reviewPeriodSchema.safeParse(days).success, String(days)).toBe(true);
  for (const days of [29, 731, 90.5, '180']) expect(reviewPeriodSchema.safeParse(days).success, String(days)).toBe(false);
});
