import { readFileSync } from 'node:fs';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { headingAnchors } from '@/modules/hdk/api/doc-rules';
import { parseSolutionDoc, safeParseSolutionDoc, type SolutionDoc } from '@/modules/hdk/doc-schema';
import { discoveryResponse, languageLinks, languageSitemap, llmsIndex } from '@/modules/hdk/discovery';
import { DocView, type DocViewLabels } from '@/ui/doc/DocView';
import { fromEditorJson } from '@/ui/doc/editor/convert';
import { docOutline, TOC_MIN_HEADINGS } from '@/ui/doc/outline';
import { ArticleHeader } from '@/ui/reader/ArticleHeader';
import { ArticleToc } from '@/ui/reader/ArticleToc';
import { Breadcrumbs } from '@/ui/reader/Breadcrumbs';
import { SignInLink } from '@/ui/reader/AccountLink';
import { articleGraph, homeGraph, sectionGraph } from '@/ui/reader/StructuredData';
import { VisitorAsk } from '@/ui/reader/VisitorAsk';
import { articleImageUrl } from '@/ui/share/open-graph';
import { cutByWord, searchDescription, sectionMetaDescription } from '@/ui/share/search-description';
import { checkContrast } from '../../scripts/checks/contrast.mjs';

// IMP2-б и IMP2-в (план docs/archive/plans/IMP2.md, решения 6-13 и вопрос 1, вариант А): вторая очередь открытой справки по
// оценке 11.12.2026 (P2 8-11, 15, 17, 18; P3 19-23) и узбекский для поисковиков. Без браузера: разметка компонентов,
// чистые функции адресов, разметки и описаний.

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, ...props }: ComponentProps<'a'> & { href: string }) => <a href={href} {...props} />,
  useLocale: () => 'ru',
  usePathname: () => '/kb/a/12-ostatki',
}));

const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const labels: DocViewLabels = { warning: 'Внимание', info: 'Заметка', step: (n) => `Шаг ${n}` };
let serial = 0;
const id = () => `i2${String(++serial).padStart(9, '0')}`;
const text = (value: string) => ({ type: 'text' as const, text: value });
const h = (level: 2 | 3, value: string, blockId = id()) => ({ type: 'heading' as const, attrs: { id: blockId, level }, content: [text(value)] });
const p = (value: string) => ({ type: 'paragraph' as const, attrs: { id: id() }, content: [text(value)] });
const img = (over: Record<string, unknown> = {}) => ({ type: 'image' as const, attrs: { id: id(), fileId: '019ab8c0-0000-7000-8000-00000000000' + (serial % 10), alt: 'Снимок', ...over } });
const doc = (blocks: unknown[]): SolutionDoc => parseSolutionDoc({ version: 1, blocks });

// ---------------------------------------------------------------------------------------------------------------------
// 7. Якоря и оглавление
// ---------------------------------------------------------------------------------------------------------------------

test('якорь заголовка из транслита текста, совпадение получает суффикс, пустой и служебный: запасной id', () => {
  const blocks = doc([h(2, 'Как настроить склад', 'h2a00000001'), p('Текст'), h(2, 'Как настроить склад', 'h2a00000002'), p('Ещё'), h(3, 'Õzbekça sozlaş', 'h3a00000001'), p('Matn'), h(2, '!!!', 'h2a00000003'), p('Пусто'), h(2, 'Main', 'h2a00000004'), p('Да')]).blocks;
  const anchors = headingAnchors(blocks, ['main']);
  expect(anchors.get('h2a00000001')).toBe('kak-nastroit-sklad');
  expect(anchors.get('h2a00000002')).toBe('kak-nastroit-sklad-2');
  // Новая запись узбекской латиницы даёт тот же адрес, что старая (решение 0295).
  expect(anchors.get('h3a00000001')).toBe('ozbekcha-sozlash');
  expect(anchors.get('h2a00000003')).toBe('b-h2a00000003');
  expect(anchors.get('h2a00000004')).toBe('main-2');
});

