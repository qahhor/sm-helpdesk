'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { isHdtError, QA_CRITERIA, saveCsatReview, saveNpsReview, saveCompetitorWords, saveNpsSurvey, saveQaReview, saveResolutionTarget } from '@/modules/hdt/api';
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

/** Включить или выключить опрос NPS в кабинете (решение 0421, п. 7): администратор со свежим входом. */
export async function saveNpsSurveyAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = `/${await getLocale()}/agent/metrics/nps`;
  try {
    await saveNpsSurvey(staff, { enabled: form.get('enabled') === 'true' });
  } catch (error) {
    if (!isHdtError(error)) throw error;
    redirect(error.code === 'stale_session' ? `/${await getLocale()}/staff/login?reauth=1&next=${encodeURIComponent(page)}` : `${page}?error=${error.code}`);
  }
  redirect(page);
}

/** Цель "решение в срок" в сводке пилота (план ST1, Б4): администратор со свежим входом. */
export async function saveResolutionTargetAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = `/${await getLocale()}/agent/metrics/pilot`;
  try {
    await saveResolutionTarget(staff, { target: Number(form.get('target')) });
  } catch (error) {
    if (!isHdtError(error)) throw error;
    redirect(error.code === 'stale_session' ? `/${await getLocale()}/staff/login?reauth=1&next=${encodeURIComponent(page)}` : `${page}?error=${error.code}#resolution-target`);
  }
  // Новый адрес, а не только якорь: иначе страница не перечитывается и поле показывает прежнюю цель.
  redirect(`${page}?saved=target#resolution-target`);
}

/** Слова конкурентов для признака клиента (план ST1, Б2): администратор со свежим входом, по слову на строку. */
export async function saveCompetitorWordsAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = `/${await getLocale()}/agent/metrics/clients`;
  const words = String(form.get('words') ?? '')
    .split(/\r?\n/)
    .map((word) => word.trim())
    .filter((word) => word.length > 0);
  try {
    await saveCompetitorWords(staff, { words });
  } catch (error) {
    if (!isHdtError(error)) throw error;
    redirect(error.code === 'stale_session' ? `/${await getLocale()}/staff/login?reauth=1&next=${encodeURIComponent(page)}` : `${page}?error=${error.code}#competitor-words`);
  }
  redirect(`${page}?saved=words#competitor-words`);
}

/**
 * Проверка ответов сотрудника по чек-листу (план SQ1, решение 0425): Customer Care и администратор. Сохранено:
 * обратно к списку "Качество ответов"; ошибка: на форму с кодом в адресе.
 */
export async function saveQaReviewAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const back = String(form.get('back') ?? '');
  const query = SAFE_QUERY.test(back) ? back : '';
  const locale = await getLocale();
  const number = String(form.get('number') ?? '');
  const agent = String(form.get('agent') ?? '');
  const points = Object.fromEntries(QA_CRITERIA.map((key) => [key, form.get(key)]));
  try {
    await saveQaReview(staff, { number, agent, ...points, critical: form.get('critical') === 'on', comment: String(form.get('comment') ?? '') });
  } catch (error) {
    if (!isHdtError(error)) throw error;
    const params = new URLSearchParams({ number, agent, qaError: error.code });
    redirect(`/${locale}/agent/metrics/quality/review?${params.toString()}${query ? `&${query}` : ''}`);
  }
  redirect(`/${locale}/agent/metrics/quality?${query ? `${query}&` : ''}qaDone=saved`);
}
