import { expect, test } from 'vitest';
import { buildRss, buildReleaseRss, type FeedChannel } from '@/modules/hdk/feed';
import type { FeedItem } from '@/modules/hdk/core/feed';

// Веха K3, задача Г2 (KB-30, K-I10): построитель ленты RSS 2.0, чистая функция (её же возьмёт лента релизов K6).

const CHANNEL: FeedChannel = { base: 'https://hub.example.com/', locale: 'ru', title: 'Справка Smartup', description: 'Новые и обновлённые статьи' };
const item = (over: Partial<FeedItem> = {}): FeedItem => ({
  number: 42,
  slug: 'kak-otkryt-otchyot',
  locale: 'ru',
  title: 'Как открыть отчёт',
  summary: 'Откройте раздел Отчёты.',
  publishedOn: new Date('2026-11-30T08:15:00Z'),
  ...over,
});

/** Содержимое всех элементов с именем name по порядку (без вложенных тегов). */
const texts = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<${name}(?: [^>]*)?>([^<]*)</${name}>`, 'g'))].map((m) => m[1]);

test('channel has the self link, language and items newest first as given', () => {
  const xml = buildRss(CHANNEL, [item(), item({ number: 7, slug: 'ostatki', title: 'Остатки', publishedOn: new Date('2026-11-01T00:00:00Z') })]);
  expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">')).toBe(true);
  expect(xml).toContain('<atom:link href="https://hub.example.com/ru/kb/feed.xml" rel="self" type="application/rss+xml"/>');
  expect(texts(xml, 'language')).toEqual(['ru']);
  expect(texts(xml, 'link')).toEqual(['https://hub.example.com/ru/kb', 'https://hub.example.com/ru/kb/a/42-kak-otkryt-otchyot', 'https://hub.example.com/ru/kb/a/7-ostatki']);
  expect(texts(xml, 'title')).toEqual(['Справка Smartup', 'Как открыть отчёт', 'Остатки']);
  expect(texts(xml, 'description')).toEqual(['Новые и обновлённые статьи', 'Откройте раздел Отчёты.', 'Откройте раздел Отчёты.']);
  expect(texts(xml, 'pubDate')).toEqual(['Mon, 30 Nov 2026 08:15:00 GMT', 'Sun, 01 Nov 2026 00:00:00 GMT']);
  expect(texts(xml, 'lastBuildDate')).toEqual(['Mon, 30 Nov 2026 08:15:00 GMT']);
  // Без записей лента правильная, без даты сборки.
  const empty = buildRss(CHANNEL, []);
  expect(texts(empty, 'item')).toEqual([]);
  expect(empty).not.toContain('lastBuildDate');
  expect(empty.endsWith('</channel>\n</rss>\n')).toBe(true);
});

test('escapes markup and control characters in titles', () => {
  const hostile = '<script>alert("x")</script> & \'кавычки\' \u0000\u0007\u001b\u000b￾￿\ud800 конец';
  const xml = buildRss({ ...CHANNEL, title: `Справка ${hostile}` }, [item({ title: hostile, summary: `]]> ${hostile}` })]);
  expect(xml).not.toContain('<script>');
  expect(xml).not.toContain(']]>');
  expect(xml).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &apos;кавычки&apos;');
  // Знаки, недопустимые в XML 1.0 (управляющие, кроме табуляции и перевода строки, U+FFFE, U+FFFF, одиночная половина
  // суррогатной пары), выброшены: иначе читатель ленты отказался бы её разбирать.
  expect(xml).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/);
  expect(xml).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/);
  // Перевод строки и табуляция остаются, буквы любого языка тоже.
  expect(buildRss(CHANNEL, [item({ summary: 'Строка\tодин\nдва 😀 oʻzbekcha' })])).toContain('Строка\tодин\nдва 😀 oʻzbekcha');
  // Каждый открытый элемент закрыт: число открывающих и закрывающих тегов совпадает.
  for (const name of ['rss', 'channel', 'item', 'title', 'link', 'guid', 'description', 'pubDate'])
    expect((xml.match(new RegExp(`<${name}[ >]`, 'g')) ?? []).length, name).toBe((xml.match(new RegExp(`</${name}>`, 'g')) ?? []).length);
});

test('guid is stable across a title change', () => {
  const before = buildRss(CHANNEL, [item()]);
  const after = buildRss(CHANNEL, [item({ title: 'Отчёт по складу', slug: 'otchyot-po-skladu' })]);
  expect(texts(before, 'guid')).toEqual(['https://hub.example.com/ru/kb/a/42']);
  expect(texts(after, 'guid')).toEqual(texts(before, 'guid'));
  expect(before).toContain('<guid isPermaLink="true">');
  // Язык входит в идентификатор: узбекская копия той же статьи это другая запись другой ленты.
  expect(texts(buildRss({ ...CHANNEL, locale: 'uz' }, [item({ locale: 'uz' })]), 'guid')).toEqual(['https://hub.example.com/uz/kb/a/42']);
});
test('RSS релизов использует версию для постоянного адреса и экранирует заголовки', () => {
  const xml = buildReleaseRss(CHANNEL, [{version:'4.8.1',releasedAt:'2026-12-03',title:'Заказ & склад',intro:'Новое в заказе'}]);
  expect(xml).toContain('/ru/releases/feed.xml');
  expect(xml).toContain('<guid isPermaLink="true">https://hub.example.com/ru/releases/4.8.1</guid>');
  expect(xml).toContain('Заказ &amp; склад');
});
