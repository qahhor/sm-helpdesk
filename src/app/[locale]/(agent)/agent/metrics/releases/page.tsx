import { localizedTitle } from '@/i18n/page-metadata';
import { ContentReport } from '../_view/ContentReport';

export const generateMetadata = localizedTitle('agent.metrics.review.releases');

export default async function Page({ searchParams }: PageProps<'/[locale]/agent/metrics/releases'>) {
  return <ContentReport report="releases" query={await searchParams} />;
}
