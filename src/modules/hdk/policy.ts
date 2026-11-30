import * as z from 'zod';
import { APPROVAL_STEPS_MAX, KB_SPACE_ROLES, type KbSpaceRole, REVIEW_PERIOD_DAYS_MAX, REVIEW_PERIOD_DAYS_MIN } from './pref';

// Модуль hdk: правило согласования и срок актуальности пространства (веха K2, задача 3; KB-43, KB-21; решения 5, 6 и 16
// плана K2, решение 0211). Чистые схемы без базы: их проверяют модульные тесты, точки входа api/spaces.ts и форма.
// Схема правила повторяет ограничение базы hdk_spaces_c3 (миграция 0161), схема срока hdk_spaces_c5 (миграция 0162).

const roles = z
  .array(z.enum(KB_SPACE_ROLES))
  .max(KB_SPACE_ROLES.length)
  .refine((list) => new Set(list).size === list.length);

/** Правило, как его хранит hdk_spaces.approval_policy: { steps, self_publish, final_roles?, notify_email? }. */
export const approvalPolicySchema = z.strictObject({
  steps: z.int().min(1).max(APPROVAL_STEPS_MAX),
  self_publish: z.boolean(),
  final_roles: roles.min(1).optional(),
  notify_email: z.boolean().optional(),
});
export type StoredApprovalPolicy = z.infer<typeof approvalPolicySchema>;

/** Правило из формы управляющего: пустой список ролей снимает условие последнего шага. */
export const policyFormSchema = z.strictObject({
  steps: z.int().min(1).max(APPROVAL_STEPS_MAX),
  selfPublish: z.boolean(),
  finalRoles: roles,
  notifyEmail: z.boolean(),
});
export type PolicyForm = z.infer<typeof policyFormSchema>;

/** Значения формы в хранимое правило: ключа без значения нет (как в правилах по умолчанию). */
export function policyFromForm(form: { steps: number; selfPublish: boolean; finalRoles: readonly KbSpaceRole[]; notifyEmail: boolean }): StoredApprovalPolicy {
  return {
    steps: form.steps,
    self_publish: form.selfPublish,
    ...(form.finalRoles.length > 0 ? { final_roles: [...form.finalRoles] } : {}),
    ...(form.notifyEmail ? { notify_email: true } : {}),
  };
}

/** Срок актуальности пространства в сутках; null: без напоминания. */
export const reviewPeriodSchema = z.int().min(REVIEW_PERIOD_DAYS_MIN).max(REVIEW_PERIOD_DAYS_MAX).nullable();
