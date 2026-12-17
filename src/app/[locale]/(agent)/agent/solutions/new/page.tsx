import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import { requireStaffActor } from '@/modules/hdu/api';

export const generateMetadata = localizedTitle('agent.solutions.newTitle');

// Новое решение (план HDK2, У24; ответ владельца 5): одна форма создания статьи "Новая статья" с модулем, разделом,
// шаблоном и Тезом. Прежний адрес ведёт туда с видом "решение"; из списка частых ошибок без решения (FR-MET-05)
// сигнатура передаётся дальше, и новое решение сразу к ней привязывается.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function NewSolutionPage({ searchParams }: { searchParams: Promise<{ signature?: string }> }) {
  await requireStaffActor();
  const locale = await getLocale();
  const { signature } = await searchParams;
  const params = new URLSearchParams({ type: 'solution', ...(signature && UUID.test(signature) ? { signature } : {}) });
  redirect(`/${locale}/agent/kb/new?${params.toString()}`);
}
