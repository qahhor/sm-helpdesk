import type { Locale } from '@/i18n/locales';
import type { ArticleType, KbAudience } from './pref';

// Модуль hdk: типы поиска по справке и ответа AI (веха K4, задача 0: договор потоков; решения 2, 3, 11 плана K4).
// Только типы, без кода и без server-only: файл читают ядро, api, страницы и компоненты. Потоки K4 берут типы
// отсюда и файл не правят; новый общий тип добавляется в конец отдельным согласованием с координатором.

/**
 * Часть статьи в индексе (решение 2 плана K4). Часть 0: заголовок и "Коротко"; дальше по части на раздел статьи от
 * заголовка до заголовка. Короткая статья и статья без заголовков: одна часть 0 со всеми блоками.
 */
export type KbPart = {
  /** Порядковый номер части в статье, с нуля (колонка hdk_search_documents.part). */
  part: number;
  /** Заголовок раздела статьи; у части 0 и у статьи без заголовков null. */
  heading: string | null;
  /** Идентификаторы блоков документа (attrs.id), вошедших в часть. Каждый блок ровно в одной части. */
  blockIds: string[];
  /** Текст части без разметки: его индексирует поиск. */
  text: string;
};

/** Найденная часть статьи (решение 3 плана K4): поиск ранжирует части. */
export type KbSearchHit = {
  articleId: string;
  number: number;
  slug: string;
  title: string;
  locale: Locale;
  type: ArticleType;
  audience: KbAudience;
  part: number;
  heading: string | null;
  blockIds: string[];
  /** Уверенное совпадение по правилу rankHits (решение 13 плана K4): только по нему готовится ответ. */
  confident: boolean;
};

/**
 * Статья в выдаче: одна строка на статью с её лучшей частью. Адрес строит только src/modules/hdk/urls.ts из number
 * и slug. Текста статьи здесь нет: "Коротко" взято из копии, видимой читателю.
 */
export type KbArticleHit = {
  articleId: string;
  number: number;
  slug: string;
  title: string;
  summary: string;
  locale: Locale;
  type: ArticleType;
  audience: KbAudience;
  /** Название раздела копии на её языке (запасной язык раздела, если перевода нет); статья без раздела: null. Выдача поиска. */
  section?: string | null;
  /** Когда опубликована копия, которую видит читатель ("обновлено" в строке выдачи, макет 18.9). Выдача поиска. */
  updatedOn?: Date;
  /** Версия Smartup копии (product_version) и пометка для клиента (план EXT1-4, KX-1, решение 0344). Выдача поиска. */
  productVersion?: string | null;
  versionFit?: 'yours' | 'newer' | null;
  /** Признаки перевода копии (HDK1 Б6): источник ответа AI помечается, как страница статьи. */
  isMachine?: boolean;
  isOutdated?: boolean;
};

/**
 * Часть, показанная модели (раздел "Что уходит в модель" плана K4, пункт 4): идентификатор статьи, заголовок статьи,
 * заголовок раздела, идентификаторы блоков и их текст без разметки. versionId это версия опубликованной копии, из
 * которой взят текст: выбор модели сверяется с показанным и хранится вместе с версией (решение 11).
 */
export type OfferedPart = {
  articleId: string;
  versionId: string;
  number: number;
  locale: Locale;
  title: string;
  part: number;
  heading: string | null;
  blocks: { id: string; text: string }[];
};

/**
 * Выбор для ответа после сверки с показанным (checkPlan): статья, язык и версия копии, блоки по идентификаторам.
 * Текст блоков при каждом чтении заново берётся из hdk_published от актора читателя (решение 11).
 */
export type AnswerPick = {
  articleId: string;
  locale: Locale;
  versionId: string;
  blockIds: string[];
};
