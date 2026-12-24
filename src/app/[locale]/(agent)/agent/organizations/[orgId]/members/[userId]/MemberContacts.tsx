import { ArrowUp, BookUser, Building2, Mail, ShieldCheck, ShieldAlert, Ban } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import type { PersonCardView } from '@/modules/hdh/api/history';
import { ChannelIcon } from '@/ui/agent/ChannelIcon';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { CopyButton } from '@/ui/components/copy-button';
import { SectionTitle } from '@/ui/components/typography';
import { withOrgList } from '../../../desk';
import type { MemberNav } from './member-desk';

export async function MemberContacts({ org, person, nav }: Pick<PersonCardView, 'org' | 'person'> & { nav: MemberNav }) {
  const [c, d] = await Promise.all([getTranslations('agent.clientCard'), getDates()]);
  return (
    <Card id="contacts" tabIndex={-1} className="min-w-0 scroll-mt-16">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <SectionTitle className="flex items-center gap-2"><BookUser aria-hidden className="size-4 text-link" />{c('desk.contacts')}</SectionTitle>
        <a className="inline-flex min-h-control-small items-center gap-1 text-xs font-medium text-link laptop:hidden" href="#profile">
          <ArrowUp aria-hidden className="size-4" />{c('desk.toTop')}
        </a>
      </CardHeader>
      <CardContent>
        <dl className="grid min-w-0 gap-3 text-sm wrap-anywhere" data-testid="person-summary" aria-label={c('person.summary')}>
          <div className="grid grid-cols-[auto_1fr] items-start gap-x-2">
            <Building2 aria-hidden className="row-span-2 mt-0.5 size-4 text-muted-foreground" />
            <dt className="text-xs text-secondary-foreground">{c('person.org')}</dt>
            <dd>{org.isService ? org.name : (
              <Link className="font-semibold text-link hover:underline" href={withOrgList(nav.root + '?tab=channels', nav.listHref)}>{org.name}</Link>
            )}</dd>
          </div>
          <div className="grid grid-cols-[auto_1fr_auto] items-start gap-x-2">
            <Mail aria-hidden className="row-span-2 mt-0.5 size-4 text-muted-foreground" />
            <dt className="text-xs text-secondary-foreground">{c('person.email')}</dt>
            <dd className="col-start-2 row-start-2 min-w-0">
              {person.email ?? <span className="text-secondary-foreground">{c('person.emailNone')}</span>}
            </dd>
            {person.email && <dd className="col-start-3 row-span-2 row-start-1">
              <CopyButton text={person.email} label={c('desk.copy')} copiedLabel={c('desk.copied')} />
            </dd>}
          </div>
        </dl>
      </CardContent>
      <div className="border-t border-border px-4 py-3" data-testid="person-channels">
        <SectionTitle as="h3" size="sub" className="mb-2">{c('channels.title')}</SectionTitle>
        {!person.identities.length ? (
          <p className="text-sm text-secondary-foreground">{c('channels.empty')}</p>
        ) : (
          <ul aria-label={c('channels.caption')} className="divide-y divide-border">
            {person.identities.map((item, index) => {
              const linked = item.verified === 'linked';
              const Shield = linked ? ShieldCheck : ShieldAlert;
              return (
                <li key={item.kind + index} data-identity={item.kind} className="grid min-w-0 gap-1 py-3 text-sm wrap-anywhere first:pt-1 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-2 font-medium"><ChannelIcon kind={item.kind} />{c(`channels.kinds.${item.kind}`)}</span>
                    <time className="text-xs text-secondary-foreground" dateTime={item.verifiedOn.toISOString()}>
                      <span className="sr-only">{c('desk.since')} </span>{d.date(item.verifiedOn)}
                    </time>
                  </div>
                  <span className="tabular-nums">{item.label ?? c('channels.noLabel')}</span>
                  <span className={'flex items-start gap-1 text-xs ' + (linked ? 'text-label-green-fg' : 'text-label-orange-fg')}>
                    <Shield aria-hidden className="size-4 shrink-0" />{c(`channels.verified.${item.verified}`)}
                  </span>
                  {item.isBlocked && <span className="flex items-start gap-1 text-xs text-destructive-on-bg">
                    <Ban aria-hidden className="size-4 shrink-0" />{c('channels.blocked')}
                  </span>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Card>
  );
}
