import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { requireStaffActor } from '@/modules/hdu/api';

// Список решений объединён со списком статей (план HDK3, часть А, У1): решение это вид статьи. Прежний адрес ведёт на
// список с тем же отбором; показатели статей за период переехали в "Отчёты" (/agent/kb/report).

const KEPT = ['space', 'section', 'lang', 'verify', 'tag', 'module'] as const;
const STATES: Record<string, string> = { draft: 'draft', published: 'published', archived: 'archived' };

export default async function SolutionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaffActor();
  const query = await searchParams;
  const params = new URLSearchParams();
  // Значения проверяет сам список: незнакомое он не применяет.
  for (const key of KEPT) if (typeof query[key] === 'string' && query[key]) params.set(key, query[key]);
  const state = typeof query.status === 'string' ? STATES[query.status] : undefined;
  if (state) params.set('state', state);
  if (typeof query.find === 'string' && query.find) params.set('q', query.find);
  redirect(`/${await getLocale()}/agent/kb${params.size > 0 ? `?${params}` : ''}`);
}
