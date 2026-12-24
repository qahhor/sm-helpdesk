import { Mail, Search, UserCheck, UserRoundX, Users, X } from 'lucide-react';
import Form from 'next/form';
import { getLocale, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/locales';
import { localizedHref } from '@/i18n/paths';
import { cn } from '@/ui/cn';
import { Card } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { TextLink } from '@/ui/components/TextLink';
import { flags, scopes, staffHref, STAFF_HOME, type Filters } from './directory';
import { FilterPanel, FilterSelect } from './FilterSelect';

const icons = { all: Users, active: UserCheck, passive: UserRoundX, pending: Mail };
const tones = { all: 'text-link', active: 'text-label-teal-fg', passive: 'text-label-gray-fg', pending: 'text-label-orange-fg' };

export async function DirectoryToolbar({ filters, counts, roles, reset }: {
  filters: Filters;
  counts: Record<Filters['scope'], number>;
  roles: Record<string, string>;
  reset: string;
}) {
  const t = await getTranslations('agent.settings.staff.directory');
  const { find, scope, byRole, flag } = filters;
  const action = localizedHref((await getLocale()) as Locale, STAFF_HOME);
  const total = counts[scope];
  return (
    <Card className="@container min-w-0 p-3">
      <div role="group" aria-label={t('scopeLabel')} className="mb-3 grid grid-cols-2 gap-1 border-b border-border pb-3 @2xl:flex @2xl:flex-wrap">
        {scopes.map((value) => {
          const Icon = icons[value];
          const active = value === scope;
          return (
            <Link
              key={value}
              data-scope={value}
              prefetch={false}
              href={staffHref({ ...filters, scope: value })}
              aria-current={active ? 'true' : undefined}
              className={cn('flex min-h-control min-w-0 items-center gap-1 rounded-control px-1 text-caption outline-none @md:gap-1.5 @md:px-2 @md:text-sm focus-visible:ring-2 focus-visible:ring-ring @2xl:px-3',
                active ? 'bg-selected font-semibold text-selected-foreground' : 'hover:bg-card-soft')}
            >
              <Icon className={cn('hidden size-4 shrink-0 @md:block', tones[value])} aria-hidden />
              <span className="min-w-0 wrap-anywhere">{t(`scopes.${value}`)}</span>
              {!(value === 'pending' && flag) && <span className="ms-auto tabular-nums @2xl:ms-1">{counts[value]}</span>}
            </Link>
          );
        })}
      </div>
      <Form
        role="search"
        action={action}
        scroll={false}
        prefetch={false}
        className="flex flex-wrap items-end gap-2 @md:gap-3"
      >
        {scope !== 'all' && <input type="hidden" name="scope" value={scope} />}
        <div className="flex min-w-0 flex-1 flex-col gap-1 @md:flex-none @md:basis-full @4xl:flex-1">
          <Label htmlFor="list-q">{t('search')}</Label>
          <div className="relative">
            <Search aria-hidden className="pointer-events-none absolute hidden @md:block start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input id="list-q" name="find" key={find} placeholder={t('placeholder')} data-live-search="" type="search"
              maxLength={100} autoComplete="off" defaultValue={find} className="@md:ps-10" />
          </div>
        </div>
        <FilterPanel key={byRole + ':' + flag} label={t('filters')} active={!!(byRole || flag)}>
          <div className="flex min-w-0 flex-1 basis-full flex-col gap-1 @md:basis-0 @4xl:max-w-56">
            <Label htmlFor="staff-role-filter">{t('byRole')}</Label>
            <FilterSelect key={byRole} id="staff-role-filter" name="byRole" current={byRole}>
              <option value="">{t('everyRole')}</option>
              {Object.entries(roles).map(([value, title]) => <option value={value} key={value}>{title}</option>)}
            </FilterSelect>
          </div>
          {scope !== 'pending' && (
            <div className="flex min-w-0 basis-full flex-col gap-1 @md:flex-1 @4xl:max-w-56">
              <Label htmlFor="staff-flag">{t('flag')}</Label>
              <FilterSelect key={flag} id="staff-flag" name="flag" current={flag}>
                <option value="">{t('anyFlag')}</option>
                {flags.map((value) => <option value={value} key={value}>{t(`flags.${value}`)}</option>)}
              </FilterSelect>
            </div>
          )}
        </FilterPanel>
        <SubmitButton className="h-field max-tablet:px-3" aria-label={t('submit')}>
          <Search className="size-4 @md:hidden" aria-hidden /><span className="hidden @md:inline">{t('submit')}</span>
        </SubmitButton>
        {(find || flag || byRole || scope !== 'all') && (
          <div className="flex basis-full flex-wrap items-center justify-between gap-1 text-sm">
            <span role="status">{total ? t('count', { count: total }) : t('empty')}</span>
            <TextLink href={STAFF_HOME} variant="standalone" className="inline-flex min-h-control-small items-center gap-1">
              <X aria-hidden className="size-4" />{reset}
            </TextLink>
          </div>
        )}
      </Form>
    </Card>
  );
}
