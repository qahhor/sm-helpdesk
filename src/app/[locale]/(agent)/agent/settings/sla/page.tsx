import { getLocale, getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import { CLIENT_CATEGORIES, loadSlaConfig, type Priority } from '@/modules/hdr/api';
import { readPickup, readSalesSla, readTimings, readWaitGame, SALES_SLA_DEFAULT_MIN } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card, CardContent } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { Select } from '@/ui/components/select';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { Textarea } from '@/ui/components/textarea';
import { settingsNav } from '../sections';
import { type PolicyValues, saveCalendarAction, saveHolidaysAction, savePickupAction, saveSalesSlaAction, saveSlaCategoryAction } from './actions';
import { priorityText } from '@/ui/ticket-status';
import { SlaPoliciesForm } from './SlaPoliciesForm';
import { TimingsForm } from './TimingsForm';
import { WaitGameForm } from './WaitGameForm';

import { SubmitButton } from '@/ui/components/SubmitButton';
// "Сроки и рабочее время" (FR-SLA-01, FR-SLA-12, раздел 7.4): сроки по приоритету, режим отсчёта, график недели,
// праздники и особые дни текущего и следующего года (прошлые годы под раскрытием, только для чтения), срок второй
// линии, сроки напоминаний и автозакрытия. Новые значения действуют на новые расчёты (решение 0032). Третья очередь аудита удобства (план UX3, решение 0316): четыре
// приоритета одной формой с предпросмотром, часовой пояс списком, особые дни и названия, все сроки на одном экране.

const PRIORITIES: readonly Priority[] = ['p1', 'p2', 'p3', 'p4'];
/** Дни в привычном порядке: с понедельника. 0 воскресенье. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
const DONE = new Set(['calendar', 'holidays', 'pickup', 'sales', 'timings', 'category', 'waitGame']);
/** День недели пятница: предпросмотр по умолчанию показывает обращение пятницы 15:00, где сроки переходят выходные. */
const FRIDAY = 5;

/** Год и месяц по часовому поясу календаря. */
function localYearMonth(timeZone: string, now = new Date()): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric' }).formatToParts(now);
  return { year: Number(parts.find((p) => p.type === 'year')?.value), month: Number(parts.find((p) => p.type === 'month')?.value) };
}

/** Местные дата и время ближайшей пятницы 15:00 в поясе календаря, 'YYYY-MM-DDTHH:mm'. */
function nextFriday(timeZone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const today = new Date(`${parts}T00:00:00Z`);
  const shift = (FRIDAY - today.getUTCDay() + 7) % 7;
  return `${new Date(today.getTime() + shift * 86_400_000).toISOString().slice(0, 10)}T15:00`;
}

/** Часовые пояса для списка: Ташкент первым, текущий пояс календаря всегда в списке. */
function timeZones(current: string): string[] {
  const all = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return [...new Set(['Asia/Tashkent', current, ...all])];
}

/** Строки списка года: праздник "дата название", особый день "дата ЧЧ:ММ-ЧЧ:ММ название", по датам. */
function yearLines(calendar: { holidays: string[]; specialDays: Record<string, [string, string]>; dayNames: Record<string, string> }, year: number): string {
  const prefix = `${year}-`;
  const holidays = calendar.holidays.filter((date) => date.startsWith(prefix)).map((date) => [date, date] as const);
  const special = Object.entries(calendar.specialDays)
    .filter(([date]) => date.startsWith(prefix))
    .map(([date, [from, to]]) => [date, `${date} ${from}-${to}`] as const);
  return [...holidays, ...special]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, head]) => [head, calendar.dayNames[date]].filter(Boolean).join(' '))
    .join('\n');
}

/** Прошлые годы, у которых есть праздники или особые дни, от новых к старым (аудит 06.12.2026, С9). */
function pastYears(calendar: { holidays: string[]; specialDays: Record<string, [string, string]> }, year: number): number[] {
  const all = [...calendar.holidays, ...Object.keys(calendar.specialDays)].map((date) => Number(date.slice(0, 4)));
  return [...new Set(all.filter((y) => y < year))].sort((a, b) => b - a);
}

