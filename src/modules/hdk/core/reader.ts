import 'server-only';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import type { SolutionDoc } from '../doc-schema';
import type { KbAudience, ReaderType } from '../pref';

// Модуль hdk, слой core: чтение справки (веха K3; задача 0 даёт сигнатуры и типы, поток А пишет тела, задача А1).
// Одна реализация для открытой зоны и кабинета: зону задаёт только актор транзакции, политики hdk_published отдают
// посетителю копии с audience = 'public', клиенту ещё и 'clients'. Текст статьи только из hdk_published. Функции
// отдают только виды READER_TYPES (решение 5 плана K3): фильтр стоит здесь, а не в страницах.
//
// Типы Reader* это договор потоков: страницы потока Б, лента и печать потока Г пишутся против них. Поток А поля не
// убирает и не переименовывает; новое поле добавляет в конец типа.

/** Звено хлебных крошек и карточка раздела: адрес строит urls.ts из number и slug. */
export type ReaderCrumb = { number: number; slug: string; name: string };

/** Раздел в списке: счётчик считает только копии, видимые актору (счётчик не выдаёт число закрытых статей). */
export type ReaderSectionCard = ReaderCrumb & { articleCount: number };

/** Статья в списке раздела, в блоке "Ещё в разделе" и на главной. */
export type ReaderArticleCard = {
  number: number;
  slug: string;
  title: string;
  summary: string;
  type: ReaderType;
  /** Язык показанной копии: при запасном языке отличается от языка страницы. */
  locale: Locale;
  publishedOn: Date;
};

/** Главная справки: пространства, видимые актору, с разделами верхнего уровня. */
export type ReaderHome = {
  spaces: { code: string; name: string; description: string; sections: ReaderSectionCard[]; articleCount: number }[];
};

/** Страница раздела. sectionId и sectionKey нужны только ядру (breadcrumbsTx, articlesOfSectionTx), наружу не уходят в разметку. */
export type ReaderSection = {
  kind: 'section';
  sectionId: string;
  number: number;
  /** Действующий slug раздела на языке страницы: адрес с другим slug перенаправляется на него. */
  slug: string;
  name: string;
  /** От пространства к родителю раздела, без самого раздела. */
  crumbs: ReaderCrumb[];
  children: ReaderSectionCard[];
  /** По заголовку (решение 0229: ручной порядок KB-33 отдельной задачей). */
  articles: ReaderArticleCard[];
};

/** Страница статьи. Полей пользователя, счётчиков оценок, модулей и тегов сотрудников нет. */
export type ReaderArticle = {
  kind: 'article';
  articleId: string;
  number: number;
  /** Действующий slug показанной копии: адрес с другим slug перенаправляется на него. */
  slug: string;
  /** Язык показанной копии. */
  locale: Locale;
  /** Копия показана на запасном языке (KB-64): страница ставит пометку, canonical на адрес показанного языка и noindex. */
  isFallback: boolean;
  originalLocale: Locale;
  type: ReaderType;
  audience: KbAudience;
  title: string;
  summary: string;
  productVersion: string | null;
  doc: SolutionDoc;
  /** Машинный перевод: noindex (задел KB-63). */
  isMachine: boolean;
  isOutdated: boolean;
  publishedOn: Date;
  /** От пространства к разделу статьи; у статьи без раздела пусто. */
  crumbs: ReaderCrumb[];
  /** "Ещё в разделе": место related страницы статьи, K4 заменит источник на похожие статьи. */
  more: ReaderArticleCard[];
};

// Параметры принимаются, чтобы сигнатуры заготовок не расходились с договором; тело пишет поток.
function notImplemented(name: string, ...args: unknown[]): never {
  void args;
  throw new Error(`не реализовано: ${name} (веха K3, поток А, задача А1)`);
}

/** Главная: пространства и разделы верхнего уровня со счётчиками видимых актору копий на языке и по цепочке языков. */
export async function homeTx(tx: Tx, locale: Locale): Promise<ReaderHome> {
  return notImplemented('homeTx', tx, locale);
}

/** Раздел по номеру: название и slug на языке, крошки, дочерние разделы, статьи. Раздел не виден актору: null. */
export async function sectionByNumberTx(tx: Tx, number: number, locale: Locale): Promise<ReaderSection | null> {
  return notImplemented('sectionByNumberTx', tx, number, locale);
}

/** Статьи раздела (section_key копии), видимые актору, по заголовку. */
export async function articlesOfSectionTx(tx: Tx, sectionKey: string, locale: Locale): Promise<ReaderArticleCard[]> {
  return notImplemented('articlesOfSectionTx', tx, sectionKey, locale);
}

/**
 * Статья по номеру: первая видимая актору копия по порядку locales (язык страницы, затем цепочка uz, ru, en);
 * isFallback, если показан не первый язык. Копии нет, вид не из READER_TYPES или документ не прошёл схему: null.
 */
export async function articleByNumberTx(tx: Tx, number: number, locales: readonly Locale[]): Promise<ReaderArticle | null> {
  return notImplemented('articleByNumberTx', tx, number, locales);
}

/** Хлебные крошки раздела: от верхнего раздела к самому разделу, только видимое актору. */
export async function breadcrumbsTx(tx: Tx, sectionId: string, locale: Locale): Promise<ReaderCrumb[]> {
  return notImplemented('breadcrumbsTx', tx, sectionId, locale);
}

/** "Ещё в разделе": другие статьи раздела статьи, видимые актору, не больше limit. */
export async function moreInSectionTx(tx: Tx, article: Pick<ReaderArticle, 'articleId' | 'locale'>, limit: number): Promise<ReaderArticleCard[]> {
  return notImplemented('moreInSectionTx', tx, article, limit);
}
