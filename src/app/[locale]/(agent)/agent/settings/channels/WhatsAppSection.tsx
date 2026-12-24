import { ChannelHeading } from './ChannelHeading';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { getEnv } from '@/env';
import { getDates } from '@/i18n/dates';
import { WA_CATEGORIES, whatsappOverview } from '@/modules/hdh/api/whatsapp-admin';
import { whatsappTemplates } from '@/modules/hdh/api/whatsapp-templates';
import type { StaffContext } from '@/modules/hdu/api';
import { codeLabel } from '@/ui/agent/code-label';

import { Card, CardContent } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SaveBar } from '@/ui/components/SaveBar';
import { saveBarLabels } from '@/ui/components/save-bar-labels';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { saveWhatsAppBillingAction, syncWhatsAppTemplatesAction } from './actions';
import { ConnectWhatsApp } from './ConnectWhatsApp';

// WhatsApp на экране "Настройки > Каналы" (веха C5; ТЗ 19.14; план C5, решение 9): подключение номера, шаблоны и их
// утверждение в Meta (CH-33), расходы месяца по категориям, цены и предел (CH-34). Только администратор. Вкладка
// "WhatsApp" (решение 0305): цены и предел одной формой с полосой "Сохранить"; синхронизация шаблонов кнопкой.

