import { notFound, permanentRedirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { publicRedirect } from '@/modules/hdk/api/public';

// Любой другой адрес под /{язык}/kb (веха K3, задача Б1; KB-42): прежний адрес из таблицы hdk_redirects отвечает 308
// на действующий, остальное "не найдено". Цель, не видимая посетителю, неотличима от адреса, которого нет (K-I14).
export default async function KbOldAddressPage({ params }: PageProps<'/[locale]/kb/[...rest]'>) {
  const locale = await getLocale();
  const { rest } = await params;
  const to = await publicRedirect({ path: `/${locale}/kb/${rest.join('/')}` });
  if (!to) notFound();
  permanentRedirect(to);
}
