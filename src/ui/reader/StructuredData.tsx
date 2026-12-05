import type { ReaderArticle } from '@/modules/hdk/api/public';

type SchemaNode = Record<string, unknown>;
type ArticleBlocks = ReaderArticle['doc']['blocks'];
type TextTree = { type: string; text?: string; content?: readonly TextTree[] };

function visibleText(node: TextTree): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  const separator = ['paragraph', 'heading', 'detailsSummary'].includes(node.type) ? '' : '\n';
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

export function articleGraph(article: Pick<ReaderArticle, 'type' | 'title' | 'summary' | 'locale' | 'publishedOn' | 'productVersion' | 'doc'>, url: string): SchemaNode[] {
  const nodes: SchemaNode[] = [{ '@type': 'TechArticle', url, headline: article.title, inLanguage: article.locale,
    dateModified: article.publishedOn.toISOString(), ...(article.summary ? { description: article.summary } : {}),
    ...(article.productVersion ? { version: article.productVersion } : {}) }];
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
export function sectionGraph(section: { name: string; url: string }): SchemaNode {
  return { '@type': 'CollectionPage', name: section.name, url: section.url };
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
