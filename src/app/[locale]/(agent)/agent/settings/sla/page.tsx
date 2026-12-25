import { getLocale, getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import { firstParam } from '@/lib/search-params';
import { loadSlaConfig } from '@/modules/hdr/api';
import { readTimings } from '@/modules/hdt/api';
import { slaTargets } from '@/modules/hdt/api/sla-settings';
import { readLineTimings, readSoonNotice } from '@/modules/hdt/api/timings';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { PageHeader } from '@/ui/components/PageHeader';
import { saveBarLabels } from '@/ui/components/save-bar-labels';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { Tabs } from '@/ui/components/Tabs';
import { settingsNav } from '../sections';
import { saveLineTimingsAction, saveTimingsAction } from './actions';
import { CalendarTab } from './CalendarTab';
import { lineSections, reminderSections } from './numbers';
import { NumbersForm } from './NumbersForm';
import { SLA_TABS, slaHref, slaTabOf } from './tabs';
import { TermsTab } from './TermsTab';

// "Сроки и рабочее время" (FR-SLA-01, FR-SLA-12, раздел 7.4): четыре вкладки с адресом (план HDR2, 1.1). Сроки и цели,
// рабочее время с праздниками, сроки линий и каналов, напоминания. Новые значения действуют на новые расчёты (решение
// 0032), открытые обращения после правки графика пересчитывает кнопка (решение 0662).

const DONE = new Set(['calendar', 'holidays']);

/** Год и месяц по часовому поясу календаря. */
function localYearMonth(timeZone: string, now = new Date()): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric' }).formatToParts(now);
  return { year: Number(parts.find((p) => p.type === 'year')?.value), month: Number(parts.find((p) => p.type === 'month')?.value) };
}

export default async function SlaSettingsPage({ searchParams }: PageProps<'/[locale]/agent/settings/sla'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const [query, t, locale, nav, config] = await Promise.all([searchParams, getTranslations('agent'), getLocale() as Promise<Locale>, settingsNav('sla'), loadSlaConfig(staff.actor)]);
  const s = (key: string) => t(`settings.sla.${key}` as never);
  const tab = slaTabOf(firstParam(query.tab));
  const done = firstParam(query.done);
  const { year, month } = localYearMonth(config.calendar.timeZone);
  const nextYearMissing = month === 12 && !config.calendar.holidays.some((date) => date.startsWith(`${year + 1}-`));
  const reauthHref = `/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}${slaHref(tab)}`)}`;
  const formLabels = { save: s('save'), saved: s('numbers.saved'), reauth: s('reauth') };

  return (
    <>
      <PageHeader
        title={s('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: s('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...nav}>
        {done && DONE.has(done) && (
          <FocusNotice trigger={done} dropParams={['done']}>
            <Alert tone="success">
              {s(`done.${done}`)}
              <a href="#sla-recalc" className="ms-2 font-semibold underline">{s('recalc.link')}</a>
            </Alert>
          </FocusNotice>
        )}
        {nextYearMissing && (
          <Alert tone="info">
            {t('settings.sla.holidaysMissing', { year: year + 1 })}{' '}
            <a href={`/${locale}${slaHref('calendar')}#holidays-${year + 1}`} className="font-semibold underline">{s('editHolidays')}</a>
          </Alert>
        )}
        <Tabs label={s('tabs.label')} current={tab} items={SLA_TABS.map((key) => ({ key, href: slaHref(key), label: s(`tabs.${key}`) }))} />
        {tab === 'terms' && <TermsTab config={config} targets={await slaTargets()} locale={locale} reauthHref={reauthHref} />}
        {tab === 'calendar' && <CalendarTab config={config} year={year} locale={locale} reauthHref={reauthHref} />}
        {tab === 'lines' && (
          <NumbersForm action={saveLineTimingsAction} sections={await lineSections(await readLineTimings(staff), config)} labels={{ ...formLabels, form: s('tabs.lines') }} bar={await saveBarLabels()} reauthHref={reauthHref} />
        )}
        {tab === 'reminders' && (
          <NumbersForm action={saveTimingsAction} sections={await reminderSections(await readTimings(staff), await readSoonNotice(staff))} labels={{ ...formLabels, form: s('tabs.reminders') }} bar={await saveBarLabels()} reauthHref={reauthHref} />
        )}
      </SettingsLayout>
    </>
  );
}
