// Части картинки превью ссылки (план KB1, решение 8), которые не рисуют: знаки шрифта, текст, размер заголовка, цвета.
//
// Знаки шрифта. Библиотека картинок next/og (@vercel/og) за знаком, которого нет в переданном шрифте, сама идёт в
// Google Fonts, а за эмодзи на CDN jsDelivr, и отправляет туда текст. Внешних запросов у портала нет (CLAUDE.md),
// поэтому текст картинки оставляет только знаки шрифта бренда: их перечень читается из таблицы cmap файла шрифта.

/** Кодовые точки, для которых в шрифте TrueType или OpenType есть глиф (таблица cmap, форматы 4 и 12). */
export function fontCodepoints(font: Uint8Array): Set<number> {
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
  const tables = view.getUint16(4);
  let cmap = -1;
  for (let i = 0; i < tables; i++) {
    const record = 12 + i * 16;
    if (String.fromCharCode(font[record]!, font[record + 1]!, font[record + 2]!, font[record + 3]!) === 'cmap') cmap = view.getUint32(record + 8);
  }
  if (cmap < 0) throw new Error('В шрифте нет таблицы cmap');
  // Подтаблица Unicode: полный набор (3, 10 или 0, 4) лучше основной плоскости (3, 1 или 0, 3).
  let best = -1;
  let rank = 0;
  for (let i = 0; i < view.getUint16(cmap + 2); i++) {
    const record = cmap + 4 + i * 8;
    const key = `${view.getUint16(record)}.${view.getUint16(record + 2)}`;
    const r = key === '3.10' || key === '0.4' ? 2 : key === '3.1' || key === '0.3' ? 1 : 0;
    if (r > rank) [best, rank] = [cmap + view.getUint32(record + 4), r];
  }
  if (best < 0) throw new Error('В шрифте нет подтаблицы Unicode');
  const points = new Set<number>();
  const format = view.getUint16(best);
  if (format === 12) {
    const groups = view.getUint32(best + 12);
    for (let g = 0; g < groups; g++) {
      const at = best + 16 + g * 12;
      const [start, end, glyph] = [view.getUint32(at), view.getUint32(at + 4), view.getUint32(at + 8)];
      for (let c = start; c <= end; c++) if (glyph + (c - start) !== 0) points.add(c);
    }
  } else if (format === 4) {
    const segments = view.getUint16(best + 6) / 2;
    const ends = best + 14;
    const starts = ends + segments * 2 + 2;
    const deltas = starts + segments * 2;
    const offsets = deltas + segments * 2;
    for (let s = 0; s < segments; s++) {
      const [start, end] = [view.getUint16(starts + s * 2), view.getUint16(ends + s * 2)];
      const [delta, offset] = [view.getInt16(deltas + s * 2), view.getUint16(offsets + s * 2)];
      for (let c = start; c <= end && c !== 0xffff; c++) {
        const raw = offset === 0 ? c : view.getUint16(offsets + s * 2 + offset + (c - start) * 2);
        const glyph = offset !== 0 && raw === 0 ? 0 : (raw + delta) & 0xffff;
        if (glyph !== 0) points.add(c);
      }
    }
  } else throw new Error(`Формат cmap ${format} не поддерживается`);
  return points;
}

// Апострофы узбекской латиницы (oʻ, gʻ) и кавычки: замена на тот, что есть в шрифте.
const APOSTROPHES = /[ʻʼ‘’`´]/gu;

/** Текст для картинки: только знаки шрифта, апострофы приведены, пробелы схлопнуты. */
export function previewText(text: string, glyphs: ReadonlySet<number>): string {
  const apostrophe = ['ʻ', '’', "'"].find((ch) => glyphs.has(ch.codePointAt(0)!)) ?? '';
  let out = '';
  for (const ch of text.normalize('NFC').replace(APOSTROPHES, apostrophe)) {
    if (/\s/u.test(ch)) out += ' ';
    else if (glyphs.has(ch.codePointAt(0)!)) out += ch;
  }
  return out.replace(/ {2,}/g, ' ').trim();
}

/** Не длиннее max знаков: длинный текст обрезается по границе слова, в конце многоточие. */
export function clampText(text: string, max: number): string {
  const chars = [...text];
  if (chars.length <= max) return text;
  const head = chars.slice(0, max - 1).join('');
  const space = head.lastIndexOf(' ');
  const cut = space >= max / 2 ? head.slice(0, space) : head;
  return cut.replace(/[\s.,:;!?-]+$/u, '') + '…';
}

/** Длина заголовка картинки в знаках: больше обрезается (около четырёх строк самым мелким размером). */
export const TITLE_MAX = 110;

/** Размер заголовка в пикселях картинки 1200x630: чем длиннее заголовок, тем мельче, чтобы он поместился. */
export function titleSize(title: string): number {
  const length = [...title].length;
  return length <= 32 ? 76 : length <= 64 ? 62 : 52;
}

export type PreviewPalette = { background: string; text: string; accent: string; band: string; bandText: string };

// Смысловые имена слоя 2 (src/ui/tokens.css), значения слоя 1 из docs/design/smartup-tokens.scss. В картинке next/og
// переменных CSS нет, поэтому значения читаются из файла токенов, светлая тема.
const PALETTE_TOKENS: Record<keyof PreviewPalette, string> = {
  background: '--color-primary',
  text: '--color-primary-foreground',
  accent: '--color-selected',
  band: '--color-header',
  bandText: '--color-header-foreground',
};

/** Цвета картинки из текста src/ui/tokens.css: объявления светлой темы, ссылки var() раскрываются. */
export function previewPalette(css: string): PreviewPalette {
  const values = new Map<string, string>();
  for (const block of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    // Селектор блока: текст после последнего правила без фигурных скобок (@custom-variant ...;).
    if (block[1]!.split(';').at(-1)!.includes('.dark')) continue;
    for (const decl of block[2]!.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) values.set(decl[1]!, decl[2]!.trim());
  }
  const resolve = (name: string, depth = 0): string => {
    const value = values.get(name);
    if (value === undefined || depth > 8) throw new Error(`Токен ${name} не найден`);
    const ref = /^var\((--[\w-]+)\)$/.exec(value);
    return ref ? resolve(ref[1]!, depth + 1) : value;
  };
  return Object.fromEntries(Object.entries(PALETTE_TOKENS).map(([key, token]) => [key, resolve(token)])) as PreviewPalette;
}
