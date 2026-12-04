import { localizedTitle } from '@/i18n/page-metadata';

export const generateMetadata = localizedTitle('agent.settings.sla.title');

export default function SlaLayout({ children }: LayoutProps<'/[locale]/agent/settings/sla'>) {
  return children;
}
