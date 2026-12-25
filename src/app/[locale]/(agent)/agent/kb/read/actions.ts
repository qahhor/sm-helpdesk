'use server';

import { randomBytes } from 'node:crypto';
import { getLocale, getTranslations } from 'next-intl/server';
import { resultRedirect } from '@/app/[locale]/(agent)/agent/kb/_flow/result-redirect';
import { isLocale, type Locale } from '@/i18n/locales';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { QUICK_ARTICLE_TYPE, SPACE_CODE_PATTERN } from '@/modules/hdk/api/constants';
import { articleTemplate } from '@/modules/hdk/api/doc';
import { isHdkError } from '@/modules/hdk/api/errors';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { requireStaffActor } from '@/modules/hdu/api';

// "Новая статья" одним нажатием (план HDK3, А2): черновик сразу в открытом пространстве и разделе, на языке страницы,
// видом "инструкция" по шаблону по умолчанию; заголовок автор пишет уже в редакторе. Вид, модуль, раздел и язык
// меняются в свойствах статьи. Права (уровень автора), раздел и аудиторию проверяют модуль hdk и база.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function quickArticleAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const locale: Locale = isLocale(page) ? page : 'ru';
  const code = String(form.get('spaceCode') ?? '');
  const sectionId = String(form.get('sectionId') ?? '');
  const spaceCode = SPACE_CODE_PATTERN.test(code) ? code : '';
  const params = new URLSearchParams({ ...(spaceCode ? { space: spaceCode } : {}), ...(UUID.test(sectionId) ? { section: sectionId } : {}) });
  // Отказ ведёт на полную форму с тем же местом: там видно, какого поля не хватило.
  let target = `/${locale}/agent/kb/new${params.size > 0 ? `?${params}` : ''}`;
  if (spaceCode) {
    const space = (await visibleSections(staff)).find((row) => row.code === spaceCode);
    const labels = await getTranslations({ locale, namespace: 'agent.solutions.template' });
    try {
      const { number } = await createDraftArticle(staff, {
        locale,
        title: '',
        audience: space?.maxAudience === 'internal' ? 'internal' : 'clients',
        type: QUICK_ARTICLE_TYPE,
        spaceCode,
        ...(UUID.test(sectionId) ? { sectionId } : {}),
        templateId: 'default',
        doc: articleTemplate(QUICK_ARTICLE_TYPE, { what: labels('what'), why: labels('why'), do: labels('do') }, () => randomBytes(12).toString('base64url')),
      }, { reuseUntouched: true });
      target = `/${locale}/agent/solutions/${number}`;
    } catch (error) {
      if (!isHdkError(error)) throw error;
    }
  }
  resultRedirect(target);
}