export default async function SlaSettingsPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string; line?: string }> }) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const locale = await getLocale();
  const { done, error, line: lineParam } = await searchParams;
  const config = await loadSlaConfig(staff.actor);
  const [pickup, timings, salesMinutes, waitGame] = await Promise.all([readPickup(staff), readTimings(staff), readSalesSla(staff), readWaitGame(staff)]);
  const nav = await settingsNav('sla');
  const { year, month } = localYearMonth(config.calendar.timeZone);
  const years = [year, year + 1];
  const past = pastYears(config.calendar, year);
  const holidaysOf = (y: number) => config.calendar.holidays.filter((date) => date.startsWith(`${y}-`));
  const nextYearMissing = month === 12 && holidaysOf(year + 1).length === 0;
  // Значения формы сроков: первый ответ часами и минутами (аудит удобства, С7).
  const policyValues = Object.fromEntries(
    PRIORITIES.map((priority) => {
      const policy = config.policies[priority];
      const values: PolicyValues = {
        hours: String(Math.floor(policy.firstResponseMinutes / 60)),
        minutes: String(policy.firstResponseMinutes % 60),
        resolution: String(policy.resolutionDays ?? policy.resolutionMinutes ?? ''),
        kind: policy.resolutionDays !== null ? 'days' : 'minutes',
        clock: policy.clock,
      };
      return [priority, values];
    }),
  ) as Record<Priority, PolicyValues>;

  return (
    <>
      <PageHeader
        title={t('settings.sla.title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: t('settings.sla.title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...nav}>
        {done && DONE.has(done) && <Alert tone="success">{t(`settings.sla.done.${done}`)}</Alert>}
        {error === 'holidaysLine' && <Alert tone="danger">{t('settings.sla.errors.holidaysLine', { line: Number(lineParam) || 1 })}</Alert>}
        {error === 'stale_session' && (
          <Alert tone="danger">
            {t('settings.sla.errors.stale_session')}{' '}
            <a href={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}/agent/settings/sla`)}`} className="font-semibold underline">
              {t('settings.sla.reauth')}
            </a>
          </Alert>
        )}
        {error && error !== 'holidaysLine' && error !== 'stale_session' && (
          <Alert tone="danger">{t(error === 'forbidden' ? 'settings.sla.errors.forbidden' : 'settings.sla.errors.invalid_input')}</Alert>
        )}
        {nextYearMissing && (
          <Alert tone="info">
            {t('settings.sla.holidaysMissing', { year: year + 1 })}{' '}
            <a href={`#holidays-${year + 1}`} className="font-semibold underline">{t('settings.sla.editHolidays')}</a>
          </Alert>
        )}
        <p className="text-secondary-foreground">{t('settings.sla.intro')}</p>
        {/* Фраза о новых расчётах вверху, до полей (аудит удобства, С7). */}
        <p className="text-sm text-secondary-foreground">{t('settings.sla.appliesToNew')}</p>

        <section aria-labelledby="sla-policies" className="flex flex-col gap-3">
          <h2 id="sla-policies" className="text-lg font-semibold">
            {t('settings.sla.policiesTitle')}
          </h2>
          <div className="grid grid-cols-2 gap-2 desktop:grid-cols-4">
            {PRIORITIES.map((priority) => {
              const policy = config.policies[priority];
              return (
                // Ссылка только на заголовке приоритета, растянута на карточку: имя ссылки совпадает с видимым текстом
                // (axe label-content-name-mismatch, приёмка KA), сроки остаются описанием.
                <div key={priority} className="relative min-w-0 rounded-card border border-border bg-card p-3 hover:bg-accent">
                  <a href={`#fr-${priority}`} aria-describedby={`summary-${priority}`} className="font-semibold underline after:absolute after:inset-0 focus-visible:outline-ring">{priorityText(priority)}</a>
                  <dl id={`summary-${priority}`} className="mt-2 grid gap-2 text-sm">
                    <div><dt className="text-xs text-secondary-foreground">{t('settings.sla.firstResponse')}</dt><dd>{t('settings.sla.summaryMinutes', { value: policy.firstResponseMinutes })}</dd></div>
                    <div><dt className="text-xs text-secondary-foreground">{t('settings.sla.resolution')}</dt><dd>{policy.resolutionDays !== null
                      ? t('settings.sla.summaryDays', { value: policy.resolutionDays })
                      : t('settings.sla.summaryMinutes', { value: policy.resolutionMinutes ?? 0 })}</dd></div>
                    <div><dt className="text-xs text-secondary-foreground">{t('settings.sla.clock')}</dt><dd>{t(policy.clock === 'business' ? 'settings.sla.clockBusiness' : 'settings.sla.clock24x7')}</dd></div>
                  </dl>
                </div>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm font-medium underline">
            <a href="#sla-categories">{t('settings.sla.categories.title')}</a>
            <a href="#sla-calendar">{t('settings.sla.calendarTitle')}</a>
            <a href="#sla-holidays">{t('settings.sla.holidaysTitle')}</a>
            <a href="#sla-pickup">{t('settings.sla.pickup.title')}</a>
            <a href="#sla-sales">{t('settings.sla.sales.title')}</a>
            <a href="#sla-timings">{t('settings.sla.timings.title')}</a>
            <a href="#sla-wait-game">{t('settings.sla.waitGame.title')}</a>
          </div>
          <SlaPoliciesForm
            defaults={policyValues}
            defaultCreatedAt={nextFriday(config.calendar.timeZone)}
            locale={locale as Locale}
            reauthHref={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}/agent/settings/sla`)}`}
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
              unsaved: t('settings.sla.unsaved'),
              reauth: t('settings.sla.reauth'),
              previewTitle: t('settings.sla.preview.title'),
              previewIntro: t('settings.sla.preview.intro'),
              createdAt: t('settings.sla.preview.createdAt'),
              previewPriority: t('settings.sla.preview.priority'),
              previewFirst: t('settings.sla.preview.first'),
              previewResolution: t('settings.sla.preview.resolution'),
              previewOrder: t('settings.sla.preview.order'),
              previewUnavailable: t('settings.sla.preview.unavailable'),
              priorities: { p1: priorityText('p1'), p2: priorityText('p2'), p3: priorityText('p3'), p4: priorityText('p4') },
            }}
          />
          <p className="text-sm text-secondary-foreground">{t('settings.sla.firstResponseHint')}</p>
        </section>

        {/* Сроки по категории клиента (план SQ1, решение 0424): пустые поля приоритета значат общий срок. */}
        <section aria-labelledby="sla-categories" className="flex flex-col gap-3" data-block="sla-categories">
          <h2 id="sla-categories" className="text-lg font-semibold">
            {t('settings.sla.categories.title')}
          </h2>
          <p className="text-sm text-secondary-foreground">{t('settings.sla.categories.hint')}</p>
          {CLIENT_CATEGORIES.map((category) => {
            const targets = config.categories?.[category] ?? {};
            return (
              <Card key={category} data-sla-category={category}>
                <CardContent className="pt-4">
                  <form action={saveSlaCategoryAction} className="flex flex-col gap-3" aria-labelledby={`sla-category-${category}`}>
                    <input type="hidden" name="category" value={category} />
                    <h3 id={`sla-category-${category}`} className="font-semibold">
                      {t('settings.sla.categories.category', { category })}
                    </h3>
                    <div className="grid gap-3 desktop:grid-cols-2">
                      {PRIORITIES.map((priority) => {
                        const target = targets[priority];
                        const base = config.policies[priority];
                        const id = `sla-${category}-${priority}`;
                        return (
                          <fieldset key={priority} className="flex flex-col gap-2 rounded-card border border-border p-3">
                            <legend className="px-1 text-sm font-semibold">{priorityText(priority)}</legend>
                            <div className="flex flex-wrap items-end gap-2">
                              <div className="flex flex-col gap-1">
                                <Label htmlFor={`${id}-first`}>{t('settings.sla.categories.first')}</Label>
                                <Input id={`${id}-first`} name={`${priority}.first`} inputMode="numeric" className="w-28" defaultValue={target ? String(target.firstResponseMinutes) : ''} placeholder={String(base.firstResponseMinutes)} />
                              </div>
                              <div className="flex flex-col gap-1">
                                <Label htmlFor={`${id}-resolution`}>{t('settings.sla.resolution')}</Label>
                                <Input
                                  id={`${id}-resolution`}
                                  name={`${priority}.resolution`}
                                  inputMode="numeric"
                                  className="w-28"
                                  defaultValue={target ? String(target.resolutionDays ?? target.resolutionMinutes ?? '') : ''}
                                  placeholder={String(base.resolutionDays ?? base.resolutionMinutes ?? '')}
                                />
                              </div>
                              <div className="flex flex-col gap-1">
                                <Label htmlFor={`${id}-kind`}>{t('settings.sla.categories.unit')}</Label>
                                <Select id={`${id}-kind`} name={`${priority}.kind`} defaultValue={(target ? target.resolutionDays !== null : base.resolutionDays !== null) ? 'days' : 'minutes'}>
                                  <option value="minutes">{t('settings.sla.minutes')}</option>
                                  <option value="days">{t('settings.sla.days')}</option>
                                </Select>
                              </div>
                            </div>
                            <p className="text-xs text-secondary-foreground">{target ? t('settings.sla.categories.own') : t('settings.sla.categories.inherits')}</p>
                          </fieldset>
                        );
                      })}
                    </div>
                    <SubmitButton className="self-start" variant="secondary">
                      {t('settings.sla.categories.save', { category })}
                    </SubmitButton>
                  </form>
                </CardContent>
              </Card>
            );
          })}
        </section>

        <section aria-labelledby="sla-calendar" className="flex flex-col gap-3">
          <h2 id="sla-calendar" className="text-lg font-semibold">
            {t('settings.sla.calendarTitle')}
          </h2>
          <Card>
            <CardContent className="pt-6">
              <form action={saveCalendarAction} className="flex flex-col gap-4">
                <div className="flex max-w-sm flex-col gap-1">
                  <Label htmlFor="field-timeZone">{t('settings.sla.timeZone')}</Label>
                  {/* Часовой пояс списком (аудит удобства, С7): свободный текст давал опечатки. */}
                  <Select id="field-timeZone" name="timeZone" required defaultValue={config.calendar.timeZone}>
                    {timeZones(config.calendar.timeZone).map((zone) => (
                      <option key={zone} value={zone}>
                        {zone}
                      </option>
                    ))}
                  </Select>
                </div>
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-1 text-sm font-medium">{t('settings.sla.week')}</legend>
                  {WEEK_ORDER.map((day) => {
                    const hours = config.calendar.week[day];
                    return (
                      <div key={day} className="grid grid-cols-2 items-center gap-2 tablet:grid-cols-3">
                        <label className="col-span-2 flex items-center gap-2 text-sm tablet:col-span-1">
                          <input type="checkbox" name={`on${day}`} defaultChecked={hours !== null} className="size-4 accent-primary" />
                          {t(`settings.sla.days7.${day}`)}
                        </label>
                        <Input type="time" name={`from${day}`} defaultValue={hours?.[0] ?? '08:00'} aria-label={t('settings.sla.from', { day: t(`settings.sla.days7.${day}`) })} />
                        <Input type="time" name={`to${day}`} defaultValue={hours?.[1] ?? '20:00'} aria-label={t('settings.sla.to', { day: t(`settings.sla.days7.${day}`) })} />
                      </div>
                    );
                  })}
                </fieldset>
                <SubmitButton variant="secondary" className="self-start">
                  {t('settings.sla.saveCalendar')}
                </SubmitButton>
              </form>
            </CardContent>
          </Card>
        </section>

        <section aria-labelledby="sla-holidays" className="flex flex-col gap-3">
          <h2 id="sla-holidays" className="text-lg font-semibold">
            {t('settings.sla.holidaysTitle')}
          </h2>
          {years.map((y) => (
            <Card key={y}>
              <CardContent className="pt-6">
                <form action={saveHolidaysAction} className="flex flex-col gap-2">
                  <input type="hidden" name="year" value={y} />
                  <Label htmlFor={`holidays-${y}`}>{t('settings.sla.holidaysYear', { year: y })}</Label>
                  <Textarea id={`holidays-${y}`} name="dates" data-year={y} rows={5} defaultValue={yearLines(config.calendar, y)} aria-describedby={`holidays-${y}-hint`} />
                  <p id={`holidays-${y}-hint`} className="text-sm text-secondary-foreground">
                    {t('settings.sla.holidaysHint')}
                  </p>
                  <SubmitButton variant="secondary" className="self-start">
                    {t('settings.sla.saveHolidays', { year: y })}
                  </SubmitButton>
                </form>
              </CardContent>
            </Card>
          ))}
          {/* Прошлые годы только для чтения (аудит 06.12.2026, С9; решение 0320): даты с названиями, без формы. */}
          {past.length > 0 && (
            <details data-past-years="" className="rounded-card border border-border bg-card p-4">
              <summary className="cursor-pointer font-semibold">{t('settings.sla.pastYears')}</summary>
              <div className="mt-3 flex flex-col gap-4">
                {past.map((y) => (
                  <section key={y} aria-labelledby={`holidays-past-${y}`} data-past-year={y} className="flex flex-col gap-1">
                    <h3 id={`holidays-past-${y}`} className="text-sm font-semibold">
                      {t('settings.sla.holidaysYear', { year: y })}
                    </h3>
                    <ul className="flex flex-col gap-1 text-sm">
                      {yearLines(config.calendar, y)
                        .split('\n')
                        .map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                    </ul>
                  </section>
                ))}
              </div>
            </details>
          )}
        </section>
        <section aria-labelledby="sla-pickup" className="flex flex-col gap-3">
          <h2 id="sla-pickup" className="text-lg font-semibold">
            {t('settings.sla.pickup.title')}
          </h2>
          <p className="text-secondary-foreground">{t('settings.sla.pickup.intro')}</p>
          <Card>
            <CardContent className="pt-6">
              <form action={savePickupAction} className="flex flex-col gap-3">
                <div className="grid gap-3 tablet:grid-cols-4">
                  {PRIORITIES.map((priority) => (
                    <div key={priority} className="flex flex-col gap-1">
                      <Label htmlFor={`pickup-${priority}`}>{t('settings.sla.pickup.field', { priority: priorityText(priority) })}</Label>
                      <Input
                        id={`pickup-${priority}`}
                        name={priority}
                        type="number"
                        min={1}
                        max={100000}
                        defaultValue={pickup[priority] ?? ''}
                        aria-describedby={`pickup-${priority}-hint`}
                      />
                      <p id={`pickup-${priority}-hint`} className="text-sm text-secondary-foreground">
                        {t('settings.sla.pickup.hint', { minutes: config.policies[priority].firstResponseMinutes })}
                      </p>
                    </div>
                  ))}
                </div>
                <SubmitButton className="self-start">
                  {t('settings.sla.savePickup')}
                </SubmitButton>
              </form>
            </CardContent>
          </Card>
        </section>
        <section aria-labelledby="sla-sales" className="flex flex-col gap-3">
          <h2 id="sla-sales" className="text-lg font-semibold">
            {t('settings.sla.sales.title')}
          </h2>
          <p className="text-secondary-foreground">{t('settings.sla.sales.intro')}</p>
          <Card>
            <CardContent className="pt-6">
              <form action={saveSalesSlaAction} className="flex flex-col gap-3">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="sla-sales-minutes">{t('settings.sla.sales.field')}</Label>
                  <Input id="sla-sales-minutes" name="minutes" type="number" min={1} max={480} required defaultValue={salesMinutes} className="max-w-32" aria-describedby="sla-sales-hint" />
                  <p id="sla-sales-hint" className="text-sm text-secondary-foreground">
                    {t('settings.sla.sales.hint', { minutes: SALES_SLA_DEFAULT_MIN })}
                  </p>
                </div>
                <SubmitButton className="self-start">{t('settings.sla.sales.save')}</SubmitButton>
              </form>
            </CardContent>
          </Card>
        </section>
        <TimingsForm timings={timings} />
        <WaitGameForm value={waitGame} />
      </SettingsLayout>
    </>
  );
}
