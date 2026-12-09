'use client';

import { useEffect, useRef, useState } from 'react';
import type { SolutionDoc } from '@/modules/hdk/doc-schema';
import { Button } from '@/ui/components/button';
import { DocView } from '@/ui/doc/DocView';
import { loadWidgetImage } from './help-image';
import { fill, useWidget } from './session';
import { PageTitle } from '@/ui/components/typography';

const GROUPS = ['screen', 'module', 'popular'] as const;
type HelpItem = { number: number; title: string; summary: string | null; locale: string; group: (typeof GROUPS)[number] };
type HelpArticle = Pick<HelpItem, 'number' | 'title' | 'summary' | 'locale'> & { doc: SolutionDoc; links: Record<number, { title: string; href: string }> };

/** Ответ привязан к адресу: запоздалый ответ прежнего экрана не попадёт в новую подборку. */
function useHelpResource<T>(path: string) {
  const { request } = useWidget();
  const [result, setResult] = useState<{ path: string; data: T | null }>();
  useEffect(() => {
    let current = true;
    request(path)
      .then(async (response) => (response.ok ? ((await response.json()) as T) : null))
      .catch(() => null)
      .then((data) => {
        if (current) setResult({ path, data });
      });
    return () => {
      current = false;
    };
  }, [request, path]);
  return result?.path === path ? result.data : undefined;
}

function HelpImage({ path, alt }: { path: string; alt: string }) {
  const { request } = useWidget();
  const [src, setSrc] = useState<string>();
  useEffect(() => loadWidgetImage(request, path, setSrc), [request, path]);
  if (!src) return <span role="img" aria-label={alt} className="text-secondary-foreground">{alt}</span>;
  // eslint-disable-next-line @next/next/no-img-element -- адрес blob принадлежит текущему сеансу виджета.
  return <img src={src} alt={alt} className="max-w-full self-start rounded-control border border-border" />;
}

function HelpReader({ number, back, openArticle, nested }: { number: number; back(): void; openArticle(number: number): void; nested: boolean }) {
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
          {data.article.summary && <p className="text-secondary-foreground">{data.article.summary}</p>}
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

function HelpContent({ path }: { path: string }) {
  const { labels: l, nav } = useWidget();
  const list = useHelpResource<{ items: HelpItem[] }>(path);
  const [history, setHistory] = useState<number[]>([]);
  const selected = history.at(-1);
  const restoreFocus = useRef<number | null>(null);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {selected !== undefined ? (
        <HelpReader key={selected} number={selected} nested={history.length > 1} openArticle={(target) => {
          if (target !== selected) setHistory((current) => [...current, target]);
        }} back={() => {
          if (history.length === 1) restoreFocus.current = selected;
          setHistory((current) => current.slice(0, -1));
        }} />
      ) : (
        <>
          <PageTitle>{l['help.title']}</PageTitle>
          {list === undefined && <p role="status">{l['help.loading']}</p>}
          {list === null && <p role="alert">{l['help.listUnavailable']}</p>}
          {list?.items.length === 0 && <p>{l['help.empty']}</p>}
          {GROUPS.map((group) => {
            const items = list?.items.filter((item) => item.group === group);
            if (!items?.length) return null;
            return (
              <section key={group} aria-labelledby={`help-${group}`} className="flex flex-col gap-2">
                <h2 id={`help-${group}`} className="font-semibold">{l[`help.${group}`]}</h2>
                <ul className="flex flex-col gap-2">
                  {items.map((item) => (
                    <li key={item.number}>
                      <button
                        type="button"
                        lang={item.locale}
                        aria-labelledby={`help-title-${item.number}`}
                        ref={(el) => {
                          if (el && restoreFocus.current === item.number) {
                            restoreFocus.current = null;
                            el.focus();
                          }
                        }}
                        onClick={() => setHistory([item.number])}
                        className="flex min-h-control w-full flex-col items-start gap-1 rounded-card border border-border bg-card p-3 text-start break-words hover:bg-card-soft"
                      >
                        <span id={`help-title-${item.number}`} className="font-medium">{item.title}</span>
                        {item.summary && <span className="text-sm text-secondary-foreground">{item.summary}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </>
      )}
      <Button variant="secondary" onClick={nav.report}>{l['help.report']}</Button>
    </div>
  );
}

export function HelpView() {
  const { hints, locale } = useWidget();
  const query = new URLSearchParams({ locale });
  if (hints.module) query.set('module', hints.module);
  if (hints.form) query.set('form', hints.form);
  const path = `/api/embed/help?${query}`;
  return <HelpContent key={path} path={path} />;
}
