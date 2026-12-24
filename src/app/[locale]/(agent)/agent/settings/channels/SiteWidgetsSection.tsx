import { getLocale, getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import { helpSiteChoices } from '@/modules/hdk/api/help-sites';
import { getEnv } from '@/env';
import type { StaffContext } from '@/modules/hdu/api';
import { channelProfiles, siteWidgets } from '@/modules/hdh/api/widgets';
import { Card, CardContent } from '@/ui/components/card';
import { CopyButton } from '@/ui/components/copy-button';
import { Label } from '@/ui/components/label';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { saveWidgetOriginsAction } from './actions';
import { ProfileForm } from './ProfileForm';

// Чаты на сайте (план EXT1-3, задача 6): у каждого свои адреса сайтов, профиль и код вставки одной строкой. Ключ в коде
// открытый: он только выбирает чат, а встроить чат может лишь сайт из списка адресов (frame-ancestors).

export async function SiteWidgetsSection({ staff }: { staff: StaffContext }) {
  const c = await getTranslations('agent.settings.channels');
  const widgets = await siteWidgets(staff);
  if (widgets.length === 0) return null;
  const profiles = await channelProfiles(
    staff,
    widgets.map((w) => w.accountId),
  );
  const hub = getEnv().HUB_URL.replace(/\/$/, '');
  // Отдельные справки (EXT1-4d): выбор справки в профиле чата на сайте.
  const [sites, locale] = [await helpSiteChoices(), (await getLocale()) as Locale];
  return (
    <>
      {widgets.map((widget) => {
        const code = widget.embedKey ? `<script src="${hub}/widget/v1/site-widget.js" data-key="${widget.embedKey}" async></script>` : null;
        const profile = profiles.get(widget.accountId);
        return (
          <Card key={widget.accountId} id={`widget-${widget.accountId}`} className="scroll-mt-header wrap-anywhere" data-site-widget={widget.name}>
            <CardContent className="flex flex-col gap-4 pt-4">
              <h3 className="flex flex-wrap items-center gap-2 text-base font-semibold">
                {widget.name}
                {widget.isPrimary && <StatusLabel tone="blue">{c('primary')}</StatusLabel>}
                <StatusLabel tone={widget.status === 'active' ? 'green' : 'gray'}>{c(`states.${widget.status}`)}</StatusLabel>
              </h3>
              {widget.status !== 'active' && <p className="text-sm text-muted-foreground">{c('site.widgets.disabled')}</p>}
              <form action={saveWidgetOriginsAction} className="flex flex-col gap-2">
                <input type="hidden" name="accountId" value={widget.accountId} />
                <Label htmlFor={`origins-${widget.accountId}`}>{c('site.widgets.origins')}</Label>
                <Textarea id={`origins-${widget.accountId}`} name="origins" rows={3} defaultValue={widget.origins.join('\n')} aria-describedby={`origins-hint-${widget.accountId}`} />
                <p id={`origins-hint-${widget.accountId}`} className="text-sm text-muted-foreground">
                  {c('site.widgets.originsHint')}
                </p>
                <div>
                  <SubmitButton size="small" variant="secondary">
                    {c('site.widgets.saveOrigins')}
                  </SubmitButton>
                </div>
              </form>
              {code && (
                <div className="flex min-w-0 flex-col gap-2 rounded-control bg-card-soft p-3" data-site-widget-code="">
                  <span className="font-semibold">{c('site.widgets.code')}</span>
                  <p className="text-sm text-muted-foreground">{c('site.widgets.codeHint')}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="min-w-0 flex-1 basis-64 rounded-control border border-border bg-card px-3 py-2 text-sm wrap-anywhere">{code}</code>
                    <CopyButton text={code} label={c('site.widgets.copy')} copiedLabel={c('site.widgets.copied')} />
                  </div>
                  {widget.origins.length === 0 && <p className="text-sm font-medium text-label-orange-fg">{c('site.widgets.noOrigins')}</p>}
                </div>
              )}
              {profile && (
                <div className="border-t border-border pt-4">
                  <h4 className="mb-2 font-semibold">{c('columns.profile')}</h4>
                  <ProfileForm accountId={widget.accountId} profile={profile} back="site" sites={sites} locale={locale} />
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
    </>
  );
}
