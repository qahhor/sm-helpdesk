import { expect, test } from 'vitest';
import { LOCALES } from '@/i18n/locales';
import { ARTICLE_NUMBER_MAX } from '@/modules/hdk/pref';
import { parseSolutionRef, solutionSlug } from '@/modules/hdk/slug';
import {
  absoluteUrl,
  articleRef,
  helpArticlePath,
  helpSectionPath,
  parseSectionRef,
  publicArticlePath,
  publicFeedPath,
  publicHomePath,
  publicPrintPath,
  publicSectionPath,
} from '@/modules/hdk/urls';
import { KB_SLUG_TITLES } from '../helpers/kb-slug-titles';

// Веха K3, задача 0 (решение 1 плана K3): один построитель адресов справки. Адрес статьи входит в ключ кеша Cloudflare,
// поэтому страницы, лента, очередь сброса кеша и поиск K4 строят его только этими функциями.

test('article path matches app.kb_slug address for the title set', () => {
  // Набор тот же, на котором интеграционный тест 0174 сверяет app.kb_slug с solutionSlug: адрес из построителя равен
  // адресу, который база пишет в публичную копию.
  let number = 1001;
  for (const title of KB_SLUG_TITLES) {
    const slug = solutionSlug(title);
    for (const locale of LOCALES) {
      const path = publicArticlePath(locale, number, slug);
      expect(path, title).toBe(`/${locale}/kb/a/${number}-${slug}`);
      expect(path, title).toMatch(/^\/(ru|uz|en)\/kb\/a\/[1-9]\d*-[a-z0-9]+(?:-[a-z0-9]+)*$/);
      // Страница находит статью по той же части адреса, что построил построитель.
      expect(parseSolutionRef(path.slice(`/${locale}/kb/a/`.length)), title).toEqual({ number, slug });
      expect(helpArticlePath(locale, number, slug), title).toBe(`/${locale}/help/a/${number}-${slug}`);
      expect(publicPrintPath(locale, number, slug), title).toBe(`${path}/print`);
    }
    number += 1;
  }
  expect(articleRef(1001, 'kak-otkryt-otchyot')).toBe('1001-kak-otkryt-otchyot');
  // Адрес без slug (номер из старой ссылки): страница перенаправит на полный.
  expect(articleRef(1001, '')).toBe('1001');
  expect(publicArticlePath('ru', ARTICLE_NUMBER_MAX, 'x')).toBe(`/ru/kb/a/${ARTICLE_NUMBER_MAX}-x`);
});

test('section, home and feed paths keep the locale first and the number before the slug', () => {
  expect(publicHomePath('uz')).toBe('/uz/kb');
  expect(publicFeedPath('en')).toBe('/en/kb/feed.xml');
  expect(publicSectionPath('ru', 12, 'kassa')).toBe('/ru/kb/s/12-kassa');
  expect(helpSectionPath('ru', 12, 'kassa')).toBe('/ru/help/s/12-kassa');
  // У раздела без названия на языке slug пустой (значение по умолчанию hdk_section_translations.slug).
  expect(publicSectionPath('ru', 12, '')).toBe('/ru/kb/s/12');
  expect(parseSectionRef('12-kassa')).toEqual({ number: 12, slug: 'kassa' });
  expect(parseSectionRef('12')).toEqual({ number: 12, slug: '' });
  expect(parseSectionRef(String(ARTICLE_NUMBER_MAX))).toEqual({ number: ARTICLE_NUMBER_MAX, slug: '' });
});

test('parseSectionRef rejects zero, overflow, uppercase and path separators', () => {
  const bad = [
    '',
    '0',
    '0-kassa',
    '012-kassa',
    '-12',
    '9999999999999-kassa',
    String(ARTICLE_NUMBER_MAX + 1),
    '99999999999999999999999',
    '1e3',
    '12-Kassa',
    '12-KASSA',
    '12-касса',
    '12-',
    '12--kassa',
    '12-kassa-',
    '12-a/b',
    '12/kassa',
    '12-a\\b',
    '12-a%2Fb',
    '12-a%2fb',
    '..',
    '12-kassa.md',
    '12-kassa?x=1',
    ' 12-kassa',
    '12-kassa\n',
  ];
  for (const ref of bad) expect(parseSectionRef(ref), JSON.stringify(ref)).toBeNull();
});

test('absoluteUrl never doubles slashes', () => {
  const want = 'https://hub.example.uz/ru/kb/a/1001-x';
  for (const base of ['https://hub.example.uz', 'https://hub.example.uz/', 'https://hub.example.uz//'])
    for (const path of ['/ru/kb/a/1001-x', 'ru/kb/a/1001-x', '//ru/kb/a/1001-x', '/ru//kb/a///1001-x']) expect(absoluteUrl(base, path), `${base} + ${path}`).toBe(want);
  expect(absoluteUrl('https://hub.example.uz/', '/')).toBe('https://hub.example.uz/');
  expect(absoluteUrl('https://hub.example.uz', '')).toBe('https://hub.example.uz/');
  // Двойная косая черта в начале пути не уводит на другой узел, строка запроса не трогается.
  expect(new URL(absoluteUrl('https://hub.example.uz', '//evil.example/ru/kb')).host).toBe('hub.example.uz');
  expect(absoluteUrl('https://hub.example.uz/', '/ru/kb/search?q=a//b')).toBe('https://hub.example.uz/ru/kb/search?q=a//b');
  // Каждый адрес построителя даёт с базой ровно одну двойную черту: после схемы.
  for (const path of [publicHomePath('ru'), publicFeedPath('ru'), publicSectionPath('ru', 12, 'kassa'), publicArticlePath('ru', 1001, 'x'), publicPrintPath('ru', 1001, 'x')])
    expect(absoluteUrl('https://hub.example.uz/', path).match(/\/\//g)).toHaveLength(1);
});
