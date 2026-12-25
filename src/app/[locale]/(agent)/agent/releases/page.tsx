import { createHash } from 'node:crypto';
import { ArrowLeft, Plus } from 'lucide-react';
import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { isLocale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { isHdkError } from '@/modules/hdk/api/errors';
import { canEditReleases, getReleaseDraft } from '@/modules/hdk/api/release-editor';
import { listEditorReleases } from '@/modules/hdk/api/release-list';
import { findReleaseWork } from '@/modules/hdk/api/release-work';
import { aiAuthoringEnabled } from '@/modules/hdk/api/ai-authoring';
import { getReleaseSources } from '@/modules/hdk/api/release-ai';
import { emptyReleaseTranslations } from '@/modules/hdk/api/release-input';
import { listActiveModules } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { buttonVariants } from '@/ui/components/button';
import { PageHeader } from '@/ui/components/PageHeader';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { ReleaseForm, type ReleaseEditorLabels } from './ReleaseForm';
import { ReleaseTextFix, type FixLabels } from './ReleaseTextFix';
import { ReleasePublication } from './ReleasePublication';
import { ReleaseTable } from './ReleaseTable';
import { type Query, readDesk, releaseHref } from './desk';

export const generateMetadata = localizedTitle('ReleaseEditor.heading');

export default async function ReleasesPage({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Query>;
}) {
  const staff = await requireStaffActor();
  const { locale } = await params;
  if (!isLocale(locale) || !canEditReleases(staff)) notFound();
  const [query,t,modules] = await Promise.all([searchParams,getTranslations(),listActiveModules(staff.actor, locale)]);
  const labels = t.raw('ReleaseEditor') as ReleaseEditorLabels;
  const desk = readDesk(query);
  const edit = firstParam(query.edit);
  const back = releaseHref(desk);
  const crumbs = [{label:t('agent.home.title'),href:'/agent'}, {label:labels.heading}];
  if (!edit && firstParam(query.new) !== '1') {
    const list = await listEditorReleases(staff,desk);
    return <div className="flex min-w-0 flex-col gap-3">
      <PageHeader title={labels.heading} breadcrumbs={crumbs} breadcrumbsLabel={t('agent.breadcrumbs')}
        action={<Link href={releaseHref(desk,{new:'1'})} className={buttonVariants({className:'max-tablet:px-3'})}><Plus aria-hidden className="size-4" />{labels.create}</Link>} />
      <ReleaseTable desk={desk} list={list} modules={modules} locale={locale} />
    </div>;
  }
  const release = edit ? await getReleaseDraft(staff, { releaseId: edit }).catch((error: unknown) => {
    if (isHdkError(error) && ['invalid_input','not_found'].includes(error.code)) notFound();
    throw error;
  }) : null;
  const initial = release ? {
    releaseId: release.releaseId, revision: release.revision, version: release.version, releasedAt: release.releasedAt,
    audience: release.audience, moduleIds: release.moduleIds, translations: release.translations, items: release.items,
  } : { version: '', releasedAt: '', audience: 'clients' as const, moduleIds: [], translations: emptyReleaseTranslations(), items: [] };
  const readOnly = release?.status === 'published' || Boolean(release?.readOnlyLinks);
  const [sources, work] = await Promise.all([
    !readOnly && await aiAuthoringEnabled() ? getReleaseSources(staff, { locale }) : null,
    release?.links ? findReleaseWork(staff,release.links) : { tasks:[],tickets:[] },
  ]);
  const status = release?.status ?? 'draft';
  // Правка текста не меняет ревизию, поэтому форму просмотра обновляет отпечаток текста (план HDK3, Г2).
  const texts = { translations: initial.translations, items: initial.items.map(({ texts: item }) => ({ texts: item })) };
  const textKey = createHash('sha256').update(JSON.stringify(texts)).digest('hex').slice(0, 12);
  const fixed = status === 'published' && firstParam(query.fixed) === '1';
  return <div className="flex min-w-0 flex-col gap-3">
    <PageHeader title={<span className="flex flex-wrap items-center gap-2">
      {release ? `${labels.desk.release} ${release.version}` : labels.create}
      <StatusLabel tone={status === 'published' ? 'green' : 'orange'}>{labels.states[status]}</StatusLabel>
    </span>}
      breadcrumbs={[crumbs[0]!,{label:labels.heading,href:back},{label:release?.version ?? labels.create}]}
      breadcrumbsLabel={t('agent.breadcrumbs')}
      action={<Link data-testid="release-back" href={back} className={buttonVariants({variant:'secondary',size:'small'})}>
        <ArrowLeft aria-hidden className="size-4" />{labels.desk.back}
      </Link>} />
    {fixed && <FocusNotice className="scroll-mt-header" dropParams={['fixed']}><Alert tone="success">{t('ReleasePublication.fix.done')}</Alert></FocusNotice>}
    {release?.readOnlyLinks && <Alert tone="info">{labels.hiddenLink}</Alert>}
    <ReleaseForm key={release ? `${release.releaseId}-${release.revision}-${release.status}-${status === 'published' ? textKey : ''}` : 'new'}
      initial={initial} desk={desk} saved={firstParam(query.saved) === '1'} work={work}
      workLabels={{ tasks:t.raw('agent.ticket.devTask.statuses'), tickets:t.raw('agent.queues.statuses') }}
      locale={locale} modules={modules} labels={labels} sources={sources} readOnly={readOnly}>
      {release && !release.readOnlyLinks && <ReleasePublication releaseId={release.releaseId} revision={release.revision} locale={locale} published={status === 'published'} />}
      {release && status === 'published' && <ReleaseTextFix releaseId={release.releaseId} texts={texts} locale={locale}
        done={`/${locale}${releaseHref(desk, { edit: release.releaseId, fixed: '1' })}`} labels={(t.raw('ReleasePublication.fix') as FixLabels)} />}
    </ReleaseForm>
  </div>;
}
