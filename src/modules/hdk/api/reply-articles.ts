import 'server-only';
import * as z from 'zod';
import { env } from '@/env';
import { LOCALES, type Locale } from '@/i18n/locales';
import type { StaffContext } from '@/modules/hdc/api';
import { HdkError } from '../error';
import { type ArticleType, CLIENT_AUDIENCES, type KbAudience } from '../pref';
import { KB_SEARCH_QUERY_MAX, KB_SEARCH_QUERY_MIN, searchKb } from './kb-search';

// Модуль hdk, слой api: вставка статьи или решения в ответ по "?" (план GAP1, пункт CR-4; решение 0520).
//
// Сотрудник ищет по справке на языке обращения и вставляет в ответ ссылку или шаги. Ищет searchKb под актором
// сотрудника (RLS и пространства сотрудника), а в выдачу идут только статьи, которые откроет клиент: аудитории public
// и clients, виды для чтения. Внутреннюю статью клиент не откроет, её здесь нет: для неё блок "Связанные решения".
// Текст статьи клиенту отсюда не уходит: превью это поле "Коротко" копии kb_published, шаги собирает "Ответ из решения"
// (hdt/api/reply-draft.ts) от имени автора обращения.

/** Статей в окне вставки. */
export const REPLY_ARTICLES_LIMIT = 8;

const input = z.strictObject({
  q: z.string().max(KB_SEARCH_QUERY_MAX * 2),
  locale: z.enum(LOCALES),
});

export type ReplyArticle = {
  number: number;
  title: string;
  summary: string;
  type: ArticleType;
  audience: KbAudience;
  section: string | null;
  /** Язык найденной копии: другой, чем у обращения, если на языке обращения копии нет. */
  locale: Locale;
  /** Готовая вставка "ссылка": заголовок и адрес статьи на языке обращения отдельной строкой. */
  link: string;
};

/** Текст вставки ссылки (как у "Связанных решений", Р-14): заголовок опубликованной копии и адрес отдельной строкой. */
export function replyLinkText(title: string, url: string): string {
  const heading = title.trim();
  return heading === '' ? url : `${heading}\n${url}`;
}

/**
 * Поиск статей для вставки в ответ: от двух знаков, не больше REPLY_ARTICLES_LIMIT, только то, что откроет клиент.
 * locale: язык обращения (на нём ищем и на нём строим ссылку); организацию и пользователя берём только из актора.
 */
export async function searchReplyArticles(ctx: StaffContext, raw: unknown): Promise<ReplyArticle[]> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) throw new HdkError('invalid_input');
  const text = parsed.data.q.trim();
  if (text.length < KB_SEARCH_QUERY_MIN) return [];
  const locale = parsed.data.locale;
  const { articles } = await searchKb(ctx.actor, { text, locale, limit: REPLY_ARTICLES_LIMIT * 2 });
  return articles
    .filter((article) => (CLIENT_AUDIENCES as readonly KbAudience[]).includes(article.audience))
    .slice(0, REPLY_ARTICLES_LIMIT)
    .map((article) => ({
      number: article.number,
      title: article.title,
      summary: article.summary,
      type: article.type,
      audience: article.audience,
      section: article.section ?? null,
      locale: article.locale,
      link: replyLinkText(article.title, `${env.HUB_URL}/${locale}/help/a/${article.number}-${article.slug}`),
    }));
}
