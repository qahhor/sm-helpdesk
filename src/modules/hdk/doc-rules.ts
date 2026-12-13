// Правила документа решения без зависимостей: закрытый список блоков, допустимые ссылки и адреса изображений.
// Их берут и схема документа (doc-schema.ts), и редактор в браузере: редактору не нужна библиотека Zod.

/**
 * Виды блоков: этап 1 (план M5, задача 2) и полный набор KB-37 вехи K1 (задача 1; имена по ТЗ 18.10, строка 4736).
 * Совет это предупреждение с тоном info. detailsSummary, listItem, строки и ячейки таблицы это части блока.
 */
export const BLOCK_TYPES = [
  'heading',
  'paragraph',
  'bulletList',
  'orderedList',
  'step',
  'callout',
  'table',
  'image',
  'reusableBlock',
  'video',
  'codeBlock',
  'details',
  'articleLink',
  // EXT1-4b (решение 0345): вкладки и колонки.
  'tabs',
  'columns',
] as const;
/** Отметки текста. Подчёркивание, зачёркивание, цвет и размер шрифта не входят: оформление задаёт портал. */
export const MARK_TYPES = ['bold', 'italic', 'code', 'link'] as const;
/** Заголовок первого уровня это заголовок решения, в теле только второй и третий. */
export const HEADING_LEVELS = [2, 3] as const;
export const CALLOUT_TONES = ['info', 'warning'] as const;
/** Узлы, которые несут устойчивый идентификатор. listItem, строки и ячейки таблицы это части блока. */
export const ID_NODE_TYPES = [
  'heading',
  'paragraph',
  'bulletList',
  'orderedList',
  'step',
  'callout',
  'table',
  'image',
  'reusableBlock',
  'video',
  'codeBlock',
  'details',
  'articleLink',
  'tabs',
  'tab',
  'columns',
] as const;
/** Предел блоков верхнего уровня (ТЗ 18.10; план M5, решение 13). */
export const MAX_BLOCKS = 400;
export const BLOCK_ID = /^[A-Za-z0-9_-]{8,40}$/;

// EXT1-4b (решение 0345): вкладки (2-4, у каждой название) и колонки (2-3). Внутри обычные блоки, без вложенных
// вкладок, колонок, заголовков и сворачиваемых блоков: оглавление и якоря статьи остаются плоскими.
export const TABS_MIN = 2;
export const TABS_MAX = 4;
export const COLUMNS_MIN = 2;
export const COLUMNS_MAX = 3;
/** Знаков в названии вкладки. */
export const TAB_TITLE_MAX = 60;

// Пределы KB-59 (ТЗ, строка 4169: "статья до 200 КБ текста и 60 изображений"; план K1, решение 3). Считает схема
// документа, поэтому их держат и редактор, и сервер. Изображения считаются по всему документу, вместе с шагами и
// сворачиваемыми блоками.
/** Текст документа в байтах UTF-8. */
export const DOC_TEXT_MAX_BYTES = 200_000;
/** Изображений в документе. */
export const DOC_IMAGES_MAX = 60;
/** Знаков в одном текстовом узле (как на этапе 1). */
export const TEXT_NODE_MAX = 10_000;
/** Знаков в блоке кода (план K1, решение 2). */
export const CODE_TEXT_MAX = 20_000;
/** Подпись изображения (план K1, решение 2). */
export const CAPTION_MAX = 300;

/**
 * Языки блока кода (DOC1-1, решение 0490): закрытый список, подпись языка у читателя берётся из messages
 * (kbCode.languages). bsl это встроенный язык 1С. Порядок списка это порядок в подсказке автору.
 */
export const CODE_LANGUAGES = ['text', 'bash', 'http', 'json', 'xml', 'yaml', 'sql', 'javascript', 'typescript', 'python', 'php', 'csharp', 'java', 'bsl'] as const;
export type CodeLanguage = (typeof CODE_LANGUAGES)[number];
/** Подпись блока кода (имя файла, путь метода): знаков. Подпись техническая и не переводится (решение 0490). */
export const CODE_TITLE_MAX = 120;

/** Синонимы языков из импорта Markdown и HTML (class="language-js"): к языку списка или null. */
const CODE_LANGUAGE_ALIASES: Record<string, CodeLanguage> = {
  sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash', curl: 'bash', js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript',
  py: 'python', cs: 'csharp', 'c#': 'csharp', yml: 'yaml', '1c': 'bsl', html: 'xml', plaintext: 'text', txt: 'text', plain: 'text',
};

