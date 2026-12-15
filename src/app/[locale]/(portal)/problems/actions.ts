'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { isHdpError } from '@/modules/hdp/api';
import { reportAffected } from '@/modules/hdp/api/client';
import { isHdtError } from '@/modules/hdt/api';
import { requireClientActor } from '@/modules/hdu/api';

/**
 * "Меня это тоже затронуло" на странице "Известные проблемы" (FR-KP-08; план HDP1, Ж, Б3, ответ владельца на вопрос 3):
 * то же обращение, что из баннера формы, видимость "Моя организация". Второе нажатие ведёт в уже созданное.
 */
export async function reportAffectedFromListAction(form: FormData): Promise<void> {
  const client = await requireClientActor();
  const locale = await getLocale();
  const problemNumber = Number(form.get('problemNumber'));
  let target: string;
  try {
    const { number, created } = await reportAffected(client, { problemNumber, locale });
    target = `/${locale}/tickets/SUP-${number}${created ? '?created=1' : '?done=already_reported'}`;
  } catch (error) {
    if (!isHdpError(error) && !isHdtError(error)) throw error;
    target = `/${locale}/problems?error=${error.code}${Number.isSafeInteger(problemNumber) && problemNumber > 0 ? `#problem-${problemNumber}` : ''}`;
  }
  redirect(target);
}
