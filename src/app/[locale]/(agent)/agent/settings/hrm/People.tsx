import { Link2, Unlink, X } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import type { HrmStaffRow } from '@/modules/hdu/api';
import { cn } from '@/ui/cn';
import { buttonVariants } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { linkHrmAction, unlinkHrmAction } from './actions';

export function Identity({ row }: { row: HrmStaffRow }) {
  return (
    <div className="min-w-0 flex-1 wrap-anywhere">
      <p className="font-semibold">{row.name}</p>
      <p className="text-caption text-muted-foreground">{row.email}</p>
    </div>
  );
}

export async function People({ rows, state }: { rows: HrmStaffRow[]; state: string }) {
  const s = await getTranslations('agent.settings.hrm');
  const role = await getTranslations('agent.settings.staff.roles');
  return (
    <ul aria-label={s('staff.title')} className="divide-y divide-border text-sm" data-testid="hrm-staff">
      {rows.map((row) => {
        const id = row.employeeId;
        const linked = id !== null;
        const input = 'verifix-' + row.userId;
        const Icon = linked ? Unlink : Link2;
        return (
          <li key={row.userId + ':' + id} data-hrm-user={row.userId}
            className="grid grid-cols-2 items-center gap-x-3 gap-y-2 px-3 py-3 hover:bg-card-soft has-open:bg-card-soft @md:px-4 @2xl:grid-cols-12">
            <div className="col-span-2 flex min-w-0 items-center gap-3 @2xl:col-span-5">
              <span aria-hidden className={cn('hidden size-9 shrink-0 items-center justify-center rounded-control text-sm font-semibold uppercase @md:flex',
                linked ? 'bg-label-teal-bg text-label-teal-fg' : 'bg-selected text-selected-foreground')}>
                {Array.from(row.name.trim())[0]}
              </span>
              <Identity row={row} />
            </div>
            <span className="col-span-2 text-caption wrap-anywhere text-secondary-foreground @2xl:col-span-2">{role(row.role)}</span>
            <div className="min-w-0 space-y-1 @2xl:col-span-2">
              <StatusLabel tone={linked ? 'teal' : 'gray'}>{s(linked ? 'ui.linked' : 'ui.unlinked')}</StatusLabel>
              {linked && <p className="wrap-anywhere text-caption tabular-nums">{s('staff.employee', { id: String(id) })}</p>}
            </div>
            <details name="hrm-link" className="group contents [&::details-content]:col-span-full [&::details-content]:min-w-0">
              <summary className={cn(buttonVariants({ size: 'small', variant: linked ? 'ghost' : 'secondary' }),
                'max-w-full cursor-pointer list-none justify-self-end px-2 whitespace-normal @2xl:col-span-3')}>
                <Icon aria-hidden className="hidden size-4 shrink-0 group-open:hidden @md:block" />
                <span className="group-open:hidden">{s(linked ? 'staff.unlink' : 'staff.link')}</span>
                <X aria-hidden className="hidden size-4 group-open:block" />
                <span className="hidden group-open:block">{s('ui.cancel')}</span>
                <span className="sr-only">{row.name} {row.email}</span>
              </summary>
              <form action={linked ? unlinkHrmAction : linkHrmAction} className="col-span-full flex min-w-0 flex-wrap items-end gap-3 rounded-control border border-border bg-card p-3">
                <input type="hidden" name="userId" value={row.userId} />
                <input type="hidden" name="filters" value={state} />
                {linked ? (
                  <>
                    <input type="hidden" name="employeeId" value={id} />
                    <p className="min-w-0 flex-1 basis-60 wrap-anywhere">{s('ui.confirm', { name: row.name, id: String(id) })}</p>
                  </>
                ) : (
                  <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
                    <Label htmlFor={input}>{s('ui.employeeId')}</Label>
                    <span id={input + '-hint'} className="text-caption text-secondary-foreground">{s('ui.input')}</span>
                    <Input id={input} name="employeeId" inputMode="numeric" maxLength={15} pattern="0*[1-9][0-9]*" required
                      autoComplete="off" aria-describedby={input + '-hint'} />
                  </div>
                )}
                <SubmitButton variant={linked ? 'danger' : 'primary'}>{s(linked ? 'staff.unlink' : 'ui.save')}</SubmitButton>
              </form>
            </details>
          </li>
        );
      })}
    </ul>
  );
}
