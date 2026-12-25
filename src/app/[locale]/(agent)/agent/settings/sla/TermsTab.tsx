import { Clock3 } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import { CLIENT_CATEGORIES, type SlaConfig, type SlaPolicy, type SlaTarget } from '@/modules/hdr/api';
import { SLA_TARGET_MIN } from '@/modules/hdt/api';
import type { SlaTargets } from '@/modules/hdt/api/sla-settings';
import { Card } from '@/ui/components/card';
import { PriorityBadge } from '@/ui/components/PriorityBadge';
import { saveBarLabels } from '@/ui/components/save-bar-labels';
import { SectionTitle } from '@/ui/components/typography';
import { priorityText } from '@/ui/ticket-status';
import type { CategoryValues, PolicyValues, TargetValues } from './actions';
import { CategoryForm } from './CategoryForm';
import { hoursAndMinutes, PRIORITIES, type PriorityKey, type SlaUi } from './editor';
import { SlaPoliciesForm } from './SlaPoliciesForm';

// Вкладка "Сроки": сводка, общие сроки с целями и проверкой, сроки категорий клиента.

/** День недели пятница: проверка по умолчанию показывает обращение пятницы 15:00, где сроки переходят выходные. */
const FRIDAY = 5;

/** Местные дата и время ближайшей пятницы 15:00 в поясе календаря, 'YYYY-MM-DDTHH:mm'. */
function nextFriday(timeZone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const today = new Date(`${parts}T00:00:00Z`);
  const shift = (FRIDAY - today.getUTCDay() + 7) % 7;
  return `${new Date(today.getTime() + shift * 86_400_000).toISOString().slice(0, 10)}T15:00`;
}

const targetValues = (target: SlaTarget | SlaPolicy): TargetValues => ({
  ...hoursAndMinutes(target.firstResponseMinutes),
  resolution: String(target.resolutionDays ?? target.resolutionMinutes ?? ''),
  kind: target.resolutionDays !== null ? 'days' : 'minutes',
});
const byPriority = <T,>(value: (priority: PriorityKey) => T) => Object.fromEntries(PRIORITIES.map((priority) => [priority, value(priority)])) as Record<PriorityKey, T>;

