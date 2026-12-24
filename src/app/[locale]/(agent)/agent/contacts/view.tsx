import { randomUUID } from 'node:crypto';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { goals, type contactBoard } from '@/modules/hdt/api/contacts';
import { Label } from '@/ui/components/label';
import { Input } from '@/ui/components/input';
import { Textarea } from '@/ui/components/textarea';
import { Choice } from '../client-care/view';
export { Choice };

export const root = '/agent/contacts';
export type Board = Awaited<ReturnType<typeof contactBoard>>;
export type Item = Board['contacts'][number];
export type View = Awaited<ReturnType<typeof view>>;
export async function view(board: Board) {
  const [t, d, extra] = await Promise.all([getTranslations('agent.ccw'), getDates(), getTranslations('agent.ccExtra')]);
  const options = (keys: readonly string[]) => keys.map((k) => [k, t(k)] as const);
  const owners = board.staff.filter((p) => !p.awayUntil).map((p) => [p.userId, p.name] as const);
  const orgs = board.orgs.map((o) => [o.orgId, o.name] as const);
  const owner = (id: string | null) =>
    board.names.find((p) => p.userId === id)?.name ?? (id ? extra('inactive') : t('unassigned'));
  const byId = new Map(orgs);
  const org = (id: string) => byId.get(id);
  const errors = Object.fromEntries(['changed', 'invalid', 'denied'].map((key) => [key, t(key)]));
  const queue = await getTranslations('agent.ccQueue');
  errors.noMatch = (await getTranslations('agent.ccDetail'))('noMatch');
  errors.upload = queue('upload');
  errors.stop = queue('stop');
  errors.refresh = (await getTranslations('agent.ccNext'))('refresh');
  errors.network = (await getTranslations('agent.ccLinks'))('network');
  const work = await getTranslations('agent.ccWork');
  for (const key of ['failed', 'reserved', 'uncertain', 'unavailable']) errors[key] = work(key);
  return { t, d, extra, options, owners, orgs, owner, org, errors, board };
}

export function Fields({ orgId, id, version }: { orgId?: string; id?: string; version?: number }) {
  return (
    <>
      <input type="hidden" name="commandId" value={randomUUID()} />
      {orgId && <input type="hidden" name="orgId" value={orgId} />}
      {id && <input type="hidden" name="id" value={id} />}
      {version !== undefined && <input type="hidden" name="version" value={version} />}
    </>
  );
}

export async function TaskSettings({ v }: { v: View }) {
  const t = await getTranslations('agent.ccDetail');
  return (
    <>
      <Choice
        name="contactLanguage"
        label={t('language')}
        empty={v.t('all')}
        choices={['ru', 'uz', 'en'].map((l) => [l, l.toUpperCase()])}
      />
      <Label className="grid gap-1">
        {t('alert')}
        <Input type="number" name="warningMinutes" min={0} max={10080} defaultValue={0} />
      </Label>
    </>
  );
}

export function Goal({ v, value }: { v: View; value?: string }) {
  return <Choice name="goal" choices={v.options(goals)} label={v.t('goal')} value={value} />;
}

export function Text({
  name,
  label,
  optional = false,
  value,
}: {
  name: string;
  label: string;
  optional?: boolean;
  value?: string;
}) {
  return (
    <Label className="grid min-w-0 gap-1">
      {label}
      <Textarea name={name} required={!optional} defaultValue={value} rows={2} maxLength={1000} />
    </Label>
  );
}

export function Due({ v, optional = false, value }: { v: View; optional?: boolean; value?: string }) {
  return (
    <Label className="grid min-w-0 gap-1">
      {v.t('due')}
      <Input name="due" required={!optional} type="datetime-local" defaultValue={value} />
    </Label>
  );
}

export function Check({ name, label, value, checked }: { name: string; label: string; value: string; checked?: boolean }) {
  return (
    <Label className="flex min-h-control cursor-pointer items-center gap-2 text-sm">
      <input className="size-4 shrink-0 accent-primary" type="checkbox" name={name} value={value} defaultChecked={checked} />
      {label}
    </Label>
  );
}