test('DocView: читаемый id у заголовка, прежний якорь b-{id} сохранён вторым элементом', () => {
  const markup = html(<DocView doc={doc([h(2, 'Что видит пользователь', 'h2b00000001'), p('Текст')])} labels={labels} />);
  expect(markup).toMatch(/<h2[^>]*id="chto-vidit-polzovatel"/);
  expect(markup).toContain('id="b-h2b00000001"');
});

test('ссылка "скопировать ссылку на раздел" только у h2 и только по запросу страницы, с текстом для экранного доступа', () => {
  const article = doc([h(2, 'Первый шаг'), p('Текст'), h(3, 'Подробно'), p('Ещё')]);
  const plain = html(<DocView doc={article} labels={labels} />);
  expect(plain).not.toContain('data-heading-link');
  const linked = html(<DocView doc={article} labels={labels} headingLinks={{ label: 'Копировать ссылку', copied: 'Ссылка скопирована' }} />);
  expect((linked.match(/data-heading-link=""/g) ?? []).length).toBe(1);
  expect(linked).toMatch(/<button[^>]*type="button"[^>]*aria-describedby="pervyy-shag"/);
  expect(linked).toContain('<span class="sr-only">Копировать ссылку</span>');
  expect(linked).toMatch(/data-heading-link=""[^>]*class="[^"]*print:hidden/);
});

test('оглавление: только видимые h2 по порядку, с трёх заголовков, по якорям DocView', () => {
  const blocks = [h(2, 'Первый'), p('a'), h(2, 'Пустой раздел'), h(2, 'Второй'), p('b'), h(3, 'Подзаголовок'), p('c'), h(2, 'Третий'), p('d')];
  const outline = docOutline(doc(blocks), { hideEmptySections: true });
  expect(outline.filter((item) => item.level === 2).map((item) => item.text)).toEqual(['Первый', 'Второй', 'Третий']);
  expect(TOC_MIN_HEADINGS).toBe(3);
  const toc = html(<ArticleToc label="Содержание" items={outline} />);
  expect(toc).toMatch(/<nav[^>]*aria-label="Содержание"[^>]*data-testid="reader-toc"/);
  expect(toc).toContain('href="#pervyy"');
  expect(toc).toContain('href="#vtoroy"');
  expect(toc).not.toContain('Подзаголовок');
  // Сбоку только от ширины ноутбука, прилипает, на бумаге не печатается.
  expect(toc).toMatch(/class="[^"]*hidden[^"]*laptop:block[^"]*print:hidden/);
  expect(toc).toContain('sticky');
  const two = docOutline(doc([h(2, 'Один'), p('a'), h(2, 'Два'), p('b')]), { hideEmptySections: true });
  expect(html(<ArticleToc label="Содержание" items={two} />)).toBe('');
  // Оглавление и DocView дают одинаковые якоря.
  const markup = html(<DocView doc={doc(blocks)} labels={labels} hideEmptySections />);
  for (const item of outline) expect(markup).toContain(`id="${item.anchor}"`);
});

// ---------------------------------------------------------------------------------------------------------------------
// 8. Картинки
// ---------------------------------------------------------------------------------------------------------------------

test('блок картинки: необязательные целые width и height, редактор не сохраняет пустые', () => {
  expect(safeParseSolutionDoc({ version: 1, blocks: [img({ width: 640, height: 480 })] }).success).toBe(true);
  expect(safeParseSolutionDoc({ version: 1, blocks: [img()] }).success).toBe(true);
  expect(safeParseSolutionDoc({ version: 1, blocks: [img({ width: 0, height: 480 })] }).success).toBe(false);
  expect(safeParseSolutionDoc({ version: 1, blocks: [img({ width: 1.5, height: 480 })] }).success).toBe(false);
  expect(safeParseSolutionDoc({ version: 1, blocks: [img({ width: null, height: null })] }).success).toBe(false);
  const saved = fromEditorJson({ type: 'doc', content: [{ type: 'image', attrs: { id: 'img00000001', fileId: '019ab8c0-0000-7000-8000-000000000001', alt: 'a', caption: null, width: null, height: null } }] });
  expect(saved.blocks[0]).toEqual({ type: 'image', attrs: { id: 'img00000001', fileId: '019ab8c0-0000-7000-8000-000000000001', alt: 'a' } });
  const sized = fromEditorJson({ type: 'doc', content: [{ type: 'image', attrs: { id: 'img00000002', fileId: '019ab8c0-0000-7000-8000-000000000002', alt: 'a', width: 800, height: 600 } }] });
  expect(sized.blocks[0]).toMatchObject({ attrs: { width: 800, height: 600 } });
});

