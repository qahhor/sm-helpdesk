import { getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import type { SlaConfig } from '@/modules/hdr/api';
import { Card, CardContent } from '@/ui/components/card';
import { SectionTitle } from '@/ui/components/typography';
import type { SlaUi } from './editor';
import { HolidaysForm } from './HolidaysForm';
import { SlaRecalc } from './SlaRecalc';
import { WeekEditor } from './WeekEditor';

// Вкладка "Рабочее время": график недели, праздники и особые дни двух лет, прошлые годы, пересчёт открытых обращений.

/** Дни в привычном порядке: с понедельника. 0 воскресенье. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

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

export async function CalendarTab({ config, year, locale, reauthHref }: { config: SlaConfig; year: number; locale: Locale; reauthHref: string }) {
  const t = await getTranslations('agent');
  const ui = t.raw('settings.sla.ui') as SlaUi;
  const years = [year, year + 1];
  const past = pastYears(config.calendar, year);
  return (
    <>
      <section aria-labelledby="sla-calendar" className="flex flex-col gap-3">
        <SectionTitle className="scroll-mt-20" id="sla-calendar">
          {t('settings.sla.calendarTitle')}
        </SectionTitle>
        <WeekEditor key={JSON.stringify([config.calendar.week, config.calendar.timeZone])} week={config.calendar.week} timeZone={config.calendar.timeZone}
          zones={timeZones(config.calendar.timeZone)} ui={ui} reauthHref={reauthHref} labels={{
            reauth: t('settings.sla.reauth'),
            zone: t('settings.sla.timeZone'), title: t('settings.sla.week'), save: t('settings.sla.saveCalendar'),
            hours: t('settings.sla.hours'), minutes: t('settings.sla.minutesShort'),
            days: Object.fromEntries(WEEK_ORDER.map((n) => {
              const day = t(`settings.sla.days7.${n}`);
              return [n, { day, from: t('settings.sla.from', { day }), to: t('settings.sla.to', { day }) }];
            })),
          }} />
      </section>

      <section aria-labelledby="sla-holidays" className="flex flex-col gap-3">
        <SectionTitle className="scroll-mt-20" id="sla-holidays">
          {t('settings.sla.holidaysTitle')}
        </SectionTitle>
        <div className="@container grid min-w-0 gap-3">
        <div className="grid min-w-0 gap-3 @5xl:grid-cols-2">
        {years.map((y) => (
          <Card key={y} className="min-w-0">
            <CardContent className="pt-4">
              <HolidaysForm
                key={yearLines(config.calendar, y)}
                year={y} ui={ui} locale={locale}
                defaultText={yearLines(config.calendar, y)}
                labels={{ field: t('settings.sla.holidaysYear', { year: y }), hint: t('settings.sla.holidaysHint'), submit: t('settings.sla.saveHolidays', { year: y }), reauth: t('settings.sla.reauth') }}
                reauthHref={reauthHref}
              />
            </CardContent>
          </Card>
        ))}
        </div>
        </div>
        {/* Прошлые годы только для чтения (аудит 06.12.2026, С9; решение 0320): даты с названиями, без формы. */}
        {past.length > 0 && (
          <details data-past-years="" className="rounded-card border border-border bg-card p-4">
            <summary className="cursor-pointer font-semibold">{t('settings.sla.pastYears')}</summary>
            <div className="mt-3 flex flex-col gap-4">
              {past.map((y) => (
                <section key={y} aria-labelledby={`holidays-past-${y}`} data-past-year={y} className="flex flex-col gap-1">
                  <SectionTitle as="h3" size="sub" id={`holidays-past-${y}`}>
                    {t('settings.sla.holidaysYear', { year: y })}
                  </SectionTitle>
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
      <section aria-labelledby="sla-recalc" className="flex flex-col gap-3">
        <SectionTitle className="scroll-mt-20" id="sla-recalc">
          {t('settings.sla.recalc.title')}
        </SectionTitle>
        <SlaRecalc
          reauthHref={reauthHref}
          labels={{ text: t('settings.sla.recalc.text'), check: t('settings.sla.recalc.check'), checking: t('settings.sla.recalc.checking'), run: t('settings.sla.recalc.run'), confirm: t('settings.sla.recalc.confirm'), cancel: t('settings.sla.ui.cancel'), close: t('settings.sla.recalc.close'), reauth: t('settings.sla.reauth') }}
        />
      </section>
    </>
  );
}
