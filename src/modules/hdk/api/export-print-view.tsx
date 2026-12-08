import 'server-only';
import { renderToStaticMarkup } from 'react-dom/server';
import { renderSVG } from 'uqr';
import en from '../../../../messages/en.json';
import ru from '../../../../messages/ru.json';
import uz from '../../../../messages/uz.json';
import { formatDate } from '@/i18n/format';
import { DocView } from '@/ui/doc/DocView';
import { PrintArticle } from '@/ui/doc/PrintArticle';
import type { SolutionDoc, TextNode } from '../doc-schema';
import type { TransferExportDocument } from '../transfer/model';
import { PRINT_MEDIA_PATH } from './export-print-capability';

const messages = { en: en.kbReader, ru: ru.kbReader, uz: uz.kbReader };

function printableLinks(source: SolutionDoc, articleUrl: string): SolutionDoc {
  type Node = { type: string; content?: Node[]; marks?: TextNode['marks'] };
  const document = structuredClone(source);
  const visit = (node: Node) => {
    for (const mark of node.marks ?? []) {
      if (mark.type === 'link' && mark.attrs.href.startsWith('/')) {
        mark.attrs.href = new URL(mark.attrs.href, articleUrl).href;
      }
    }
    node.content?.forEach(visit);
  };
  document.blocks.forEach(visit);
  return document;
}

/**
 * Текст для строки CSS: кавычки, обратная косая, угловые скобки, амперсанд и управляющие знаки идут шестнадцатеричной
 * записью CSS (\22, \5C, \3C, \A), поэтому название статьи не выходит из строки content и из элемента style.
 */
export function cssString(text: string): string {
  return text.replace(/[\p{Cc}"\\<>&]/gu, (ch) => `\\${ch.charCodeAt(0).toString(16).toUpperCase()} `);
}

/**
 * Колонтитулы страницы (KB-06; веха CA, решение 0313): вверху название статьи (у выгрузки раздела название раздела) и
 * дата выгрузки по поясу портала, внизу номер страницы.
 */
const pageStyle = (header: string) => `
  @page {
    size: A4;
    margin: 19mm 16mm 19mm;
    @top-center {
      content: "${cssString(header)}";
      font: 9pt "DejaVu Sans", sans-serif;
    }
    @bottom-center {
      content: counter(page) " / " counter(pages);
      font: 9pt "DejaVu Sans", sans-serif;
    }
  }
  html { font: 11pt/1.52 "DejaVu Sans", sans-serif; }
  body { margin: 0; overflow-wrap: anywhere; }
  nav { break-after: page; }
  .section-article + .section-article { break-before: page; }
  h1, h2, h3, summary { break-after: avoid; }
  h1 { font-size: 21pt; }
  h2 { font-size: 15pt; }
  h3 { font-size: 12pt; }
  p { orphans: 3; widows: 3; }
  pre { white-space: pre-wrap; }
  figure, footer, tr { break-inside: avoid; }
  figure { margin-inline: 0; }
  img { display: block; max-width: 100%; max-height: 185mm; object-fit: contain; }
  footer { border-top: solid 1px; padding-top: 3mm; margin-top: 8mm; }
  footer span { display: block; }
  footer img { width: 28mm; height: 28mm; margin-top: 2mm; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: solid 1px; padding: 2mm; vertical-align: top; }
  td p, th p { margin: 0; }
  aside, details { border: solid 1px; padding: 2mm; }
  [data-steps] > li > span[aria-hidden], .sr-only { display: none; }
`;

export function exportPrintHtml(model: TransferExportDocument, mediaIds: ReadonlySet<string> = new Set(), exportedOn: Date = new Date()) {
  const contents = model.scope === 'section';
  const language = contents ? model.locale : model.articles[0]?.locale ?? model.locale;
  const articleTitles = new Map(model.articles.map(({ number, title }) => [number, title]));
  const imageSrc = (id: string) => mediaIds.has(id) ? `${PRINT_MEDIA_PATH}${id}` : null;
  const document = renderToStaticMarkup(
    <html lang={language}>
      <head>
        <meta charSet="utf-8" />
        <title>{model.title}</title>
        <style>{pageStyle(`${model.title} · ${formatDate(exportedOn, model.locale)}`)}</style>
      </head>
      <body>
        {contents && (
          <nav aria-labelledby="contents">
            <h1>{model.title}</h1>
            <h2 id="contents">{messages[model.locale].print.contents}</h2>
            <ol>
              {model.articles.map((article) => (
                <li key={article.number}>
                  <a href={`#article-${article.number}`} lang={article.locale}>{article.title}</a>
                </li>
              ))}
            </ol>
          </nav>
        )}
        {model.articles.map((article) => {
          const text = messages[article.locale];
          const publication = new Date(article.publishedOn);
          const date = Number.isNaN(publication.getTime())
            ? article.publishedOn
            : formatDate(publication, article.locale);
          const meta = [
            text.article.updated.replace('{date}', date),
            text.print.language.replace('{language}', text.languages[article.locale]),
          ];
          if (article.productVersion) meta.push(text.article.productVersion.replace('{version}', article.productVersion));
          const qr = Buffer.from(renderSVG(article.url, { border: 4 })).toString('base64');
          return (
            <div key={article.number} id={`article-${article.number}`} className={contents ? 'section-article' : undefined} lang={article.locale}>
              <PrintArticle
                title={article.title}
                locale={article.locale}
                meta={meta}
                summary={article.summary}
                summaryLabel={text.article.summary}
                summaryId={`article-${article.number}-summary`}
                address={article.url}
                addressLabel={text.print.address}
                // eslint-disable-next-line @next/next/no-img-element -- самодостаточный QR для печати без запроса изображения
                addressQr={<img src={`data:image/svg+xml;base64,${qr}`} alt="" />}
              >
                <DocView
                  doc={printableLinks(article.doc, article.url)}
                  labels={{ ...text.view, step: (n) => text.view.step.replace('{n}', String(n)) }}
                  imageSrc={imageSrc}
                  articleLinks={(number) => {
                    const href = model.articleLinks[number];
                    return href ? { href, title: articleTitles.get(number) ?? href } : null;
                  }}
                  expandDetails
                  eagerImages
                />
              </PrintArticle>
            </div>
          );
        })}
      </body>
    </html>,
  );
  return `<!DOCTYPE html>${document}`;
}