test('картинка с размерами выводит width и height; первая без ленивой загрузки и с высоким приоритетом, остальные lazy', () => {
  const article = doc([p('Текст'), img({ width: 640, height: 480 }), { type: 'step', attrs: { id: id() }, content: [p('Шаг'), img()] }]);
  const markup = html(<DocView doc={article} labels={labels} imageSrc={(fileId) => `/f/${fileId}`} />);
  const images = markup.match(/<img[^>]*>/g) ?? [];
  expect(images).toHaveLength(2);
  expect(images[0]).toMatch(/width="640"/);
  expect(images[0]).toMatch(/height="480"/);
  expect(images[0]).toMatch(/loading="eager"/);
  expect(images[0]).toMatch(/fetchPriority="high"/i);
  expect(images[1]).not.toMatch(/width=/);
  expect(images[1]).toMatch(/loading="lazy"/);
  expect(images[1]).not.toMatch(/fetchPriority/i);
  // Высота подстраивается под ширину: размеры дают место, картинка не растягивается.
  expect(images[0]).toMatch(/class="[^"]*h-auto/);
});

// ---------------------------------------------------------------------------------------------------------------------
// 6. Разметка для поисковиков и AI
// ---------------------------------------------------------------------------------------------------------------------

const site = { base: 'https://hub.test', homeUrl: 'https://hub.test/ru/kb', siteName: 'Справка Smartup', imageUrl: 'https://hub.test/ru/kb/a/12-ostatki/opengraph-image-abc' };
const sample = { type: 'solution' as const, title: 'Остаток не списывается', summary: 'Коротко', locale: 'ru' as const, publishedOn: new Date('2026-12-01T10:00:00Z'), firstPublishedOn: new Date('2026-11-01T10:00:00Z'), productVersion: null, doc: { version: 1 as const, blocks: [] } };

test('TechArticle: автор и издатель Smartup с логотипом, дата первой публикации, страница, картинка, часть сайта', () => {
  const [article] = articleGraph(sample, 'https://hub.test/ru/kb/a/12-ostatki', site);
  expect(article).toMatchObject({
    '@type': 'TechArticle',
    datePublished: '2026-11-01T10:00:00.000Z',
    dateModified: '2026-12-01T10:00:00.000Z',
    mainEntityOfPage: { '@type': 'WebPage', '@id': 'https://hub.test/ru/kb/a/12-ostatki' },
    image: site.imageUrl,
    isPartOf: { '@type': 'WebSite', '@id': 'https://hub.test/ru/kb#website', name: 'Справка Smartup', url: 'https://hub.test/ru/kb' },
  });
  for (const key of ['author', 'publisher'])
    expect((article as Record<string, unknown>)[key]).toMatchObject({ '@type': 'Organization', name: 'Smartup', url: 'https://smartup24.com', logo: { '@type': 'ImageObject', url: 'https://hub.test/brand/logo/smartup-logo-light-bg.png' } });
  // Без сведений сайта прежний узел (релизы и старые вызовы).
  expect(articleGraph(sample, 'https://hub.test/x')[0]).not.toHaveProperty('publisher');
});

test('главная: Organization и WebSite с поиском справки (SearchAction)', () => {
  const nodes = homeGraph({ base: 'https://hub.test/', homeUrl: 'https://hub.test/ru/kb', siteName: 'Справка Smartup', locale: 'ru', searchUrl: 'https://hub.test/ru/kb/search' });
  expect(nodes).toEqual([
    expect.objectContaining({ '@type': 'Organization', name: 'Smartup', url: 'https://smartup24.com' }),
    expect.objectContaining({
      '@type': 'WebSite',
      '@id': 'https://hub.test/ru/kb#website',
      url: 'https://hub.test/ru/kb',
      inLanguage: 'ru',
      potentialAction: { '@type': 'SearchAction', target: { '@type': 'EntryPoint', urlTemplate: 'https://hub.test/ru/kb/search?q={search_term_string}' }, 'query-input': 'required name=search_term_string' },
    }),
  ]);
});

