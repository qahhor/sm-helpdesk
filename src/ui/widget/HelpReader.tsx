'use client';

import { useEffect, useRef, useState } from 'react';
import type { SolutionDoc } from '@/modules/hdk/doc-schema';
import { Button } from '@/ui/components/button';
import { PageTitle } from '@/ui/components/typography';
import { DocView } from '@/ui/doc/DocView';
import { loadWidgetImage } from './help-image';
import { useHelpResource } from './help-resource';
import { ArticleSummary } from '@/ui/reader/ArticleHeader';
import { fill, useWidget } from './session';

// Статья справки в виджете. Грузится по первому открытию статьи (план GAP1, CR-3; решение 0523): DocView не входит
// в начальные скрипты главной, иначе главная не держит бюджет 170 КБ на телефоне (ТЗ 8.9).

type HelpArticle = { number: number; title: string; summary: string | null; locale: string } & { doc: SolutionDoc; links: Record<number, { title: string; href: string }> };

function HelpImage({ path, alt }: { path: string; alt: string }) {
  const { request } = useWidget();
  const [src, setSrc] = useState<string>();
  useEffect(() => loadWidgetImage(request, path, setSrc), [request, path]);
  // Пока картинка не загрузилась, читается её описание текстом; без описания места нет вовсе (HDK1 У10, WCAG 4.1.2).
  if (!src) return alt ? <span className="text-secondary-foreground">{alt}</span> : null;
  // eslint-disable-next-line @next/next/no-img-element -- адрес blob принадлежит текущему сеансу виджета.
  return <img src={src} alt={alt} className="max-w-full self-start rounded-control border border-border" />;
}

export function HelpReader({ number, back, openArticle, nested }: { number: number; back(): void; openArticle(number: number): void; nested: boolean }) {
  const { locale, labels: l, nav } = useWidget();
  const data = useHelpResource<{ article: HelpArticle }>(`/api/embed/help/${number}?locale=${locale}`);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [data]);

  return (
    <>
      <Button variant="ghost" className="self-start" onClick={back}>{l[nested ? 'help.previous' : 'help.back']}</Button>
      {data === undefined && <p role="status">{l['help.loading']}</p>}
      {data === null && <p role="alert">{l['help.articleUnavailable']}</p>}
      {data && (
        <article lang={data.article.locale} className="flex min-w-0 flex-col gap-3">
          <PageTitle ref={heading} tabIndex={-1} className="break-words">{data.article.title}</PageTitle>
          {data.article.summary && <ArticleSummary id="widget-help-summary" testId="widget-help-summary" label={l['help.summary'] ?? ''} summary={data.article.summary} locale={data.article.locale} />}
          {data.article.locale !== locale && <p lang={locale}>{fill(l['solution.notTranslated'] ?? '', { language: l[`languages.${data.article.locale}`] ?? data.article.locale })}</p>}
          <DocView
            doc={data.article.doc}
            hideEmptySections
            articleLinks={(target) => data.article.links?.[target] ?? null}
            onArticleOpen={openArticle}
            internalHref={nav.portalHref}
            renderImage={({ attrs }) => <HelpImage key={attrs.fileId} path={`/api/embed/help/${number}/media/${encodeURIComponent(attrs.fileId)}`} alt={attrs.alt ?? ''} />}
            labels={{ warning: l['view.warning'] ?? '', info: l['view.info'] ?? '', step: (n) => fill(l['view.step'] ?? '', { n }), articleUnavailable: l['view.articleUnavailable'], video: l['view.video'] }}
          />
        </article>
      )}
    </>
  );
}
