import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { HELP_SITE_ACCENTS, HELP_SITE_CODE_PATTERN } from '@/modules/hdk/api/constants';
import type { DiscoveryPage } from '@/modules/hdk/core/discovery';
import { llmsIndex, siteSitemap } from '@/modules/hdk/discovery';
import { publicSiteLlmsPath, publicSitePath, publicSiteSitemapPath } from '@/modules/hdk/urls';
import { SiteBand, siteAccentClass } from '@/ui/reader/SiteBand';

// Отдельные справки (EXT1-4d, KX-2; решение 0347): адрес справки, её карта сайта одним файлом на все языки, llms.txt
// со своим названием и главной, полоса только из цветов токенов.

const BASE = 'https://hub.example.test';

test('адрес справки: латиница с буквы, от двух знаков, без слов, занятых адресами справки', () => {
  for (const code of ['partners', 'b2', 'dealer-help']) expect(HELP_SITE_CODE_PATTERN.test(code), code).toBe(true);
  for (const code of ['p', 'Partners', '1st', 'search', 'releases', 'feed', 'a'.repeat(31), 'with space', 'a_b']) expect(HELP_SITE_CODE_PATTERN.test(code), code).toBe(false);
  expect(publicSitePath('uz', 'partners')).toBe('/uz/kb/partners');
  expect(publicSiteSitemapPath('partners')).toBe('/sites/partners/sitemap.xml');
  expect(publicSiteLlmsPath('partners')).toBe('/sites/partners/llms.txt');
});

test('карта справки: один urlset со страницами всех языков и их языковыми версиями', () => {
  const pages: DiscoveryPage[] = [
    { key: 'site-partners', locale: 'ru', path: '/ru/kb/partners', title: 'partners' },
    { key: 'site-partners', locale: 'en', path: '/en/kb/partners', title: 'partners' },
    { key: 'article-7', locale: 'ru', path: '/ru/kb/a/7-dogovor', title: 'Договор' },
  ];
  const xml = siteSitemap(BASE, pages);
  expect(xml.startsWith('<?xml')).toBe(true);
  expect(xml.match(/<urlset/g)).toHaveLength(1);
  expect(xml.match(/<\/urlset>/g)).toHaveLength(1);
  expect(xml).toContain(`<loc>${BASE}/ru/kb/partners</loc>`);
  expect(xml).toContain(`<loc>${BASE}/en/kb/partners</loc>`);
  expect(xml).toContain(`<loc>${BASE}/ru/kb/a/7-dogovor</loc>`);
  expect(xml).toContain('hreflang="en"');
});

test('llms.txt справки: своё название и главная на каждом языке, без указателя на полный текст общей справки', () => {
  const text = llmsIndex(BASE, { sections: [], articles: [{ locale: 'ru', path: '/ru/kb/a/7-dogovor', title: 'Договор партнёра', summary: 'Как подписать.' }] }, { title: 'Партнёры', homePath: (locale) => publicSitePath(locale, 'partners') });
  expect(text.startsWith('# Партнёры\n')).toBe(true);
  expect(text).not.toContain('llms-full.txt');
  expect(text).toContain(`- [Партнёры (ru)](${BASE}/ru/kb/partners)`);
  expect(text).toContain(`- [Договор партнёра](${BASE}/ru/kb/a/7-dogovor.md): Как подписать.`);
  expect(llmsIndex(BASE, { sections: [], articles: [] })).toContain('llms-full.txt');
});

test('полоса справки: цвет только из пар токенов, неизвестный цвет даёт фирменный, ссылка на главную справки', () => {
  for (const accent of HELP_SITE_ACCENTS) expect(siteAccentClass(accent)).toMatch(/^bg-[a-z-]+ text-[a-z-]+$/);
  expect(siteAccentClass('red')).toBe(siteAccentClass('brand'));
  const html = renderToStaticMarkup(<SiteBand name="Партнёры" href="/ru/kb/partners" accent="teal" search={<span>поиск</span>} />);
  expect(html).toContain('data-accent="teal"');
  expect(html).toContain('data-home-search=""');
  expect(html).toContain('href="/ru/kb/partners"');
  expect(html).toContain('bg-label-teal-bg');
});