export async function WhatsAppSection({ staff }: { staff: StaffContext }) {
  const c = await getTranslations('agent.settings.channels.whatsapp');
  const ce = await getTranslations('agent.settings.channels');
  const d = await getDates();
  const format = await getFormatter();
  const overview = await whatsappOverview(staff);
  const templates = overview.connected ? await whatsappTemplates(staff) : [];
  const locale = await getLocale();
  // Категория и статус шаблона Meta подписью на языке экрана; неизвестный код общей подписью, не кодом (HDH1, Д2).
  const category = (code: string) => codeLabel(c, 'categories', code);
  const templateStatus = (code: string) => codeLabel(c, 'templates.statuses', code);
  const connectLabels = {
    name: c('connect.name'),
    defaultName: c('connect.defaultName'),
    phoneNumberId: c('connect.phoneNumberId'),
    wabaId: c('connect.wabaId'),
    displayPhone: c('connect.displayPhone'),
    submit: c('connect.submit'),
    created: c('connect.created'),
    address: ce('test.address'),
    copy: ce('test.copy'),
    copied: ce('test.copied'),
    continue: c('connect.continue'),
    continueHref: `/${locale}/agent/settings/channels?tab=whatsapp`,
    errors: { invalid_input: c('connect.invalid'), forbidden: ce('errors.forbidden'), stale_session: ce('errors.stale_session') },
    secretsTitle: c('connect.secretsTitle'),
    secretsHint: ce('ui.secretsHint'),
    invalidSecrets: ce('ui.secretError'),
    idHint: ce('ui.ids'),
    accessToken: c('connect.accessToken'),
    appSecret: c('connect.appSecret'),
    verifyToken: c('connect.verifyToken'),
  };
  const money = (usd: number) => format.number(usd, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 });
  return (
    <div className="flex flex-col gap-4" data-whatsapp-section="">
      <Card>
        <CardContent className="flex flex-col gap-4 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ChannelHeading tab="whatsapp" title={c('title')} />
            <StatusLabel tone={overview.enabled ? 'teal' : 'gray'}>{ce(overview.enabled ? 'ui.keysReady' : 'ui.keysOff')}</StatusLabel>
          </div>
          <p className="max-w-3xl text-sm text-secondary-foreground">{c('text')}</p>
          {!overview.enabled && <p className="rounded-control bg-label-orange-bg p-3 text-sm text-label-orange-fg">{ce(overview.connected ? 'ui.waMissing' : 'ui.waSetup')}</p>}
          {!overview.connected ? (
            <ConnectWhatsApp hubUrl={getEnv().HUB_URL} labels={connectLabels} />
          ) : (
            <>
              <section className="flex flex-col gap-2" aria-labelledby="wa-templates">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 id="wa-templates" className="font-semibold">
                    {c('templates.title')}
                  </h3>
                  <form action={syncWhatsAppTemplatesAction}>
                    <SubmitButton size="small" variant="secondary">
                      {c('templates.sync')}
                    </SubmitButton>
                  </form>
                </div>
                <p className="text-sm text-muted-foreground">{c('templates.hint')}</p>
                {templates.length === 0 ? (
                  <p className="text-sm text-secondary-foreground">{c('templates.empty')}</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-border text-sm" data-wa-templates="">
                    {templates.map((t) => (
                      <li key={`${t.name}-${t.locale}`} className="flex flex-wrap justify-between gap-2 py-2 wrap-anywhere">
                        <span>
                          <code>{t.name}</code> · {t.locale} · {category(t.category)}
                        </span>
                        <span className={t.status === 'APPROVED' ? 'text-success-on-bg' : 'text-muted-foreground'}>
                          {t.status === 'APPROVED' ? c('templates.approved') : c('templates.notApproved', { status: templateStatus(t.status) })} · {d.dateTime(t.syncedOn)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section className="flex flex-col gap-2 border-t border-border pt-4" aria-labelledby="wa-usage">
                <h3 id="wa-usage" className="font-semibold">
                  {c('usage.title', { month: d.month(new Date(`${overview.month}T00:00:00Z`), 'UTC') })}
                </h3>
                {overview.usage.length === 0 ? (
                  <p className="text-sm text-secondary-foreground">{c('usage.empty')}</p>
                ) : (
                  <ul className="flex flex-col text-sm" data-wa-usage="">
                    {overview.usage.map((u) => (
                      <li key={u.category}>{c('usage.row', { category: category(u.category), count: u.count, cost: money(u.cost) })}</li>
                    ))}
                  </ul>
                )}
                <p className="rounded-control bg-selected p-3 text-sm font-semibold text-selected-foreground tabular-nums" data-wa-spent="">
                  {overview.limit === null ? c('usage.noLimit', { spent: money(overview.spent) }) : c('usage.ofLimit', { spent: money(overview.spent), limit: money(overview.limit) })}
                </p>
              </section>
            </>
          )}
        </CardContent>
      </Card>
      {overview.connected && (
        <Card>
          <CardContent className="pt-4">
            {/* Номеров может быть несколько (решение 0340): расходы и предел выше по основному номеру. */}
            <details data-whatsapp-add="">
              <summary className="min-h-control cursor-pointer font-semibold">{c('addAnother')}</summary>
              <div className="pt-3">
                <ConnectWhatsApp hubUrl={getEnv().HUB_URL} labels={connectLabels} />
              </div>
            </details>
          </CardContent>
        </Card>
      )}
      {overview.connected && (
        <form action={saveWhatsAppBillingAction} className="flex flex-col gap-4" data-wa-billing="">
          <Card>
            <CardContent className="flex flex-col gap-3 pt-4">
              <h3 className="font-semibold">{c('billing.title')}</h3>
              <p className="text-sm text-muted-foreground">{c('billing.hint')}</p>
              <div className="grid gap-3 tablet:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="wa-limit">{c('billing.limit')}</Label>
                  <Input id="wa-limit" name="limit" type="number" min={0} step="0.01" defaultValue={overview.limit ?? ''} />
                </div>
                {WA_CATEGORIES.map((code) => (
                  <div key={code} className="flex flex-col gap-1">
                    <Label htmlFor={`wa-price-${code}`}>{c('billing.price', { category: category(code) })}</Label>
                    <Input id={`wa-price-${code}`} name={code} type="number" min={0} max={10} step="0.0001" required defaultValue={overview.prices[code]} />
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
          <SaveBar labels={await saveBarLabels()}>
            <SubmitButton>{c('billing.save')}</SubmitButton>
          </SaveBar>
        </form>
      )}
    </div>
  );
}
