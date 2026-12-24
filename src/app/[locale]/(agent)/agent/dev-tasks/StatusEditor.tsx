import { getTranslations } from 'next-intl/server';
import { DEV_TASK_STATUSES, DEV_TASK_VERSION_MAX, type DevTaskStatus } from '@/modules/hdw/api/dev-tasks';
import { DisclosureSummary } from '@/ui/components/DisclosureSummary';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { devTaskListStatusAction } from './actions';

export const taskTone = { todo: 'gray', in_progress: 'blue', done: 'green', cancelled: 'orange' } as const;

type Item = { devTaskId: string; externalId: string; version: string | null; status: DevTaskStatus };

export async function StatusEditor({ item, back, panel = false }: { item: Item; back: string; panel?: boolean }) {
  const s = await getTranslations('agent.devTasks');
  const ticket = await getTranslations('agent.ticket.devTask');
  const id = (panel ? 'panel-' : '') + item.devTaskId;
  return (
    <details key={item.status + item.version} data-dev-task-change>
      <DisclosureSummary className="text-sm font-medium whitespace-nowrap text-link hover:underline" aria-label={s('changeOf', { ref: item.externalId })}>
        <span>{s('change')}</span>
      </DisclosureSummary>
      <form action={devTaskListStatusAction} className="flex min-w-0 flex-col gap-2 rounded-control bg-card-soft p-3 tablet:min-w-52">
        <input type="hidden" name="devTaskId" value={item.devTaskId} />
        <input type="hidden" name="back" value={back} />
        {panel && <input type="hidden" name="panel" value={item.devTaskId} />}
        <Label htmlFor={`status-${id}`}>{ticket('status')}</Label>
        <Select id={`status-${id}`} name="status" defaultValue={item.status}>
          {DEV_TASK_STATUSES.map((status) => <option key={status} value={status}>{ticket(`statuses.${status}`)}</option>)}
        </Select>
        <Label htmlFor={`version-${id}`}>{ticket('versionField')}</Label>
        <Input id={`version-${id}`} name="version" maxLength={DEV_TASK_VERSION_MAX} defaultValue={item.version ?? ''} placeholder={ticket('versionPlaceholder')} />
        <p className="text-caption text-secondary-foreground">{s('desk.statusHint')}</p>
        <SubmitButton size="small" className="self-start">{s('save')}</SubmitButton>
      </form>
    </details>
  );
}
