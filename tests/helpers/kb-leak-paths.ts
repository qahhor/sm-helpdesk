import type { ClientActor, PublicActor, StaffActor } from '@/db/with-actor';
import type { Locale } from '@/i18n/locales';

// Реестр путей K-T2 (веха K3, задача 0; тест tests/integration/kb-leak-paths.test.ts потока А). Каждая строка это
// один путь, которым текст статьи или её часть выходит к читателю: функция api, маршрут, лента, печать, поиск. Тест
// создаёт внутреннюю и клиентскую статью с уникальной фразой в заголовке, "коротко", тексте, подписи изображения и
// теге и для каждой строки проверяет: у посетителя фразы нет вовсе, у клиента нет фразы внутренней статьи.
//
// Новый путь чтения без строки здесь не проверен на утечку: вехи K3 (потоки А, Г), K4 (поиск, подсказки, ответ AI),
// K6, K7, K8 добавляют свои строки в конец KB_LEAK_PATHS.

/** Зона пути: public это открытая справка (читает всегда посетитель), help это кабинет (читает переданный актор). */
export type LeakZone = 'public' | 'help';

export type LeakReader = PublicActor | ClientActor | StaffActor;

/**
 * Что тест знает о закрытой статье, к которой пробует пройти: путь по номеру, адресу, разделу или файлу берёт это
 * отсюда. Путь без цели (главная, лента, поиск по фразе) параметр не читает.
 */
export type LeakProbe = {
  articleNumber: number;
  articleSlug: string;
  /** Раздел закрытой статьи, если он есть. */
  sectionNumber: number | null;
  sectionSlug: string;
  /** Изображение из документа закрытой статьи, если оно есть. */
  fileId: string | null;
  /** Уникальная фраза закрытой статьи: для путей, которые ищут по тексту (поиск, подсказки, ответ AI). */
  phrase: string;
};

export type LeakPath = {
  /** Короткое имя пути для сообщения теста, например "publicArticlePage" или "GET /kb/feed.xml". */
  name: string;
  zone: LeakZone;
  /**
   * Всё, что путь отдал читателю, одной строкой (leakText). Отказ "не найдено" это пустая строка или текст отказа, а
   * не исключение: исключение роняет тест. В зоне public актор не используется: функции api/public.ts строят
   * посетителя сами.
   */
  fetch(actor: LeakReader, locale: Locale, probe: LeakProbe): Promise<string>;
};

/** Ответ пути одной строкой: объекты, Map, Set и даты разворачиваются, чтобы фраза нашлась в любом поле. */
export function leakText(value: unknown): string {
  if (typeof value === 'string') return value;
  return (
    JSON.stringify(value, (_key, item: unknown) => {
      if (item instanceof Map) return [...item.entries()];
      if (item instanceof Set) return [...item.values()];
      return item;
    }) ?? ''
  );
}

/** Ответ маршрута одной строкой: код, заголовки и тело (заголовок Location и Link тоже выдают название). */
export async function leakResponseText(response: Response): Promise<string> {
  return `${response.status}\n${leakText([...response.headers.entries()])}\n${await response.text()}`;
}

export const KB_LEAK_PATHS: LeakPath[] = [];
