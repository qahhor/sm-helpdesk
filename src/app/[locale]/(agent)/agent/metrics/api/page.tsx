import { localizedTitle } from '@/i18n/page-metadata';
import { ContentReport } from '../_view/ContentReport';

export const generateMetadata = localizedTitle('agent.metrics.review.api');

export default async function Page({ searchParams }: PageProps<'/[locale]/agent/metrics/api'>) {
  return <ContentReport report="api" query={await searchParams} />;
}