test('адрес картинки превью в разметке совпадает с адресом, который строит Next.js', async () => {
  // Внутренний модуль Next.js: сверка правила суффикса адреса картинки маршрута в группе (public).
  const { fillMetadataSegment } = await import('next/dist/lib/metadata/get-metadata-route.js');
  const expected = fillMetadataSegment('/[locale]/(public)/kb/a/[ref]', { locale: 'ru', ref: '12-ostatki' }, 'opengraph-image', false);
  expect(articleImageUrl('https://hub.test', '/ru/kb/a/12-ostatki')).toBe(`https://hub.test${expected}`);
});

// ---------------------------------------------------------------------------------------------------------------------
// 9. llms.txt
// ---------------------------------------------------------------------------------------------------------------------

test('llms.txt: строка на каждую открытую статью со ссылкой на Markdown и "Коротко"', () => {
  const body = llmsIndex('https://hub.test', {
    sections: [{ key: 'section-3', locale: 'ru', path: '/ru/kb/s/3-sklad', title: 'Склад' }],
    articles: [
      { locale: 'ru', path: '/ru/kb/a/12-ostatki', title: 'Остаток [не] списывается', summary: 'Проверьте\nостаток.' },
      { locale: 'uz', path: '/uz/kb/a/12-qoldiq', title: 'Qoldiq', summary: '' },
    ],
  });
  expect(body).toContain('- [Остаток \\[не\\] списывается](https://hub.test/ru/kb/a/12-ostatki.md): Проверьте остаток.');
  expect(body).toContain('- [Qoldiq](https://hub.test/uz/kb/a/12-qoldiq.md)\n');
  expect(body).toContain('- [Склад](https://hub.test/ru/kb/s/3-sklad)');
  expect(body.indexOf('## RU')).toBeLessThan(body.indexOf('Остаток'));
  expect(body.indexOf('## UZ')).toBeLessThan(body.indexOf('Qoldiq'));
});

