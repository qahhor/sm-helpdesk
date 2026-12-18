import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { problemsToReview } from '@/modules/hdk/api/release-publication';
import { requireStaffActor } from '@/modules/hdu/api';
import { PublishButton } from './PublishButton';
import { DraftApiRisks } from '../metrics/_view/ApiComparison';
import { DraftReadiness } from '../metrics/_view/ReleaseDashboard';

export async function ReleasePublication(props: { releaseId: string; revision: number; locale: string; published: boolean }) {
  const t = await getTranslations({ locale: props.locale, namespace: 'ReleasePublication' });
  const staff = await requireStaffActor({ roles: ['product', 'admin'] });
  if (!props.published) return <>
    <DraftReadiness staff={staff} id={props.releaseId} revision={props.revision}/>
    <DraftApiRisks staff={staff} id={props.releaseId} revision={props.revision} query={{}}/>
    <PublishButton {...props} labels={{
      publish: t('publish'), failed: t('failed'), notReady: t('notReady'), conflict: t('conflict'), audienceConflict: t('audienceConflict'), success: t('success'),
    }} />
  </>;
  const numbers = await problemsToReview(staff, props.releaseId);
  return <section>
    <p role="status">{t('success')}</p>
    {numbers.length > 0 && <><p>{t('reviewProblems')}</p>
      <ul>{numbers.map((number) => <li key={number}><Link href={`/agent/problems/${number}`}>{t('problem', { number })}</Link></li>)}</ul>
    </>}
  </section>;
}
