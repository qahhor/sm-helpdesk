import type { Locale } from '@/i18n/locales';
import type { FeedItem } from './core/feed';
import { absoluteUrl, publicArticlePath, publicFeedPath, publicHomePath, publicReleaseFeedPath, publicReleasePath, publicReleasesPath } from './urls';

// Модуль hdk: построитель ленты RSS 2.0 (веха K3, задача Г2; KB-30, K-I10). Чистая функция без базы и без
// server-only: её же возьмёт лента релизов K6. Адреса строит только urls.ts.
//
// Текст записи это заголовок и "Коротко" публичной копии, ничего больше. Разметка экранируется, знаки, недопустимые в
// XML 1.0, выбрасываются: иначе читатель ленты откажется её разбирать. Идентификатор записи (guid) это адрес статьи по
// одному номеру (/ru/kb/a/42): он не меняется при смене заголовка и сам ведёт перенаправлением на действующий адрес.

/** Канал ленты: адрес портала, язык и тексты канала (из messages/*.json, их подставляет маршрут). */
export type FeedChannel = { base: string; locale: Locale; title: string; description: string; /** Адрес на своём домене базы (план HDK3, Д5); на портале не задан. */ path?: (path: string) => string };

/** Знаки вне XML 1.0: управляющие, кроме табуляции, перевода строки и возврата каретки; U+FFFE, U+FFFF; одиночные половины суррогатной пары. */
const NOT_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

/** Текст для элемента или атрибута XML. */
export function xmlText(value: string): string {
  return value.replace(NOT_XML, '').replace(/[&<>"']/g, (ch) => ENTITIES[ch]!);
}

const element = (name: string, value: string, attrs = '') => `<${name}${attrs}>${xmlText(value)}</${name}>`;

export function buildRss(channel: FeedChannel, items: readonly FeedItem[]): string {
  const path = channel.path ?? ((value: string) => value);
  return renderFeed(channel, path(publicHomePath(channel.locale)), publicFeedPath(channel.locale), items.map((item) => ({
    ...item, path: path(publicArticlePath(item.locale, item.number, item.slug)), guid: path(publicArticlePath(item.locale, item.number, '')),
  })));
}

export function buildReleaseRss(channel: FeedChannel, releases: readonly {version: string; releasedAt: string; title: string; intro: string}[]): string {
  return renderFeed(channel, publicReleasesPath(channel.locale), publicReleaseFeedPath(channel.locale), releases.map((r) => ({
    title: r.title, summary: r.intro, path: publicReleasePath(channel.locale, r.version), guid: publicReleasePath(channel.locale, r.version), publishedOn: new Date(`${r.releasedAt}T00:00:00Z`),
  })));
}

function renderFeed(channel: FeedChannel, homePath: string, feedPath: string, items: readonly {title: string; summary: string; path: string; guid: string; publishedOn: Date}[]): string {
  const home = absoluteUrl(channel.base, homePath);
  const self = absoluteUrl(channel.base, feedPath);
  const newest = items.reduce<Date | null>((max, item) => (max === null || item.publishedOn > max ? item.publishedOn : max), null);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '<channel>',
    element('title', channel.title),
    element('link', home),
    element('description', channel.description),
    element('language', channel.locale),
    `<atom:link href="${xmlText(self)}" rel="self" type="application/rss+xml"/>`,
    ...(newest ? [element('lastBuildDate', newest.toUTCString())] : []),
  ];
  for (const item of items) {
    lines.push(
      '<item>',
      element('title', item.title),
      element('link', absoluteUrl(channel.base, item.path)),
      element('guid', absoluteUrl(channel.base, item.guid), ' isPermaLink="true"'),
      element('description', item.summary),
      element('pubDate', item.publishedOn.toUTCString()),
      '</item>',
    );
  }
  lines.push('</channel>', '</rss>', '');
  return lines.join('\n');
}
