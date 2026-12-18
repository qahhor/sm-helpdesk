import { localizedTitle } from '@/i18n/page-metadata';
import { ContentReport } from '../_view/ContentReport';

export const generateMetadata = localizedTitle('agent.metrics.review.documents');

export default async function Page({ searchParams }: PageProps<'/[locale]/agent/metrics/documents'>) {
  return <ContentReport report="documents" query={await searchParams} />;
}
