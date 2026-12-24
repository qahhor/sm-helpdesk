import { getTranslations } from 'next-intl/server';
import { Card } from '@/ui/components/card';
import { SectionTitle } from '@/ui/components/typography';
import { Link } from '@/i18n/navigation';
import { problemsToReview } from '@/modules/hdk/api/release-publication';
import { requireStaffActor } from '@/modules/hdu/api';
import { PublishButton } from './PublishButton';
import { DraftApiRisks } from '../metrics/_view/ApiComparison';
import { DraftReadiness } from '../metrics/_view/ReleaseDashboard';

export async function ReleasePublication(props: { releaseId: string; revision: number; locale: string; published: boolean }) {
  const t = await getTranslations({ locale: props.locale, namespace: 'ReleasePublication' });
  const desk = await getTranslations('ReleaseEditor.desk');
  const staff = await requireStaffActor({ roles: ['product', 'admin'] });
  if (!props.published) return <section className="flex min-w-0 flex-col gap-3">
    <SectionTitle size="sub">{desk('publication')}</SectionTitle>
    <DraftReadiness staff={staff} id={props.releaseId} revision={props.revision}/>
    <DraftApiRisks staff={staff} id={props.releaseId} revision={props.revision} query={{}}/>
    <Card className="flex min-w-0 flex-wrap items-center justify-between gap-3 p-4">
      <p className="text-sm text-secondary-foreground">{desk('publishHint')}</p>
    <PublishButton {...props} labels={{
      publish: t('publish'), failed: t('failed'), notReady: t('notReady'), conflict: t('conflict'), audienceConflict: t('audienceConflict'), success: t('success'),
    }} />
    </Card>
  </section>;
  const numbers = await problemsToReview(staff, props.releaseId);
  return <Card className="flex flex-col gap-2 p-4">
    <p role="status" className="font-semibold text-label-green-fg">{t('success')}</p>
    {numbers.length > 0 && <><p>{t('reviewProblems')}</p>
      <ul>{numbers.map((number) => <li key={number}><Link className="text-link hover:underline" href={`/agent/problems/${number}`}>{t('problem', { number })}</Link></li>)}</ul>
    </>}
  </Card>;
}