export async function TermsTab({ config, targets, locale, reauthHref }: { config: SlaConfig; targets: SlaTargets; locale: Locale; reauthHref: string }) {
  const t = await getTranslations('agent');
  const ui = t.raw('settings.sla.ui') as SlaUi;
  const base: CategoryValues = byPriority((priority) => targetValues(config.policies[priority]));
  const policyValues: Record<PriorityKey, PolicyValues> = byPriority((priority) => ({ ...base[priority], clock: config.policies[priority].clock }));
  const categoryName = (category: string) => t('settings.sla.categories.category', { category });
  return (
    <>
      <section aria-labelledby="sla-policies" className="@container flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionTitle className="scroll-mt-20" id="sla-policies">{t('settings.sla.policiesTitle')}</SectionTitle>
          <span className="flex flex-wrap items-center gap-2 text-caption text-secondary-foreground">
            {ui.saved}<span aria-hidden>·</span>{config.calendar.timeZone}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2 @3xl:grid-cols-4">
          {PRIORITIES.map((priority) => {
            const policy = config.policies[priority];
            return (
              <Card key={priority} className="relative min-w-0 space-y-2 p-3 hover:bg-card-soft focus-within:ring-2 focus-within:ring-ring">
                <a href={'#fr-' + priority} aria-describedby={'summary-' + priority} className="inline-flex after:absolute after:inset-0">
                  <PriorityBadge priority={priority} />
                </a>
                <dl id={'summary-' + priority} className="grid gap-1 text-caption @4xl:grid-cols-2">
                  <div><dt className="text-secondary-foreground">{t('settings.sla.firstResponse')}</dt>
                    <dd className="text-sm font-semibold tabular-nums @md:text-base">{t('settings.sla.summaryMinutes', { value: policy.firstResponseMinutes })}</dd>
                  </div>
                  <div><dt className="text-secondary-foreground">{t('settings.sla.resolution')}</dt>
                    <dd className="text-sm font-semibold tabular-nums @md:text-base">{policy.resolutionDays !== null
                      ? t('settings.sla.summaryDays', { value: policy.resolutionDays })
                      : t('settings.sla.summaryMinutes', { value: policy.resolutionMinutes ?? 0 })}</dd>
                  </div>
                  <div className="col-span-full mt-1 border-t border-border pt-2 text-secondary-foreground">
                    <dt className="sr-only">{t('settings.sla.clock')}</dt>
                    <dd className="flex items-center gap-1"><Clock3 aria-hidden className="size-3 shrink-0" />{t(policy.clock === 'business' ? 'settings.sla.clockBusiness' : 'settings.sla.clock24x7')}</dd>
                  </div>
                </dl>
              </Card>
            );
          })}
        </div>
        <p className="text-sm text-secondary-foreground">{t('settings.sla.appliesToNew')}</p>
        <SlaPoliciesForm
          ui={ui}
          timeZone={config.calendar.timeZone}
          defaults={policyValues}
          targets={{ firstResponse: String(targets.firstResponse), resolution: String(targets.resolution) }}
          targetMin={SLA_TARGET_MIN}
          defaultCreatedAt={nextFriday(config.calendar.timeZone)}
          locale={locale}
          reauthHref={reauthHref}
          bar={await saveBarLabels()}
          labels={{
            form: t('settings.sla.policiesForm'),
            firstResponse: t('settings.sla.firstResponse'),
            hours: t('settings.sla.hours'),
            minutes: t('settings.sla.minutesShort'),
            hoursOf: t.raw('settings.sla.hoursOf') as string,
            minutesOf: t.raw('settings.sla.minutesOf') as string,
            resolution: t('settings.sla.resolution'),
            resolutionOf: t.raw('settings.sla.resolutionOf') as string,
            resolutionKindOf: t.raw('settings.sla.resolutionKindOf') as string,
            unitMinutes: t('settings.sla.minutes'),
            unitDays: t('settings.sla.days'),
            clock: t('settings.sla.clock'),
            clockBusiness: t('settings.sla.clockBusiness'),
            clock24x7: t('settings.sla.clock24x7'),
            save: t('settings.sla.savePolicies'),
            saved: t('settings.sla.done.policy'),
            reauth: t('settings.sla.reauth'),
            previewTitle: t('settings.sla.preview.title'),
            createdAt: t('settings.sla.preview.createdAt'),
            previewFirst: t('settings.sla.preview.first'),
            previewResolution: t('settings.sla.preview.resolution'),
            previewOrder: t('settings.sla.preview.order'),
            previewUnavailable: t('settings.sla.preview.unavailable'),
            priorities: { p1: priorityText('p1'), p2: priorityText('p2'), p3: priorityText('p3'), p4: priorityText('p4') },
            targetsTitle: t('settings.sla.targets.title'),
            targetsText: t('settings.sla.targets.text', { min: SLA_TARGET_MIN }),
            targetFirst: t('settings.sla.targets.first'),
            targetResolution: t('settings.sla.targets.resolution'),
            previewCategory: t('settings.sla.preview.category'),
            previewCommon: t('settings.sla.preview.common'),
            categories: CLIENT_CATEGORIES.map((category) => ({ value: category, label: categoryName(category) })),
          }}
        />
        <p className="text-sm text-secondary-foreground">{t('settings.sla.firstResponseHint')}</p>
      </section>
      <section aria-labelledby="sla-categories" className="flex flex-col gap-3" data-block="sla-categories">
        <SectionTitle className="scroll-mt-20" id="sla-categories">{t('settings.sla.categories.title')}</SectionTitle>
        <p className="text-sm text-secondary-foreground">{ui.categoryHint}</p>
        {CLIENT_CATEGORIES.map((category) => {
          const own = config.categories?.[category] ?? {};
          return (
            <CategoryForm
              key={category}
              category={category}
              own={Object.keys(own).length}
              base={base}
              defaults={byPriority((priority) => {
                const target = own[priority];
                return target ? targetValues(target) : { hours: '', minutes: '', resolution: '', kind: base[priority].kind };
              })}
              reauthHref={reauthHref}
              labels={{
                title: categoryName(category), count: ui.overrides, firstResponse: t('settings.sla.firstResponse'),
                hours: t('settings.sla.hours'), minutes: t('settings.sla.minutesShort'), hoursOf: t.raw('settings.sla.hoursOf') as string, minutesOf: t.raw('settings.sla.minutesOf') as string,
                resolution: t('settings.sla.resolution'), resolutionOf: t.raw('settings.sla.resolutionOf') as string, unitOf: t.raw('settings.sla.resolutionKindOf') as string,
                unitMinutes: t('settings.sla.minutes'), unitDays: t('settings.sla.days'),
                own: t('settings.sla.categories.own'), inherits: t('settings.sla.categories.inherits'), save: t('settings.sla.categories.save', { category }), saved: t('settings.sla.done.category'), reauth: t('settings.sla.reauth'),
              }}
            />
          );
        })}
      </section>
    </>
  );
}