export function codeLanguageOf(value: string | null | undefined): CodeLanguage | null {
  const key = (value ?? '').trim().toLowerCase();
  if (key === '') return null;
  if ((CODE_LANGUAGES as readonly string[]).includes(key)) return key as CodeLanguage;
  return CODE_LANGUAGE_ALIASES[key] ?? null;
}
/** Номер статьи в ссылке на статью: тот же предел, что у номера статьи (hdk/pref.ts ARTICLE_NUMBER_MAX). */
export const ARTICLE_LINK_MAX = 999_999_999_999;

/**
 * Сайты видео (KB-37: "видео по ссылке с разрешённых сайтов"; ТЗ 18.10, строка 4749): YouTube и Vimeo (решение
 * владельца 0220, пункт 3). Кадр поставщика загружается только по нажатию читателя, до нажатия запросов к сайту видео
 * нет (решение 0209). Разбор ссылок: src/modules/hdk/video.ts.
 */
export const VIDEO_PROVIDERS: readonly VideoProvider[] = ['youtube', 'vimeo'];
/** Поставщики, для которых в коде есть разбор ссылки и адрес страницы видео. */
export const KNOWN_VIDEO_PROVIDERS = ['youtube', 'vimeo'] as const;
export type VideoProvider = (typeof KNOWN_VIDEO_PROVIDERS)[number];
/** Идентификатор видео у поставщика: буквы, цифры, дефис и подчёркивание, без адреса. */
export const VIDEO_ID = /^[A-Za-z0-9_-]{6,32}$/;
export const VIDEO_TITLE_MAX = 200;

/**
 * Знаки направления письма и невидимые знаки, которые убирает вставка (план K1, решение 16): ими прячут текст и
 * переставляют его на экране (подмена направления, "Trojan Source"). Соединитель нулевой ширины (U+200D) остаётся:
 * на нём держатся составные эмодзи.
 */
export const INVISIBLE_CHARS = /[\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
/** Знаки, с которыми текст в документ не попадает (сервер отклоняет): подмена направления и NUL. */
export const FORBIDDEN_TEXT_CHARS = /[\u0000\u202a-\u202e\u2066-\u2069]/;

/** Текст без невидимых знаков и знаков направления письма. */
export function stripInvisible(text: string): string {
  return text.replace(INVISIBLE_CHARS, '');
}

/** Ссылка на файл решения: идентификатор строки hdk_article_files (uuid, план M5, решение 16). */
export const FILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Допустимая ссылка: https с именем узла или внутренний путь портала (план M5, задача 2: только https и внутренние;
 * ТЗ 18.10 допускал ещё mailto, план сужает: адрес почты в решении и так находка проверки FR-SOL-04).
 * Протокол-относительные (//host), обратная косая черта, учётная запись в адресе и управляющие знаки отклоняются.
 */
export function isAllowedHref(href: string): boolean {
  if (href.length > 2000 || /[\s\\\u0000-\u001f\u007f]/.test(href)) return false;
  if (href.startsWith('/')) return !href.startsWith('//');
  try {
    const url = new URL(href);
    return url.protocol === 'https:' && url.hostname !== '' && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

/** Ссылка изображения на файл решения. Адреса в документе нет: его строит страница по праву читателя (решение 16). */
export function isFileId(value: unknown): value is string {
  return typeof value === 'string' && FILE_ID.test(value);
}

/** Размер текста документа в байтах UTF-8 и число изображений (пределы KB-59). Для непроверенного значения. */
export function docMeasures(value: unknown): { textBytes: number; images: number } {
  const encoder = new TextEncoder();
  let textBytes = 0;
  let images = 0;
  const walk = (node: unknown) => {
    if (node === null || typeof node !== 'object') return;
    const { type, text, attrs, content } = node as { type?: unknown; text?: unknown; attrs?: { caption?: unknown; title?: unknown }; content?: unknown };
    if (typeof text === 'string') textBytes += encoder.encode(text).length;
    if (type === 'image') {
      images += 1;
      if (typeof attrs?.caption === 'string') textBytes += encoder.encode(attrs.caption).length;
    }
    if (type === 'video' && typeof attrs?.title === 'string') textBytes += encoder.encode(attrs.title).length;
    if (Array.isArray(content)) content.forEach(walk);
  };
  if (value && typeof value === 'object' && Array.isArray((value as { blocks?: unknown }).blocks)) (value as { blocks: unknown[] }).blocks.forEach(walk);
  return { textBytes, images };
}
