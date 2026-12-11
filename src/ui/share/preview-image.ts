import 'server-only';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { createElement as h } from 'react';
import { clampText, fontCodepoints, previewPalette, previewText, TITLE_MAX, titleSize } from './preview-text';

// Картинка превью ссылки на открытую справку (план KB1, решение 8; ответ владельца на вопрос 2): логотип Smartup,
// раздел и заголовок на фоне цвета бренда, внизу полоса с названием справки. Без Теза (решение 8 плана). Картинку
// собирает сервер при запросе: файлы opengraph-image маршрутов главной, раздела и статьи.
//
// Источники оформления. Логотип и шрифт только из пакета бренда docs/brand (логотип для светлого и цветного фона,
// BRAND-GUIDE.md, раздел 6; Montserrat 700 и 600). Цвета из токенов src/ui/tokens.css (previewPalette). Размеры
// заданы здесь: next/og рисует картинку 1200x630 без CSS и переменных, шкала токенов экрана к ней не подходит.
// Файлы читаются с диска по пути от корня проекта, как в документации Next.js (opengraph-image, "local assets"):
// сборка переносит их в образ по трассировке файлов. Внешних запросов нет: текст проходит previewText.
//
// Разметка картинки строится вызовами createElement со свойством style: это описание для next/og, которое
// превращается в PNG на сервере. В HTML страницы оно не попадает, политику CSP (запрет встроенных стилей) не задевает.

export const PREVIEW_SIZE = { width: 1200, height: 630 } as const;

const LOGO = { width: 1085, height: 313 } as const;
const LAYOUT = { pad: 72, top: 60, bottom: 48, logoHeight: 60, eyebrow: 32, eyebrowGap: 20, band: 96, bandText: 30, lineHeight: 1.15 } as const;
const EYEBROW_MAX = 60;
const FOOTER_MAX = 56;

type Assets = { bold: Buffer; semi: Buffer; logo: string; glyphs: Set<number>; palette: ReturnType<typeof previewPalette> };

let assets: Promise<Assets> | undefined;

function loadAssets(): Promise<Assets> {
  assets ??= (async () => {
    const [bold, semi, logo, tokens] = await Promise.all([
      readFile(join(process.cwd(), 'docs/brand/fonts/Montserrat/Montserrat_700Bold.ttf')),
      readFile(join(process.cwd(), 'docs/brand/fonts/Montserrat/Montserrat_600SemiBold.ttf')),
      readFile(join(process.cwd(), 'docs/brand/logo/smartup-logo-dark-bg.png')),
      readFile(join(process.cwd(), 'src/ui/tokens.css'), 'utf8'),
    ]);
    const semiGlyphs = fontCodepoints(semi);
    const glyphs = new Set([...fontCodepoints(bold)].filter((point) => semiGlyphs.has(point)));
    return { bold, semi, logo: `data:image/png;base64,${logo.toString('base64')}`, glyphs, palette: previewPalette(tokens) };
  })().catch((error: unknown) => {
    assets = undefined;
    throw error;
  });
  return assets;
}

export type PreviewCard = {
  /** Крупно: заголовок статьи, название раздела или справки. */
  title: string;
  /** Над заголовком: раздел статьи или родитель раздела. */
  eyebrow?: string | null;
  /** В полосе снизу: название справки или подзаголовок главной. */
  footer: string;
};

/** PNG 1200x630 для og:image и twitter:image. */
export async function previewImage(card: PreviewCard): Promise<ImageResponse> {
  const { bold, semi, logo, glyphs, palette } = await loadAssets();
  const title = clampText(previewText(card.title, glyphs), TITLE_MAX);
  const eyebrow = card.eyebrow ? clampText(previewText(card.eyebrow, glyphs), EYEBROW_MAX) : '';
  const footer = clampText(previewText(card.footer, glyphs), FOOTER_MAX);
  const logoWidth = Math.round((LAYOUT.logoHeight * LOGO.width) / LOGO.height);

  const main = h(
    'div',
    { style: { display: 'flex', flexDirection: 'column', justifyContent: 'space-between', flexGrow: 1, padding: `${LAYOUT.top}px ${LAYOUT.pad}px ${LAYOUT.bottom}px` } },
    h('img', { src: logo, width: logoWidth, height: LAYOUT.logoHeight, alt: '' }),
    h(
      'div',
      { style: { display: 'flex', flexDirection: 'column' } },
      eyebrow ? h('div', { style: { fontSize: LAYOUT.eyebrow, fontWeight: 600, color: palette.accent, marginBottom: LAYOUT.eyebrowGap } }, eyebrow) : null,
      h('div', { style: { fontSize: titleSize(title), fontWeight: 700, color: palette.text, lineHeight: LAYOUT.lineHeight, wordBreak: 'break-word' } }, title),
    ),
  );
  const band = h(
    'div',
    { style: { display: 'flex', alignItems: 'center', height: LAYOUT.band, padding: `0 ${LAYOUT.pad}px`, background: palette.band, color: palette.bandText, fontSize: LAYOUT.bandText, fontWeight: 600 } },
    footer,
  );
  const root = h('div', { style: { display: 'flex', flexDirection: 'column', width: '100%', height: '100%', background: palette.background, fontFamily: 'Montserrat' } }, main, band);

  return new ImageResponse(root, {
    ...PREVIEW_SIZE,
    fonts: [
      { name: 'Montserrat', data: bold, weight: 700, style: 'normal' },
      { name: 'Montserrat', data: semi, weight: 600, style: 'normal' },
    ],
  });
}

/** Нет страницы: 404 без хранения, как у "не найдено" открытой справки. */
export function previewNotFound(): Response {
  return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
}
