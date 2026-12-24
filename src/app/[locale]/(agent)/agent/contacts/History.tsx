import { Building2, ChevronRight, History as HistoryIcon, MessageSquare, Phone } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { Card } from '@/ui/components/card';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { TextLink } from '@/ui/components/TextLink';
import { SectionTitle } from '@/ui/components/typography';
import { recordHref, toneFor } from './desk';
import { Form } from './Form';
import { Fields, Goal, type View } from './view';

export function ClientActions({ v, orgId, ticketId, callId }: { v: View; orgId: string; ticketId?: string; callId?: string }) {
  const { t, errors, board, d, org } = v;
  const chat = ticketId && !callId;
  return (
    <Card className="grid min-w-0 gap-3 p-3 wrap-anywhere tablet:p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link href={'/agent/organizations/' + orgId} className="inline-flex items-center gap-2 font-semibold text-link hover:underline">
          <Building2 aria-hidden className="size-4 shrink-0" />{org(orgId)}
        </Link>
        {board.cases.map(c => <TextLink key={c.caseId} href={'/agent/client-care/' + c.caseId}>
          {t('care')} {c.contactDueOn && d.dateTime(c.contactDueOn)}
        </TextLink>)}
      </div>
      {(board.team || ticketId || callId) && (
        <Form kind="start" label={chat || callId ? t('start') : t('startPhone')} errors={errors}>
          <Fields orgId={orgId} />
          <input type="hidden" name="channel" value={chat ? 'chat' : 'phone'} />
          {ticketId && <input type="hidden" name="ticketId" value={ticketId} />}
          {callId && <input type="hidden" name="callId" value={callId} />}
          <div className="grid min-w-0 items-center gap-3 tablet:grid-cols-2">
            <Goal v={v} />
            {!chat && !callId && <p className="text-sm text-secondary-foreground">{t('manualHint')}</p>}
          </div>
        </Form>
      )}
    </Card>
  );
}

export async function History({ v, wrap, params }: { v: View; wrap: boolean; params: URLSearchParams }) {
  const { t, board, org, d, owner } = v;
  const cc = await getTranslations('agent.ccNext');
  const linked = ['result','contactLanguage','day','campaignId','taskId','status'].some(k => params.has(k));
  return (
    <section className="grid min-w-0 content-start gap-3 wrap-anywhere @4xl:col-span-2">
      <SectionTitle className="flex items-center gap-2">
        <HistoryIcon aria-hidden className="size-5 shrink-0 text-link" />
        {wrap ? cc('wrap') : t('history')} <span className="text-sm text-secondary-foreground" title={t('desk.count')}>{board.contacts.length}</span>
      </SectionTitle>
      <Card className="min-w-0">
        {linked && <p className="border-b border-border p-3 text-xs text-secondary-foreground">{t('desk.linked')}</p>}
        {!board.contacts.length && <p className="p-4 text-sm text-secondary-foreground">{wrap && params.size === 1 ? t('desk.emptyWrap') : t('desk.emptyHistory')}</p>}
        <ul className="divide-y divide-border">
          {board.contacts.map(c => {
            const Icon = c.channel === 'phone' ? Phone : MessageSquare;
            const pending = c.status === 'open' && c.answers.wrapOn;
            const mine = c.status === 'open' && c.ownerId === board.current.userId;
            return (
              <li key={c.contactId} className="grid min-w-0 gap-2 p-3 hover:bg-card-soft tablet:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link href={recordHref('id',c.contactId,params)} className="inline-flex min-w-0 items-center gap-2 font-semibold text-link hover:underline">
                    <Icon aria-hidden className="size-4 shrink-0" />{org(c.orgId)}
                  </Link>
                  <StatusLabel className="max-w-full whitespace-normal" tone={toneFor(pending ? 'wrap' : c.outcome ?? c.status)}>
                    {pending ? cc('wrap') : t(c.outcome ?? c.status)}
                  </StatusLabel>
                </div>
                <p className="text-sm">{t(c.channel)} · {t(c.goal)}</p>
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-secondary-foreground">
                  <time dateTime={c.startedOn.toISOString()}>{d.dateTime(c.startedOn)}</time>
                  <span>{owner(c.ownerId)}</span>
                </p>
                {pending && <p className="text-sm text-label-orange-fg">{cc('wrapHint')} · {d.dateTime(new Date(pending))}</p>}
                {c.summary && <p className="line-clamp-3 text-sm">{c.summary}</p>}
                <div className="flex flex-wrap items-center gap-x-4 text-sm">
                  {c.number && <Link className="inline-flex min-h-control-small items-center text-link hover:underline" href={'/agent/tickets/' + c.number}>
                    {t('ticket')} #{c.number}
                  </Link>}
                  <Link className="ms-auto inline-flex min-h-control-small items-center gap-1 font-medium text-link hover:underline" href={recordHref('id',c.contactId,params)}>
                    {mine ? t(pending ? 'desk.document' : 'desk.continue') : t('details')}<ChevronRight aria-hidden className="size-4" />
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
    </section>
  );
}