test('llms.txt и llms-full.txt в кеше на краю, как страницы справки; карты сайта без кеша; стенд закрыт', () => {
  const cached = discoveryResponse('x', 'text/plain', { edgeCache: true });
  expect(cached.headers.get('Cloudflare-CDN-Cache-Control')).toBe('max-age=300');
  expect(cached.headers.get('Cache-Control')).toBe('no-store');
  expect(discoveryResponse('x', 'application/xml').headers.get('Cloudflare-CDN-Cache-Control')).toBe('no-store');
  const before = process.env.PUBLIC_INDEXING;
  process.env.PUBLIC_INDEXING = 'false';
  try {
    expect(discoveryResponse('x', 'text/plain', { edgeCache: true }).headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  } finally {
    if (before === undefined) delete process.env.PUBLIC_INDEXING;
    else process.env.PUBLIC_INDEXING = before;
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// 13. x-default, nofollow, <time>, крошки, печать
// ---------------------------------------------------------------------------------------------------------------------

test('x-default языковых версий и карты сайта ведёт на русскую копию', () => {
  const pages = [
    { key: 'article-1', locale: 'ru' as const, path: '/ru/kb/a/1-a', title: 'A' },
    { key: 'article-1', locale: 'uz' as const, path: '/uz/kb/a/1-a', title: 'A' },
  ];
  expect(languageLinks('https://hub.test', pages)).toEqual({ ru: 'https://hub.test/ru/kb/a/1-a', uz: 'https://hub.test/uz/kb/a/1-a', 'x-default': 'https://hub.test/ru/kb/a/1-a' });
  // Без русской копии x-default нет: поисковик сам выберет из оставшихся.
  expect(languageLinks('https://hub.test', pages.slice(1))).not.toHaveProperty('x-default');
  const xml = languageSitemap('https://hub.test', pages, 'uz');
  expect(xml).toContain('<xhtml:link rel="alternate" hreflang="x-default" href="https://hub.test/ru/kb/a/1-a"/>');
});

test('ссылки из открытой справки в кабинет и на вход с rel="nofollow"', () => {
  expect(html(<VisitorAsk href="/ru/login?next=x" label="Создать обращение" note="Нужен вход" />)).toMatch(/<a[^>]*href="\/ru\/login\?next=x"[^>]*rel="nofollow"/);
  expect(html(<VisitorAsk href="/ru/login" label="Создать" note="н" newTab />)).toMatch(/rel="nofollow noopener noreferrer"/);
  expect(html(<SignInLink label="Войти в кабинет" />)).toMatch(/<a[^>]*rel="nofollow"/);
  // Ссылка "В кабинет" после входа тоже nofollow: проверка по исходному коду, имя подставляет браузер.
  expect((readFileSync('src/ui/reader/AccountLink.tsx', 'utf8').match(/rel="nofollow"/g) ?? []).length).toBe(2);
});

test('дата обновления статьи в <time datetime>', () => {
  const when = new Date('2026-11-14T08:00:00Z');
  const markup = html(<ArticleHeader title="T" locale="ru" summary="" summaryLabel="Коротко" meta={[<time key="u" dateTime={when.toISOString()}>Обновлено 14.11.2026</time>, 'Версия 5.12']} />);
  expect(markup).toContain('<time dateTime="2026-11-14T08:00:00.000Z">Обновлено 14.11.2026</time> · Версия 5.12');
});

test('крошки на телефоне: последние два звена и "..." на главную, на планшете весь путь', () => {
  const items = [{ label: 'Справка', href: '/ru/kb' }, { label: 'Склад', href: '/ru/kb/s/1-sklad' }, { label: 'Остатки', href: '/ru/kb/s/2-ostatki' }, { label: 'Списание' }];
  const markup = html(<Breadcrumbs label="Путь к странице" items={items} />);
  const li = markup.match(/<li[^>]*>/g) ?? [];
  expect(li).toHaveLength(5);
  // "...": ссылка на главную только на телефоне, с названием для экранного доступа.
  expect(markup).toMatch(/<li class="[^"]*tablet:hidden[^"]*" data-crumb-more="">.*?<a[^>]*href="\/ru\/kb"[^>]*>.*?<span class="sr-only">Справка<\/span>/);
  expect(li.filter((tag) => tag.includes('max-tablet:hidden'))).toHaveLength(2);
  // Короткий путь не сворачивается.
  expect(html(<Breadcrumbs label="Путь" items={items.slice(0, 2)} />)).not.toContain('data-crumb-more');
});

test('Ctrl+P на статье: шапка, подвал, оценка, похожие и действия не печатаются', () => {
  const shell = readFileSync('src/ui/reader/ReaderShell.tsx', 'utf8');
  expect(shell).toMatch(/<header className="[^"]*print:hidden/);
  expect(readFileSync('src/ui/reader/ReaderFooter.tsx', 'utf8')).toMatch(/<footer className="[^"]*print:hidden/);
  const page = readFileSync('src/app/[locale]/(public)/kb/a/[ref]/page.tsx', 'utf8');
  for (const testId of ['reader-feedback', 'reader-similar', 'reader-related', 'reader-actions']) expect(page).toMatch(new RegExp(`data-testid="${testId}"[^>]*print:hidden|print:hidden[^>]*data-testid="${testId}"`));
});

test('телефон: язык в меню шапки, отдельной полосы под шапкой нет; ширина чтения и поле поиска по токенам', () => {
  const shell = readFileSync('src/ui/reader/ReaderShell.tsx', 'utf8');
  // Меню языка через ReaderMenu (HDK1 Д8): Esc и нажатие вне закрывают его.
  expect(shell).toContain('testId="reader-language-menu"');
  expect(shell).not.toMatch(/border-b border-border bg-card px-2 tablet:hidden/);
  expect(shell).toContain('max-w-client-text');
  expect(shell).not.toContain('max-w-3xl');
  expect(shell).toMatch(/SearchSlot className="[^"]*tablet:max-w-client-text/);
  expect(readFileSync('src/ui/reader/ReaderFooter.tsx', 'utf8')).not.toContain('max-w-3xl');
  // Тело статьи на телефоне без рамки и отступов карточки (только открытая справка).
  expect(readFileSync('src/app/[locale]/(public)/kb/a/[ref]/page.tsx', 'utf8')).toMatch(/max-tablet:shadow-none[\s\S]*max-tablet:p-0/);
});

// ---------------------------------------------------------------------------------------------------------------------
// 10. Описание раздела; IMP2-в: узбекский для поисковиков
// ---------------------------------------------------------------------------------------------------------------------

test('описание раздела в meta вместо шаблона, если оно есть', () => {
  expect(sectionMetaDescription('ru', 'Как вести склад в Smartup.', 'Статьи раздела «Склад»')).toBe('Как вести склад в Smartup.');
  expect(sectionMetaDescription('ru', null, 'Статьи раздела «Склад»')).toBe('Статьи раздела «Склад»');
  expect(sectionMetaDescription('ru', '   ', 'Статьи раздела «Склад»')).toBe('Статьи раздела «Склад»');
});

test('узбекский: описание в новой записи и вариант старой записью, если текст меняется; видимый текст не трогается', () => {
  expect(searchDescription('uz', 'Bõlim sozlamalari: çek va şablon.')).toBe("Bõlim sozlamalari: çek va şablon. | Bo'lim sozlamalari: chek va shablon.");
  // Текст без букв новой записи и другие языки без изменений.
  expect(searchDescription('uz', 'Ombor qoldiqlari')).toBe('Ombor qoldiqlari');
  expect(searchDescription('ru', 'Şablon')).toBe('Şablon');
  // Длинный текст: обе части обрезаются по слову, вариант старой записью не теряется.
  const long = Array.from({ length: 40 }, (_, i) => `sõz${i}`).join(' ');
  const out = searchDescription('uz', long);
  expect(out.length).toBeLessThanOrEqual(320);
  expect(out).toMatch(/^sõz0 .*… \| so'z0 .*…$/);
  expect(cutByWord('один два три', 8)).toBe('один…');
  expect(sectionMetaDescription('uz', 'Çek', 'x')).toBe('Çek | Chek');
});

test('узбекская статья и раздел: в разметке alternateName старой записью заголовка', () => {
  const [uz] = articleGraph({ ...sample, locale: 'uz', title: 'Çekni çop etiş' }, 'https://hub.test/uz/kb/a/1', site);
  expect(uz).toMatchObject({ headline: 'Çekni çop etiş', alternateName: 'Chekni chop etish' });
  const [same] = articleGraph({ ...sample, locale: 'uz', title: 'Ombor' }, 'https://hub.test/uz/kb/a/1', site);
  expect(same).not.toHaveProperty('alternateName');
  expect(articleGraph(sample, 'https://hub.test/ru/kb/a/1', site)[0]).not.toHaveProperty('alternateName');
  expect(sectionGraph({ name: 'Şablonlar', url: 'https://hub.test/uz/kb/s/1', locale: 'uz' })).toMatchObject({ alternateName: 'Shablonlar' });
});

// ---------------------------------------------------------------------------------------------------------------------
// 12. Контраст
// ---------------------------------------------------------------------------------------------------------------------

test('пары контраста справки: ссылка на подложке заметки, текст на жёлтой, ошибка на карточке и фоне, кольцо фокуса 3:1', () => {
  const pairs = JSON.parse(readFileSync('scripts/checks/contrast-pairs.json', 'utf8')) as { fg: string; bg: string; min?: number }[];
  const has = (fg: string, bg: string) => pairs.find((pair) => pair.fg === fg && pair.bg === bg);
  expect(has('link', 'card-soft')).toBeTruthy();
  expect(has('foreground', 'warning-bg')).toBeTruthy();
  expect(has('destructive-on-bg', 'card')).toBeTruthy();
  expect(has('destructive-on-bg', 'background')).toBeTruthy();
  expect(has('ring', 'header')).toMatchObject({ min: 3 });
  const tokens = readFileSync('src/ui/tokens.css', 'utf8');
  expect(checkContrast(tokens, pairs as never)).toEqual([]);
  // Нетекстовая пара с порогом 3:1 не проходит как текст (4,5:1): порог берётся из пары.
  expect(checkContrast(tokens, [{ name: 'кольцо как текст', fg: 'ring', bg: 'header' }])).not.toEqual([]);
});
