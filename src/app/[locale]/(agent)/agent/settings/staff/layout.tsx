import { localizedTitle } from '@/i18n/page-metadata';

export const generateMetadata = localizedTitle('agent.settings.staff.title');

export default function StaffLayout({ children }: LayoutProps<'/[locale]/agent/settings/staff'>) {
  return children;
}
