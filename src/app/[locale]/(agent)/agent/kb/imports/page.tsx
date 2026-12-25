import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { isLocale, LOCALES } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { getKbImport, kbImportSpaces, listKbImports } from '@/modules/hdk/api/imports';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { isHdkError } from '@/modules/hdk/api/errors';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionNav } from '@/ui/components/SectionNav';
import { kbSectionNav } from '../section-nav';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { spaceName } from '../spaces/names';
import { ImportForm } from './ImportForm';
import { RefreshWhilePending } from '@/ui/components/RefreshWhilePending';
import { EmptyState } from '@/ui/components/EmptyState';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('agent.kb.imports.title');

const tone = { queued: 'gray', running: 'blue', completed: 'green', partial: 'orange', failed: 'danger', created: 'green', skipped: 'orange' } as const;

export default async function KbImportsPage({ searchParams }: { searchParams: Promise<{ run?: string; error?: string; space?: string; section?: string }> }) {
  const staff = await requireStaffActor();
  const [spaces, tree, { run, error, space: wanted, section }] = await Promise.all([kbImportSpaces(staff), visibleSections(staff), searchParams]);
  if (!spaces.length) notFound();
  const selectedReport = run ? getKbImport(staff, run).catch((cause: unknown) => {
    if (isHdkError(cause)) notFound();
    throw cause;
  }) : null;
  const [t, a, kb, dates, place, runs, report] = await Promise.all([
    getTranslations('agent.kb.imports'),
    getTranslations('agent'),
    getTranslations('agent.kb.list'),
    getDates(),
    getLocale(),
    listKbImports(staff),
    selectedReport,
  ]);
  const locale = isLocale(place) ? place : 'ru';
  const names = new Map(spaces.map((space) => [space.code, spaceName(space.names, locale, space.code)]));
  const places = spaces.map((space) => ({
    code: space.code,
    name: spaceName(space.names, locale, space.code),
    sections: (tree.find((row) => row.code === space.code)?.sections ?? []).map((row) => ({ id: row.sectionId, name: spaceName(row.names, locale, String(row.number)), depth: row.depth })),
  }));
  const start = places.find((space) => space.code === wanted) ?? places[0]!;
  const initial = { space: start.code, section: start.sections.find((row) => row.id === section)?.id ?? '' };
  const sourceLabels = { notion: t('sources.notion'), markdown: t('sources.markdown'), docx: t('sources.docx'), openapi: t('sources.openapi'), site: t('sources.site') };
  return (
    <>
      <PageHeader title={t('title')} breadcrumbs={[{ label: a('nav.groups.knowledge') }, { label: kb('title'), href: '/agent/kb' }, { label: t('title') }]} breadcrumbsLabel={a('breadcrumbs')} />
      <SectionNav {...await kbSectionNav(staff, 'imports')}>
        <div className="flex flex-col gap-4">
          {error && <Alert tone="danger">{t(error === 'interrupted' ? 'interrupted' : 'invalid')}</Alert>}
          <Card className="p-4">
            <ImportForm locale={locale} spaces={places} initial={initial} labels={{ space: t('space'), section: t('section'), noSection: t('noSection'), source: t('source'), sources: { file: t('sources.file'), site: sourceLabels.site }, upload: t('upload'), urlLabel: t('urls'), urlHint: t('urlHint'), start: t('start'), starting: t('starting') }}>
              <div className="flex flex-col gap-1">
                <Label htmlFor="import-locale">{t('locale')}</Label>
                <Select id="import-locale" name="locale" defaultValue={locale} required>{LOCALES.map((value) => <option key={value} value={value}>{t(`languages.${value}`)}</option>)}</Select>
              </div>
            </ImportForm>
          </Card>
          {report && (
            <Card className="flex flex-col gap-3 p-4" aria-labelledby="import-report">
              <div className="flex flex-wrap items-center gap-3">
                <SectionTitle id="import-report">{t('report')}</SectionTitle>
                <StatusLabel tone={tone[report.status]}>{t(`status.${report.status}`)}</StatusLabel>
              </div>
              {report.status === 'running' && !report.retryable && <RefreshWhilePending />}
              <p>{t('counts', report.counts)}</p>
              {report.retryable ? (
                <form method="post" action="/api/kb/imports" encType="multipart/form-data">
                  <input type="hidden" name="returnLocale" value={locale} />
                  <input type="hidden" name="runId" value={report.run_id} />
                  <SubmitButton variant="secondary">{t('retry')}</SubmitButton>
                </form>
              ) : (report.status === 'running' || report.items.some((item) => item.warnings.some((warning) => warning.startsWith('image_pending:')))) && (
                <form method="get">
                  <input type="hidden" name="run" value={report.run_id} />
                  <SubmitButton variant="secondary">{t('refresh')}</SubmitButton>
                </form>
              )}
              <ul className="divide-y divide-border">
                {report.items.map((item) => (
                  <li key={item.source_ref} className="flex flex-col gap-1 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {item.article_number && (
                        <Link href={`/agent/solutions/${item.article_number}?locale=${report.locale}`} className="text-link underline-offset-2 hover:underline">
                          {item.title}
                        </Link>
                      )}
                      <StatusLabel tone={tone[item.status]}>{t(`status.${item.status}`)}</StatusLabel>
                    </div>
                    <span className="break-all text-sm text-muted-foreground">{item.source_ref}</span>
                    {item.warnings.length > 0 && <ul className="list-inside list-disc text-sm">
                      {item.warnings.map((warning) => {
                        const separator = warning.indexOf(':');
                        const code = separator < 0 ? warning : warning.slice(0, separator);
                        const detail = separator < 0 ? '' : warning.slice(separator + 1);
                        const key = `warnings.${code}` as 'warnings.other';
                        return <li key={warning}>{t.has(key) ? t(key) : t('warnings.other')}{detail ? ` (${detail})` : ''}</li>;
                      })}
                    </ul>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card className="flex flex-col gap-3 p-4" aria-labelledby="import-history">
            <SectionTitle id="import-history">{t('history')}</SectionTitle>
            {!runs.length && <EmptyState size="compact" text={t('empty')} />}
            <ul className="divide-y divide-border">
              {runs.map((row) => (
                <li key={row.run_id} className="flex flex-wrap items-center gap-3 py-2">
                  <Link href={`/agent/kb/imports?run=${row.run_id}`} className="text-link underline-offset-2 hover:underline">
                    {sourceLabels[row.source]} · {names.get(row.space_code)} · {dates.dateTime(row.created_on)}
                  </Link>
                  <StatusLabel tone={tone[row.status]}>{t(`status.${row.status}`)}</StatusLabel>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </SectionNav>
    </>
  );
}
