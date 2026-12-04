import type { ReaderArticle } from '@/modules/hdk/api/public';

type SchemaNode = Record<string, unknown>;
type TextTree = { type: string; text?: string; content?: readonly TextTree[] };

function visibleText(node: TextTree): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  const separator = ['paragraph', 'heading', 'detailsSummary'].includes(node.type) ? '' : '\n';
  return (node.content ?? []).map(visibleText).filter(Boolean).join(separator).trimEnd();
}

export function articleGraph(article: Pick<ReaderArticle, 'type' | 'title' | 'summary' | 'locale' | 'publishedOn' | 'productVersion' | 'doc'>, url: string): SchemaNode[] {
  const nodes: SchemaNode[] = [{ '@type': 'TechArticle', url, headline: article.title, inLanguage: article.locale,
    dateModified: article.publishedOn.toISOString(), ...(article.summary ? { description: article.summary } : {}),
    ...(article.productVersion ? { version: article.productVersion } : {}) }];
  const steps = article.doc.blocks.filter(block => block.type === 'step').map(visibleText).filter(Boolean);
  if (steps.length) nodes.push({ '@type': 'HowTo', name: article.title, step: steps.map(text => ({ '@type': 'HowToStep', text })) });
  if (article.type === 'faq') {
    const questions = article.doc.blocks.flatMap(block => {
      if (block.type !== 'details') return [];
      const [heading, ...body] = block.content;
      const name = visibleText(heading);
      const text = body.map(visibleText).filter(Boolean).join('\n');
      return name && text ? [{ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } }] : [];
    });
    if (questions.length) nodes.push({ '@type': 'FAQPage', mainEntity: questions });
  }
  return nodes;
}

export function breadcrumbGraph(items: { name: string; url: string }[]): SchemaNode {
  return { '@type': 'BreadcrumbList', itemListElement: items.map(({ name, url }, index) =>
    ({ '@type': 'ListItem', position: index + 1, name, item: url })) };
}

export function StructuredData({ nodes }: { nodes: SchemaNode[] }) {
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': nodes }).replace(/</g, '\\u003c');
  return <script type="application/ld+json">{json}</script>;
}
