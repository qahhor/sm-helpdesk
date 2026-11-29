import 'server-only';
import * as z from 'zod';
import { type PublicActor, withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import { publishedByNumberTx } from '../core/articles';
import { safeParseSolutionDoc, type SolutionDoc } from '../doc-schema';
import { HdkError } from '../error';
import { ARTICLE_NUMBER_MAX } from '../pref';

// Модуль hdk, слой api для открытых страниц (веха K0, задача 1; ТЗ KB-01, 18.10; решение 0190). Единственное место,
// где строится актор public: функции файла актора параметром не принимают, поэтому страница не может передать
// другого. Текст статьи только из hdk_published, и политика отдаёт посетителю только строки с audience = 'public'.
// Страниц, которые это вызывают, в K0 нет (открытая справка строится в K3); функции нужны тестам и следующим вехам.

/** Посетитель без входа: без пользователя, организации и адреса. */
const VISITOR: PublicActor = Object.freeze({ type: 'public' });

/** Публичная статья для открытой страницы: только поля, нужные отрисовке. Счётчиков и модулей нет. */
export type PublicArticle = {
  number: number;
  locale: Locale;
  originalLocale: Locale;
  title: string;
  slug: string;
  doc: SolutionDoc;
  isMachine: boolean;
  isOutdated: boolean;
  publishedOn: Date;
};

const articleInput = z.strictObject({ number: z.int().positive().max(ARTICLE_NUMBER_MAX), locale: z.enum(LOCALES) });

/** Опубликованная для всех статья по номеру и языку. Клиентская, внутренняя, архивная и черновик: null. */
export async function publicPublishedArticle(input: { number: number; locale: Locale }): Promise<PublicArticle | null> {
  const parsed = articleInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const row = await withActor(VISITOR, (tx) => publishedByNumberTx(tx, parsed.data.number, parsed.data.locale));
  // Политика уже отсекла всё, кроме public; проверка здесь страхует от ошибки в политике.
  if (!row || row.audience !== 'public') return null;
  const doc = safeParseSolutionDoc(row.doc);
  if (!doc.success) return null;
  return {
    number: row.articleNumber,
    locale: row.locale,
    originalLocale: row.originalLocale,
    title: row.title,
    slug: row.slug,
    doc: doc.data,
    isMachine: row.isMachine,
    isOutdated: row.isOutdated,
    publishedOn: row.publishedOn,
  };
}
