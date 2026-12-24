import { localizedTitle } from '@/i18n/page-metadata';
import { listModuleDirectory } from '@/modules/hdr/api/modules';
import { requireStaffActor } from '@/modules/hdu/api';
import { readFilters } from '../directory';
import { ModuleForm } from '../ModuleForm';

export const generateMetadata = localizedTitle('agent.settings.modules.form.newTitle');

export default async function NewModulePage({ searchParams }: PageProps<'/[locale]/agent/settings/modules/new'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  return <ModuleForm row={null} rows={await listModuleDirectory(staff)} filters={readFilters(await searchParams)} />;
}
