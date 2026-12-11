import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { clampText, fontCodepoints, previewPalette, previewText, titleSize } from '@/ui/share/preview-text';

// План KB1, решение 8 (KB1-г): картинка превью ссылки. Библиотека картинок (next/og) за знаком, которого нет в шрифте,
// идёт в Google Fonts и на CDN эмодзи: текст картинки оставляет только знаки шрифта бренда, внешних запросов нет.

const bold = readFileSync(join(process.cwd(), 'docs/brand/fonts/Montserrat/Montserrat_700Bold.ttf'));
const has = fontCodepoints(bold);
const code = (s: string) => s.codePointAt(0)!;

test('brand font covers Russian, Uzbek Latin and Cyrillic, but not emoji or CJK', () => {
  for (const ch of 'AzЯяЁёЎўҚқҒғҲҳõğşçÕĞŞÇ«»…0123456789?!.,:;()') expect(has.has(code(ch)), ch).toBe(true);
  for (const ch of ['😀', '中', '\u{1F44D}']) expect(has.has(code(ch)), ch).toBe(false);
});

test('preview text keeps only glyphs of the font and collapses spaces', () => {
  expect(previewText('Остаток  не\nсходится 😀👍', has)).toBe('Остаток не сходится');
  expect(previewText('Sotuv  bõlimi: oʻzgarish', has)).toMatch(/^Sotuv bõlimi: o.zgarish$/);
  expect(previewText('中文', has)).toBe('');
  // Каждый знак результата есть в шрифте.
  for (const ch of previewText('Склад ✓ ↔ № 5 ➜ «итог» 🙂', has)) expect(has.has(code(ch)), ch).toBe(true);
});

test('long title is cut at a word boundary with an ellipsis', () => {
  expect(clampText('Короткий заголовок', 40)).toBe('Короткий заголовок');
  const long = 'Как сверить остатки склада с данными бухгалтерии после переноса документов между периодами';
  const cut = clampText(long, 50);
  expect(cut.length).toBeLessThanOrEqual(50);
  expect(cut.endsWith('…')).toBe(true);
  expect(long.startsWith(cut.slice(0, -1).trimEnd())).toBe(true);
  expect(clampText('Одноочень'.repeat(10), 20)).toHaveLength(20);
});

test('title size steps down with length', () => {
  const short = titleSize('Склад');
  const middle = titleSize('Как сверить остатки склада с данными бухгалтерии');
  const long = titleSize('Как сверить остатки склада с данными бухгалтерии после переноса документов между периодами');
  expect(short).toBeGreaterThan(middle);
  expect(middle).toBeGreaterThan(long);
});

test('palette comes from the light theme of the design tokens (layer 2 names resolved through layer 1)', () => {
  const css = readFileSync(join(process.cwd(), 'src/ui/tokens.css'), 'utf8');
  const palette = previewPalette(css);
  // Значения из docs/design/smartup-tokens.scss: --pri, --card, --tint, --header.
  expect(palette).toEqual({ background: '#027CAA', text: '#FFFFFF', accent: '#E2F4FB', band: '#072030', bandText: '#FFFFFF' });
  expect(() => previewPalette(':root { --x: 1; }')).toThrow();
});

test('preview image follows the article cache rules: 5 minutes at the edge without a query, no-store with one', async () => {
  const { getPathMatch } = await import('next/dist/shared/lib/router/utils/path-match');
  const { EDGE_CACHE_HEADER, edgeCacheOverride, staticHeaderRules } = await import('@/security/csp');
  const edge = (path: string) =>
    staticHeaderRules(['ru', 'uz', 'en'])
      .filter((rule) => !rule.has && getPathMatch(rule.source, { strict: true, removeUnnamedParams: true })(path) !== false)
      .flatMap((rule) => rule.headers)
      .filter((header) => header.key === EDGE_CACHE_HEADER)
      .at(-1)?.value;
  for (const path of ['/ru/kb/opengraph-image-1x2y3z', '/uz/kb/a/12-ostatok/opengraph-image-1x2y3z', '/en/kb/s/3-sklad/opengraph-image-1x2y3z']) {
    expect(edge(path), path).toBe('max-age=300');
    expect(edge(path), path).toBe(edge('/ru/kb/a/12-ostatok'));
    // Next.js ставит в og:image адрес со строкой ?<хеш сборки>: такой ключ сброс по адресу не снимает, Cloudflare его
    // не кеширует (docs/ops/cloudflare-kb-cache.md), прокси отвечает no-store, как у статьи со строкой запроса.
    expect(edgeCacheOverride(path, '?a1b2c3d4', new Headers()), path).toBe('no-store');
  }
});
