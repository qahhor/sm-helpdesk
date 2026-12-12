import { toLegacyUzLatin } from '@/lib/uz-latin';
import type { ReaderArticle } from '@/modules/hdk/api/public';

type SchemaNode = Record<string, unknown>;
type ArticleBlocks = ReaderArticle['doc']['blocks'];
type TextTree = { type: string; text?: string; content?: readonly TextTree[] };

function visibleText(node: TextTree): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  const separator = ['paragraph', 'heading', 'detailsSummary', 'tabTitle'].includes(node.type) ? '' : '\n';
  return (node.content ?? []).map(visibleText).filter(Boolean).join(separator).trimEnd();
}

function faqQuestions(blocks: ArticleBlocks) {
  const questions: SchemaNode[] = [];
  function add(name: string, text: string) {
    if (name && text) questions.push({ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } });
  }
  for (const [index, block] of blocks.entries()) {
    if (block.type === 'details') {
      const [heading, ...body] = block.content;
      add(visibleText(heading), body.map(visibleText).filter(Boolean).join('\n'));
    } else if (block.type === 'heading' && visibleText(block).endsWith('?')) {
      const answer = [];
      for (const next of blocks.slice(index + 1)) {
        if (!['paragraph', 'orderedList', 'bulletList'].includes(next.type)) break;
        answer.push(visibleText(next));
      }
      add(visibleText(block), answer.filter(Boolean).join('\n'));
    }
  }
  return questions;
}

/** Сайт компании Smartup: адрес издателя (подвал справки ведёт туда же). */
export const SMARTUP_SITE = 'https://smartup24.com';
/** Логотип из пакета бренда для светлого фона (копия docs/brand/logo в public/brand/logo, раздел 8.13 ТЗ). */
const LOGO_PATH = '/brand/logo/smartup-logo-light-bg.png';

const trimBase = (base: string) => base.replace(/\/+$/, '');

/** Издатель и автор справки: компания Smartup с логотипом (план IMP2, решение 6; находка P2-8 оценки 11.12.2026). */
export function organizationNode(base: string): SchemaNode {
  return { '@type': 'Organization', '@id': SMARTUP_SITE + '/#organization', name: 'Smartup', url: SMARTUP_SITE,
    logo: { '@type': 'ImageObject', url: trimBase(base) + LOGO_PATH } };
}

/**
 * Узбекская страница (решение 0328, IMP2-в; вариант А вопроса 1 плана IMP2): название старой записью латиницы
 * (toLegacyUzLatin, то же преобразование, что у поиска портала), если запись меняет текст. Видимый текст прежний.
 */
function legacyName(locale: string, name: string): SchemaNode {
  if (locale !== 'uz') return {};
  const legacy = toLegacyUzLatin(name);
  return legacy !== name ? { alternateName: legacy } : {};
}

/** Сведения сайта для статьи: адрес портала, главная справки, её название и адрес картинки превью статьи. */
export type ArticleSite = { base: string; homeUrl: string; siteName: string; imageUrl: string };

const websiteRef = (homeUrl: string, name: string): SchemaNode => ({ '@type': 'WebSite', '@id': homeUrl + '#website', name, url: homeUrl });

export function articleGraph(
  article: Pick<ReaderArticle, 'type' | 'title' | 'summary' | 'locale' | 'publishedOn' | 'productVersion' | 'doc'> & { firstPublishedOn?: Date },
  url: string,
  site?: ArticleSite,
): SchemaNode[] {
  // План IMP2, решение 6: автор и издатель, дата первой публикации копии, страница, картинка превью и сайт справки:
  // по ним AI-ответы и поисковики называют источник.
  const attribution: SchemaNode = site
    ? { author: organizationNode(site.base), publisher: organizationNode(site.base), mainEntityOfPage: { '@type': 'WebPage', '@id': url },
        image: site.imageUrl, isPartOf: websiteRef(site.homeUrl, site.siteName) }
    : {};
  const nodes: SchemaNode[] = [{ '@type': 'TechArticle', url, headline: article.title, ...legacyName(article.locale, article.title), inLanguage: article.locale,
    ...(article.firstPublishedOn ? { datePublished: article.firstPublishedOn.toISOString() } : {}),
    dateModified: article.publishedOn.toISOString(), ...(article.summary ? { description: article.summary } : {}),
    ...(article.productVersion ? { version: article.productVersion } : {}), ...attribution }];
  const steps = article.doc.blocks.flatMap(block => {
    if (block.type === 'step') return [visibleText(block)];
    return block.type === 'details' ? block.content.filter(child => child.type === 'step').map(visibleText) : [];
  }).filter(Boolean);
  if (!steps.length && article.type === 'instruction') {
    for (const block of article.doc.blocks) {
      if (block.type === 'orderedList') steps.push(...block.content.map(visibleText).filter(Boolean));
    }
  }
  if (steps.length) nodes.push({ '@type': 'HowTo', name: article.title, step: steps.map(text => ({ '@type': 'HowToStep', text })) });
  if (article.type === 'faq') {
    const questions = faqQuestions(article.doc.blocks);
    if (questions.length) nodes.push({ '@type': 'FAQPage', mainEntity: questions });
  }
  return nodes;
}

export function breadcrumbGraph(items: { name: string; url: string }[]): SchemaNode {
  return { '@type': 'BreadcrumbList', itemListElement: items.map(({ name, url }, index) =>
    ({ '@type': 'ListItem', position: index + 1, name, item: url })) };
}

/** Раздел справки (веха KA, решение 6 плана): страница-подборка с названием и адресом. */
export function sectionGraph(section: { name: string; url: string; locale?: string; description?: string | null }): SchemaNode {
  return { '@type': 'CollectionPage', name: section.name, ...legacyName(section.locale ?? '', section.name), url: section.url,
    ...(section.description ? { description: section.description } : {}) };
}

/**
 * Главная справки (план IMP2, решение 6): компания Smartup и сайт справки с поиском (SearchAction): поисковик может
 * показать строку поиска справки прямо в выдаче. Поиск это страница /{язык}/kb/search?q=.
 */
export function homeGraph(input: { base: string; homeUrl: string; siteName: string; locale: string; searchUrl: string }): SchemaNode[] {
  return [
    organizationNode(input.base),
    { ...websiteRef(input.homeUrl, input.siteName), ...legacyName(input.locale, input.siteName), inLanguage: input.locale,
      publisher: { '@id': SMARTUP_SITE + '/#organization' },
      potentialAction: { '@type': 'SearchAction', target: { '@type': 'EntryPoint', urlTemplate: input.searchUrl + '?q={search_term_string}' }, 'query-input': 'required name=search_term_string' } },
  ];
}

/** Релиз (веха KA, решение 6 плана): техническая статья с версией продукта и датой выхода. */
export function releaseGraph(release: { title: string; locale: string; url: string; version: string; intro: string; releasedAt: string | Date }): SchemaNode {
  return { '@type': 'TechArticle', headline: release.title, inLanguage: release.locale, url: release.url, version: release.version,
    ...(release.intro ? { description: release.intro } : {}), datePublished: new Date(release.releasedAt).toISOString() };
}

export function StructuredData({ nodes }: { nodes: SchemaNode[] }) {
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': nodes }).replace(/</g, '\\u003c');
  return <script type="application/ld+json">{json}</script>;
}
