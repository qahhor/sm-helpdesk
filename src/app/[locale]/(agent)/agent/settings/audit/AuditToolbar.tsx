import { Search, X } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { AUDIT_OBJECT_TYPES, AUDIT_READ_ACTIONS, auditActionGroups } from '@/modules/hdc/api';
import type { StaffRow } from '@/modules/hdu/api';
import { cn } from '@/ui/cn';
import { Card } from '@/ui/components/card';
import { Checkbox } from '@/ui/components/checkbox';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { ActionFields, ExtraFilters } from './ActionFields';
import { AUDIT_PATH, auditPeriodError, linksFor, periodDays, type AuditFilters } from './query';

type Props = {
  filters: AuditFilters;
  staff: Pick<StaffRow, 'userId' | 'name' | 'email'>[];
  actorName: string | null;
  orgName: string | null;
};

export async function AuditToolbar({ filters: f, staff, actorName, orgName }: Props) {
  const t = await getTranslations('agent.settings.audit');
  const href = linksFor(f);
  const now = new Date();
  const error = auditPeriodError(f);
  const author = f.actor ? 'id:' + f.actor : f.source;
  const sources = { staff: t('ui.allStaff'), client: t('ui.clients'), agent: t('ui.agents'), system: t('ui.system') };
  const sections = auditActionGroups().map(({ key, actions }) => ({
    value: key, label: t(`actionGroups.${key}`),
    actions: actions.map((value) => ({ value, label: t(`actions.${value}`) })),
  }));
  const group = sections.find((s) => s.value === f.group);
  const action = sections.flatMap((s) => s.actions).find((a) => a.value === f.action);
  const conflict = !!(group && action && !group.actions.includes(action));
  const read = AUDIT_READ_ACTIONS.some((value) => value === f.action);
  const removable = [
    { key: 'actor', label: actorName || f.actor || Object.entries(sources).find(([key]) => key === f.source)?.[1] || f.source, link: href({ actor: undefined, source: undefined }) },
    { key: 'org', label: orgName || f.org, link: href({ org: undefined }) },
    { key: 'group', label: group?.label || f.group, link: href({ group: undefined }) },
    { key: 'action', label: action?.label || f.action, link: href({ action: undefined }) },
    { key: 'type', label: AUDIT_OBJECT_TYPES.some((v) => v === f.type) ? t(`objectTypes.${f.type}`) : f.type, link: href({ type: undefined }) },
    { key: 'object', label: f.object, link: href({ object: undefined }) },
  ].filter((v) => v.label);
  return (
    <Card className="@container min-w-0 space-y-3 p-3 tablet:p-4">
      <form key={href({})} method="get" autoComplete="off" role="search" className="flex min-w-0 flex-wrap items-end gap-3">
        {f.org && <input type="hidden" name="org" value={f.org} />}
        <div className="flex min-w-0 basis-full flex-col gap-1 @2xl:flex-1">
          <Label htmlFor="audit-object">{t('object')}</Label>
          <Input id="audit-object" name="object" type="search" data-list-search="" defaultValue={f.object} maxLength={200}
            placeholder={t('ui.placeholder')} aria-describedby="audit-object-hint" />
          <span id="audit-object-hint" className="sr-only">{t('objectHint')}</span>
        </div>
        <div className="flex min-w-0 basis-full flex-col gap-1 @2xl:flex-1">
          <Label htmlFor="audit-author">{t('ui.authors')}</Label>
          <Select id="audit-author" name="author" defaultValue={author}>
            <option value="">{t('ui.all')}</option>
            {Object.entries(sources).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            {f.actor && !staff.some((r) => r.userId === f.actor) && <option value={author}>{actorName ?? f.actor}</option>}
            {staff.map((r) => <option key={r.userId} value={'id:' + r.userId}>{r.name} ({r.email})</option>)}
          </Select>
        </div>
        <ExtraFilters label={t('ui.filters')} active={!!(f.to || f.group || f.action || f.type || error)}>
          <div className="flex min-w-0 flex-col gap-1 @2xl:col-span-2">
            <Label htmlFor="audit-from">{t('from')}</Label>
            <Input id="audit-from" type="date" name="from" defaultValue={f.from} aria-invalid={error ? true : undefined} aria-describedby={error ? 'audit-period-error' : undefined} />
          </div>
          <div className="flex min-w-0 flex-col gap-1 @2xl:col-span-2">
            <Label htmlFor="audit-to">{t('to')}</Label>
            <Input id="audit-to" type="date" name="to" defaultValue={f.to} aria-invalid={error ? true : undefined} aria-describedby={error ? 'audit-period-error' : undefined} />
          </div>
          <ActionFields sections={sections} group={f.group} action={f.action}
            labels={{ group: t('group'), action: t('action'), anyGroup: t('allGroups'), anyAction: t('allActions') }} />
          <div className="col-span-full flex min-w-0 flex-col gap-1 @2xl:col-span-3 @5xl:col-span-2">
            <Label htmlFor="audit-type">{t('objectType')}</Label>
            <Select id="audit-type" name="type" defaultValue={f.type}>
              <option value="">{t('allTypes')}</option>
              {AUDIT_OBJECT_TYPES.map((type) => <option key={type} value={type}>{t(`objectTypes.${type}`)}</option>)}
            </Select>
          </div>
        </ExtraFilters>
        <SubmitButton className="@2xl:h-field"><Search className="size-4" aria-hidden />{t('show')}</SubmitButton>
        <Link href={AUDIT_PATH} prefetch={false} className="inline-flex min-h-control items-center text-sm font-medium text-link hover:underline @2xl:h-field">{t('reset')}</Link>
        <div className="order-last flex basis-full flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-sm">
          <div role="group" aria-label={t('ui.period')} className="flex flex-wrap items-center gap-1">
            {([['today', 1], ['week', 7], ['month', 30]] as const).map(([key, n]) => {
              const dates = periodDays(n, now);
              const current = f.from === dates.from && f.to === dates.to;
              return <Link key={key} prefetch={false} href={href(dates)} aria-current={current ? 'true' : undefined}
                className={cn('inline-flex min-h-control-small items-center rounded-control px-2 font-medium focus-visible:ring-2 focus-visible:ring-ring',
                  current ? 'bg-selected text-selected-foreground' : 'text-link hover:bg-card-soft')}>{t(`ui.${key}`)}</Link>;
            })}
          </div>
          <label className="inline-flex min-h-control-small cursor-pointer items-center gap-2">
            <Checkbox name="reads" value="show" defaultChecked={f.reads || read} />
            {t('showReads')}
          </label>
        </div>
      </form>
      {error && <p id="audit-period-error" role="alert" className="text-sm text-destructive-on-bg">
        {t(error === 'invalid' ? 'invalid' : 'periodError')}{' '}
        {error === 'from_after_to' && <Link className="font-semibold underline" href={href({ from: f.to, to: f.from })}>{t('ui.fix')}</Link>}
      </p>}
      {conflict && <p role="alert" className="text-sm text-destructive-on-bg">{t('ui.groupConflict')}</p>}
      {removable.length > 0 && <div className="flex flex-wrap gap-2">
        {removable.map(({ key, label, link }) => (
          <Link key={key} data-clear={key} href={link} prefetch={false} aria-label={t('ui.remove', { label })}
            className="inline-flex min-h-control-small max-w-full items-center gap-2 rounded-chip bg-selected px-3 text-caption font-semibold text-selected-foreground hover:underline">
            <span className="min-w-0 wrap-anywhere">{label}</span><X className="size-4 shrink-0" aria-hidden />
          </Link>
        ))}
      </div>}
    </Card>
  );
}
