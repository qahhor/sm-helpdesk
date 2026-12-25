import { randomUUID } from 'node:crypto';
import { getTranslations } from 'next-intl/server';
import { getEnv } from '@/env';
import { getDates } from '@/i18n/dates';
import type { HelpSiteSettings } from '@/modules/hdk/api/spaces';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { StatusLabel, type StatusTone } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';
import { checkDomainAction, saveDomainAction } from '../actions';

// Свой домен сайта базы (план HDK3, Д3, вариант В1): ввести домен, создать одну запись CNAME в Cloudflare, нажать
// "Проверить". Текст записи стоит на экране, доступ к серверу не нужен.

const TONE: Record<string, StatusTone> = { dns: 'gray', certificate: 'orange', active: 'green', error: 'danger' };
const RESULTS = new Set(['saved', 'removed', 'checked', 'taken', 'forbidden', 'stale_session', 'invalid_input', 'conflict']);

export async function DomainForm({ code, site, result, reauth }: { code: string; site: HelpSiteSettings; result?: string; reauth: string }) {
  const d = await getTranslations('agent.kb.spaces.domain');
  const dates = await getDates();
  const portal = getEnv().HUB_DOMAIN;
  const shown = result && RESULTS.has(result) ? result : null;
  const good = shown === 'saved' || shown === 'removed' || shown === 'checked';
  return (
    <section aria-labelledby="space-domain" className="flex scroll-mt-header flex-col gap-3" data-testid="space-domain" data-status={site.domainStatus ?? 'none'}>
      <SectionTitle id="space-domain">{d('title')}</SectionTitle>
      <p className="max-w-prose text-sm text-secondary-foreground">{d('intro')}</p>
      {shown && (
        <FocusNotice key={randomUUID()} className="scroll-mt-header" dropParams={['domain']}>
          <Alert tone={good ? 'success' : 'danger'}>
            {good ? d(`done.${shown as 'saved'}`) : d(`errors.${shown as 'taken'}`)}{' '}
            {shown === 'stale_session' && <a href={reauth} className="font-semibold underline">{d('reauth')}</a>}
          </Alert>
        </FocusNotice>
      )}
      <Card className="max-w-prose">
        <CardContent className="flex flex-col gap-4 pt-6">
          {site.domain ? (
            <>
              <p className="flex flex-wrap items-center gap-3">
                <span className="font-mono wrap-anywhere">{site.domain}</span>
                <StatusLabel tone={TONE[site.domainStatus ?? 'dns']!}>{d(`status.${site.domainStatus ?? 'dns'}`)}</StatusLabel>
              </p>
              <p className="text-sm">{d(`next.${site.domainStatus ?? 'dns'}`)}</p>
              {site.domainStatus !== 'active' && (
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 rounded-control bg-card-soft p-3 text-sm" data-testid="domain-record">
                  <dt className="text-secondary-foreground">{d('record.type')}</dt>
                  <dd className="font-mono">CNAME</dd>
                  <dt className="text-secondary-foreground">{d('record.name')}</dt>
                  <dd className="font-mono wrap-anywhere">{site.domain}</dd>
                  <dt className="text-secondary-foreground">{d('record.target')}</dt>
                  <dd className="font-mono wrap-anywhere">{portal}</dd>
                  <dt className="text-secondary-foreground">{d('record.proxy')}</dt>
                  <dd>{d('record.proxyOn')}</dd>
                </dl>
              )}
              {site.domainCheckedOn && <p className="text-sm text-secondary-foreground">{d('checkedOn', { date: dates.dateTime(site.domainCheckedOn) })}</p>}
              <div className="flex flex-wrap gap-2">
                <form action={checkDomainAction}>
                  <input type="hidden" name="code" value={code} />
                  <SubmitButton variant={site.domainStatus === 'active' ? 'secondary' : 'primary'}>{d('check')}</SubmitButton>
                </form>
                <form action={saveDomainAction}>
                  <input type="hidden" name="code" value={code} />
                  <ConfirmSubmit label={d('remove')} question={d('removeQuestion')} confirm={d('remove')} cancel={d('cancel')} name="remove" value="1" />
                </form>
              </div>
            </>
          ) : (
            <form action={saveDomainAction} className="flex flex-col gap-4" aria-labelledby="space-domain">
              <input type="hidden" name="code" value={code} />
              <div className="flex flex-col gap-1">
                <Label htmlFor="site-domain">{d('label')}</Label>
                <Input id="site-domain" name="domain" required maxLength={200} autoComplete="off" spellCheck={false} inputMode="url" placeholder="docs.example.com" aria-describedby="site-domain-hint" />
                <p id="site-domain-hint" className="text-sm text-secondary-foreground">{d('hint')}</p>
              </div>
              <SubmitButton className="self-start">{d('connect')}</SubmitButton>
            </form>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
