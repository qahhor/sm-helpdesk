import { localizedTitle } from '@/i18n/page-metadata';
import { randomUUID } from 'node:crypto';
import { getLocale, getTranslations } from 'next-intl/server';
import { assistantAnswersFirst } from '@/modules/hda/api/eligibility';
import { listActiveModules } from '@/modules/hdr/api';
import { ALLOWED_FILE_EXTENSIONS, IMPACTS, MAX_FILES_PER_MESSAGE, parseNumber, TICKET_TYPES, VISIBILITIES } from '@/modules/hdt/api';
import { requireClientActor } from '@/modules/hdu/api';
import { activeAnnouncements } from '@/modules/hdp/api/announcements';
import { isLocale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { Alert } from '@/ui/components/alert';
import { ticketQuestion } from '@/ui/kb/search-client';
import { acceptOf } from '../status';
import { NewTicketForm } from './NewTicketForm';
import { formatTicketRef } from '@/lib/ticket-ref';
import { PageTitle } from '@/ui/components/typography';
import { ArrowLeft, Clock3, Lightbulb, SendHorizontal } from 'lucide-react';
import { offHoursText, supportHoursText } from '../../expect-view';

export const generateMetadata = localizedTitle('client.tickets.new.title');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Новое обращение (ТЗ 8.3): описание, подсказка решений, затем поля. Сессию формы для исходов подсказки выдаёт сервер
// (план M5, решение 12); со страницы решения после "Не помогло" она возвращается в адресе (?s=, open=1, FR-SOL-11).
// Из поиска по справке без ответа форма приходит с вопросом читателя (?q=, до 500 знаков; веха K4, SK4, шаг 4): он
// становится описанием, если в браузере нет черновика этой формы.
export default async function NewTicketPage({ searchParams }: { searchParams: Promise<{ related?: string; s?: string; open?: string; error?: string; q?: string | string[] }> }) {
  const client = await requireClientActor();
  const [locale, search] = await Promise.all([getLocale(), searchParams]);
  const related = parseNumber(String(search.related ?? ''));
  const sessionId = search.s && UUID.test(search.s) ? search.s.toLowerCase() : randomUUID();
  // Независимые чтения параллельно (аудит удобства 06.12.2026, П9; решение 0319).
  const [t, ti, tez, tp, ta, modules, announcements, aiFirst, offHours, hours] = await Promise.all([
    getTranslations('client.tickets'),
    getTranslations('client.ideas'),
    getTranslations('client.tez'),
    getTranslations('client.problems'),
    getTranslations('client.announcements'),
    listActiveModules(client.actor, locale),
    // Объявления модуля над формой при выбранном модуле (решение 24): форма показывает те, чей модуль выбран.
    activeAnnouncements(client.actor, { locale: isLocale(locale) ? locale : 'ru', surface: 'portal' }).catch(() => []),
    // Подпись помощника (FR-AI-19): только если помощник действительно ответит первым.
    assistantAnswersFirst(client),
    // Под формой "чего ждать" (UX-C-04): вне рабочего времени когда ответит сотрудник, иначе часы работы из
    // календаря сроков (UX6, К12), а не вписанные в перевод.
    offHoursText(client),
    supportHoursText(client),
  ]);
  const moduleAnnouncements = announcements.filter((a) => a.audience === 'module' && a.moduleId);
  return (
    <section aria-labelledby="new-ticket-title" data-wide="" data-new-ticket-card="" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <div className="flex items-center gap-2">
          <Link href="/tickets" aria-label={t('new.back')} title={t('new.back')} className="inline-flex size-control shrink-0 items-center justify-center rounded-control bg-card text-secondary-foreground shadow-hairline hover:text-link focus-visible:ring-2 focus-visible:ring-ring">
            <ArrowLeft aria-hidden className="size-5" />
          </Link>
          <PageTitle id="new-ticket-title">{t('new.title')}</PageTitle>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 text-sm">
          <span className="hidden text-muted-foreground laptop:inline">{ti('ticketLink')}</span>
          <Link href="/ideas/new" className="inline-flex min-h-control items-center gap-1 font-medium text-link underline-offset-2 hover:underline">
            <Lightbulb aria-hidden className="size-4" />
            {ti('ticketLinkAction')}
          </Link>
        </div>
      </div>
      {aiFirst && (
        <p className="text-sm text-secondary-foreground" data-testid="tez-form-hint">
          {tez('formHint')}
        </p>
      )}
      {search.error && <Alert tone="danger">{t.has(`errors.${search.error}`) ? t(`errors.${search.error}`) : t('errors.invalid_input')}</Alert>}
      <NewTicketForm
        clockIcon={<Clock3 aria-hidden className="size-5 shrink-0 text-link" />}
        sendIcon={<SendHorizontal aria-hidden className="size-4 shrink-0" />}
        userId={client.actor.userId}
        announcements={moduleAnnouncements.map((a) => ({ id: a.announcementId, moduleId: a.moduleId!, kind: a.kind, kindLabel: ta(`kinds.${a.kind}`), title: a.title, body: a.body }))}
        sessionId={sessionId}
        initialOpen={search.open === '1'}
        question={ticketQuestion(search.q)}
        relatedNumber={related}
        modules={modules.map((m) => ({ value: m.moduleId, label: m.name }))}
        moduleCodes={Object.fromEntries(modules.map((m) => [m.moduleId, m.code]))}
        types={TICKET_TYPES.map((value) => ({ value, label: t(`types.${value}`) }))}
        impacts={IMPACTS.map((value) => ({ value, label: t(`impacts.${value}`), hint: t(`impactHints.${value}`) }))}
        visibilities={VISIBILITIES.map((value) => ({ value, label: t(`visibilities.${value}`) }))}
        accept={acceptOf(ALLOWED_FILE_EXTENSIONS)}
        maxFiles={MAX_FILES_PER_MESSAGE}
        labels={{
          description: t('new.description'),
          descriptionHint: t('new.descriptionHint'),
          subject: t('new.subject'),
          subjectHint: t('new.subjectHint'),
          type: t('new.type'),
          module: t('new.module'),
          moduleNone: t('new.moduleNone'),
          moduleSearch: t('new.moduleSearch'),
          moduleRecent: t('new.moduleRecent'),
          moduleAll: t('new.moduleAll'),
          impact: t('new.impact'),
          visibility: t('new.visibility'),
          visibilityHint: t('new.visibilityHint'),
          related: related ? t('new.related', { number: formatTicketRef(related) }) : '',
          fromWidget: t('new.fromWidget'),
          hours: offHours ?? hours ?? '',
          submit: t('new.submit'),
          sending: t('new.sending'),
          privateHint: t('new.privateHint'),
          problem: {
            heading: tp('heading'),
            status: tp.raw('status') as string,
            statuses: Object.fromEntries((['investigating', 'cause_found', 'fixing', 'fixed'] as const).map((s) => [s, tp(`statuses.${s}`)])),
            workaround: tp('workaround'),
            open: tp('openWorkaround'),
            affected: tp('affected'),
            affectedHint: tp('affectedHint'),
          },
          suggest: { title: t('new.suggest.title'), exact: t('new.suggest.exact'), notHelped: t('new.suggest.notHelped'), sendAnyway: t('new.suggest.sendAnyway') },
          busy: t('files.busy'),
          errors: Object.fromEntries(
            ['description', 'impact', 'invalid_input','rate_limited', 'too_many_files', 'file_not_allowed', 'file_too_large', 'file_unavailable', 'upload'].map((code) => [code, t(`errors.${code}`)]),
          ),
          files: {
            add: t('files.add'),
            hint: t('files.hint'),
            remove: t.raw('files.remove') as string,
            uploading: t.raw('files.uploading') as string,
            ready: t('files.ready'),
            failed: t('files.failed'),
            errors: Object.fromEntries(['too_many_files', 'file_not_allowed', 'file_too_large', 'rate_limited', 'upload'].map((code) => [code, t(`errors.${code}`)])),
          },
        }}
      />
    </section>
  );
}
