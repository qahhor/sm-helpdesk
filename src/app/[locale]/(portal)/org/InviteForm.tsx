'use client';

import { useActionState, useEffect, useRef } from 'react';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { FormField } from '@/ui/components/form-field';
import { inviteMemberAction, type InviteFormState } from './actions';
import { RadioGroup } from '@/ui/components/radio-group';

export type InviteFormLabels = {
  email: string;
  role: string;
  user: string;
  admin: string;
  submit: string;
  /** Тексты отказов по коду ошибки модуля. */
  errors: Record<string, string>;
};

// Отказы из-за самого адреса показываются у поля, остальные (предел частоты, права) сообщением над кнопкой.
const FIELD_ERRORS = new Set(['already_member', 'member_disabled', 'email_taken', 'invalid_input']);

const START: InviteFormState = {};

/**
 * Приглашение коллеги: адрес и роль. Серверное действие: работает и без скриптов. После отказа адрес и роль
 * остаются, фокус на поле с ошибкой или на сообщении (план HDU1, В3).
 */
export function InviteForm({ labels }: { labels: InviteFormLabels }) {
  const [state, action] = useActionState(inviteMemberAction, START);
  const email = useRef<HTMLInputElement>(null);
  const message = state.error ? (labels.errors[state.error] ?? labels.errors.invalid_input) : undefined;
  const fieldError = state.error && FIELD_ERRORS.has(state.error) ? message : undefined;
  const formError = state.error && !FIELD_ERRORS.has(state.error) ? message : undefined;

  // Каждый ответ сервера новый объект: фокус переходит к полю и при повторе той же ошибки.
  useEffect(() => {
    if (fieldError) email.current?.focus();
  }, [state, fieldError]);

  return (
    // Ключ по ответу: после отказа поля заново берут введённые значения, а не пустые.
    <form key={state.error ? JSON.stringify(state) : 'start'} action={action} className="flex flex-col gap-4">
      <FormField
        ref={email}
        name="email"
        label={labels.email}
        type="email"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={254}
        required
        defaultValue={state.email}
        error={fieldError}
      />
      <RadioGroup
        name="role"
        legend={labels.role}
        options={[
          { value: 'client_user', label: labels.user },
          { value: 'client_admin', label: labels.admin },
        ]}
        defaultValue={state.role === 'client_admin' ? 'client_admin' : 'client_user'}
      />
      {formError && (
        <FocusNotice trigger={state}>
          <Alert tone="danger">{formError}</Alert>
        </FocusNotice>
      )}
      <SubmitButton className="self-start">
        {labels.submit}
      </SubmitButton>
    </form>
  );
}
