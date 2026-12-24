import type { ReactNode } from 'react';
import { Send } from 'lucide-react';
import { FormField } from '@/ui/components/form-field';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { inviteStaffAction } from './actions';
import { RoleFields, type RoleLabels, type RoleOption } from './RoleFields';

/** В адрес страницы не попадают ни почта приглашённого, ни ссылка для входа. */
export function InviteStaffForm({ labels, options, cancel }: {
  labels: RoleLabels & { email: string; name: string; send: string; note: string };
  options: RoleOption[];
  cancel: ReactNode;
}) {
  return (
    <form action={inviteStaffAction} className="@container flex min-w-0 flex-col gap-4">
      <div className="grid gap-3 @xl:grid-cols-2">
        <FormField name="email" label={labels.email} type="email" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={254} required />
        <FormField name="name" label={labels.name} autoComplete="off" maxLength={120} required />
      </div>
      <RoleFields id="field-role" current="agent_l1" lead={false} options={options} labels={labels} />
      <p className="text-sm text-secondary-foreground">{labels.note}</p>
      <div className="flex flex-wrap gap-2">
        <SubmitButton className="h-auto min-h-control max-w-full whitespace-normal py-2">
          <Send aria-hidden className="size-4 shrink-0" />{labels.send}
        </SubmitButton>
        {cancel}
      </div>
    </form>
  );
}
