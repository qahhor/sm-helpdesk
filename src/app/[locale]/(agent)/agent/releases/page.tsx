import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { isLocale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { isHdkError } from '@/modules/hdk/api/errors';
import { canEditReleases, getReleaseDraft, listEditorReleases } from '@/modules/hdk/api/release-editor';
import { aiAuthoringEnabled } from '@/modules/hdk/api/ai-authoring';
import { getReleaseSources } from '@/modules/hdk/api/release-ai';
import { emptyReleaseTranslations } from '@/modules/hdk/api/release-input';
import { listActiveModules } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { PageHeader } from '@/ui/components/PageHeader';
import { ReleaseForm, type ReleaseEditorLabels } from './ReleaseForm';
import { ReleasePublication } from './ReleasePublication';

export const generateMetadata = localizedTitle('ReleaseEditor.heading');

export default async function ReleasesPage({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ edit?: string; new?: string; saved?: string }>;
}) {
  const staff = await requireStaffActor();
  const { locale } = await params;
  if (!isLocale(locale) || !canEditReleases(staff)) notFound();
  const [query, t, dates] = await Promise.all([searchParams, getTranslations(), getDates()]);
  const labels = t.raw('ReleaseEditor') as ReleaseEditorLabels;
  const editing = Boolean(query.edit || query.new === '1');
  const release = query.edit ? await getReleaseDraft(staff, { releaseId: query.edit }).catch((error: unknown) => {
    if (isHdkError(error) && ['invalid_input', 'not_found'].includes(error.code)) notFound();
    throw error;
  }) : null;
  const initial = release ? {
    releaseId: release.releaseId, revision: release.revision, version: release.version, releasedAt: release.releasedAt,
    audience: release.audience, moduleIds: release.moduleIds, translations: release.translations, items: release.items,
  } : { version: '', releasedAt: '', audience: 'clients' as const, moduleIds: [], translations: emptyReleaseTranslations(), items: [] };
  const [all, modules, sources] = await Promise.all([
    editing ? [] : listEditorReleases(staff),
    editing ? listActiveModules(staff.actor, locale) : [],
    editing && release?.status !== 'published' && !release?.readOnlyLinks && await aiAuthoringEnabled() ? getReleaseSources(staff, { locale }) : null,
  ]);
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={editing ? release?.version ?? labels.create : labels.heading}
        breadcrumbs={[{ label: t('agent.home.title'), href: '/agent' }, { label: labels.heading, ...(editing ? { href: '/agent/releases' } : {}) }, ...(editing ? [{ label: release?.version ?? labels.create }] : [])]}
        breadcrumbsLabel={t('agent.breadcrumbs')}
        action={!editing && <Link href="/agent/releases?new=1" className={buttonVariants()}>{labels.create}</Link>} />
      {editing ? <>
        {query.saved === '1' && <Alert tone="success">{labels.saved}</Alert>}
        {release?.readOnlyLinks && <Alert tone="info">{labels.hiddenLink}</Alert>}
        <ReleaseForm key={release ? `${release.releaseId}-${release.revision}-${release.status}` : 'new'}
          initial={initial}
          locale={locale} modules={modules} labels={labels} sources={sources} readOnly={release?.status === 'published' || Boolean(release?.readOnlyLinks)}>
          {release && !release.readOnlyLinks && <ReleasePublication releaseId={release.releaseId} revision={release.revision} locale={locale} published={release.status === 'published'} />}
        </ReleaseForm>
      </> : all.length ? <ul className="divide-y divide-border">
        {all.map((r) => <li key={r.releaseId} className="flex flex-wrap items-center gap-3 py-2">
          <Link href={`/agent/releases?edit=${r.releaseId}`} className="font-semibold text-link underline">{r.version}</Link>
          <time dateTime={r.releasedAt}>{dates.date(r.releasedAt)}</time>
          <span className="text-sm text-secondary-foreground">{labels.states[r.status]}</span>
        </li>)}
      </ul> : <p>{labels.empty}</p>}
    </div>
  );
}
