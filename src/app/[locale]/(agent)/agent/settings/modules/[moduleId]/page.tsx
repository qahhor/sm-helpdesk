import { notFound } from 'next/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { listModuleDirectory } from '@/modules/hdr/api/modules';
import { requireStaffActor } from '@/modules/hdu/api';
import { readFilters } from '../directory';
import { ModuleForm } from '../ModuleForm';

export const generateMetadata = localizedTitle('agent.settings.modules.title');

// Правка модуля. Неизвестный или неверный идентификатор: 404.
export default async function ModulePage({ params, searchParams }: PageProps<'/[locale]/agent/settings/modules/[moduleId]'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const { moduleId } = await params;
  const rows = await listModuleDirectory(staff);
  const row = rows.find((item) => item.moduleId === moduleId);
  if (!row) notFound();
  return <ModuleForm row={row} rows={rows} filters={readFilters(await searchParams)} />;
}
