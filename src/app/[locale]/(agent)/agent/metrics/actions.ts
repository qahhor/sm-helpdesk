'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { isHdtError, saveCsatReview, saveNpsReview } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';

// Заметка о разборе низкой оценки (FR-MET-07). Права и данные проверяет модуль hdt (Customer Care и администратор),
// итог показывается кодом в адресе страницы. Период страницы возвращается из скрытого поля формы: это только
// параметры показа, страница разбирает их заново. Низкие оценки в подразделе "Линии и сроки" (решение 0305).

const SAFE_QUERY = /^[a-zA-Z0-9=&_-]{0,200}$/;

export async function saveCsatReviewAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const back = String(form.get('back') ?? '');
  const query = SAFE_QUERY.test(back) ? back : '';
  const page = `/${await getLocale()}/agent/metrics/lines`;
  const withQuery = (result: string) => `${page}?${query ? `${query}&` : ''}${result}#low-ratings`;
  try {
    await saveCsatReview(staff, { number: form.get('number'), note: String(form.get('note') ?? '') });
  } catch (error) {
    if (!isHdtError(error)) throw error;
    redirect(withQuery(`error=${error.code}`));
  }
  redirect(withQuery('done=reviewed'));
}

/** Заметка о разборе ответа критика NPS (план SQ1, решение 0421): Customer Care и администратор, итог кодом в адресе. */
export async function saveNpsReviewAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const back = String(form.get('back') ?? '');
  const query = SAFE_QUERY.test(back) ? back : '';
  const page = `/${await getLocale()}/agent/metrics/nps`;
  const withQuery = (result: string) => `${page}?${query ? `${query}&` : ''}${result}#nps-detractors`;
  try {
    await saveNpsReview(staff, { responseId: form.get('responseId'), note: String(form.get('note') ?? '') });
  } catch (error) {
    if (!isHdtError(error)) throw error;
    redirect(withQuery(`error=${error.code}`));
  }
  redirect(withQuery('done=reviewed'));
}
