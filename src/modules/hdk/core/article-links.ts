import 'server-only';
import { inArray } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { collectArticleLinks, type SolutionDoc } from '../doc-schema';
import { HdkError } from '../error';
import { kbArticles, kbPublished } from '../schema';

// Модуль hdk, слой core: ссылки на статью в документе (веха K1, задача 1; KB-37; K-T3; план K1, решение 2). В документе
// только номер. При сохранении номер должен быть статьёй, видимой автору (RLS статей сотрудника); заголовок и адрес
// при отрисовке берутся из копии hdk_published, видимой читателю: клиент не узнаёт ни заголовка, ни существования
// внутренней статьи, на которую сослался сотрудник.

/** Номера ссылок документа, которые не видны актору транзакции: статьи нет или она в недоступном пространстве. */
export async function invisibleArticleLinksTx(tx: Tx, doc: SolutionDoc): Promise<number[]> {
  const numbers = collectArticleLinks(doc);
  if (numbers.length === 0) return [];
  const rows = await tx.select({ number: kbArticles.number }).from(kbArticles).where(inArray(kbArticles.number, numbers));
  const visible = new Set(rows.map((row) => row.number));
  return numbers.filter((number) => !visible.has(number));
}

/**
 * Общая проверка всех точек сохранения документа (решение 0218, находка B6): создание статьи (и из шаблона), черновик,
 * повторно используемый блок, шаблон. Ссылка на статью, которой актор не видит, отклоняется как неверный ввод:
 * существование и недоступность неразличимы.
 */
export async function assertArticleLinksVisibleTx(tx: Tx, doc: Pick<SolutionDoc, 'blocks'>): Promise<void> {
  if ((await invisibleArticleLinksTx(tx, doc as SolutionDoc)).length > 0) throw new HdkError('invalid_input');
}

export type LinkTarget = { number: number; locale: Locale; title: string; slug: string };

/**
 * Копии статей по номерам, видимые актору транзакции (клиенту по политикам hdk_published), на одном языке из списка
 * по порядку: язык страницы, затем запасные. Не видна ни на одном: номера в ответе нет.
 */
export async function publishedLinkTargetsTx(tx: Tx, numbers: readonly number[], locales: readonly Locale[]): Promise<Map<number, LinkTarget>> {
  const out = new Map<number, LinkTarget>();
  if (numbers.length === 0) return out;
  const rows = await tx
    .select({ number: kbPublished.articleNumber, locale: kbPublished.locale, title: kbPublished.title, slug: kbPublished.slug })
    .from(kbPublished)
    .where(inArray(kbPublished.articleNumber, [...numbers]));
  for (const locale of locales)
    for (const row of rows) if (row.locale === locale && !out.has(row.number)) out.set(row.number, { number: row.number, locale: row.locale, title: row.title, slug: row.slug });
  return out;
}
