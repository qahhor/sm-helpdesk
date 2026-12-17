import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { cache } from 'react';
import { getEnv } from '@/env';
import { articleImageUrl, sharePreview } from '@/ui/share/open-graph';
import { searchDescription } from '@/ui/share/search-description';
import { docOutline, TOC_MIN_HEADINGS } from '@/ui/doc/outline';
import { ArticleToc } from '@/ui/reader/ArticleToc';
import { formatDate } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { absoluteUrl, publicArticleLinks, publicArticlePage, publicArticlePath, publicHomePath, publicPrintPath, publicSimilarKb, publicSectionPath, publicSitePath } from '@/modules/hdk/api/public';
import { searchBoxLabels } from '@/ui/kb/labels';
import { SearchBox } from '@/ui/kb/SearchBox';
import { SiteBand } from '@/ui/reader/SiteBand';
import { SIMILAR_MAX, similarTo } from '@/ui/reader/similar';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { DocView } from '@/ui/doc/DocView';
import { docCodeLabels } from '@/ui/doc/code-labels';
import { ArticleHeader } from '@/ui/reader/ArticleHeader';
import { ArticlePager } from '@/ui/reader/ArticlePager';
import { ArticleList, ArticleTiles } from '@/ui/reader/ArticleList';
import { Breadcrumbs } from '@/ui/reader/Breadcrumbs';
import { FeedbackForm } from '@/ui/reader/FeedbackForm';
import { LiveStatus } from '@/ui/reader/LiveStatus';
import { ViewBeacon } from '@/ui/reader/ViewBeacon';
import { ArticleActions } from '@/ui/reader/ArticleActions';
import { VisitorAsk } from '@/ui/reader/VisitorAsk';
import { signInTicketPath } from '@/ui/kb/search-client';
import { SectionLabel } from '@/ui/components/typography';
import { languageLinks, publicLocations } from '@/modules/hdk/api/public';
import { articleGraph, breadcrumbGraph, StructuredData } from '@/ui/reader/StructuredData';
import { feedbackLabels } from '@/ui/reader/labels';

// Статья открытой справки /{язык}/kb/a/{номер}-{slug} (веха K3, задача Б1; ТЗ 18.9; KB-42, KB-64). Текст только из
// hdk_published от посетителя (publicArticlePage). Статья ищется по номеру, slug сверяется: прежний и пропущенный slug
// и архивная статья с видимой заменой отвечают 308. Клиентская, внутренняя, архивная статья, черновик и неверный номер
// неотличимы: "не найдено" (решение 4 плана K3). Запасной язык и машинный перевод закрыты от индексации, canonical
// стоит на адрес показанного языка (решение 6). Документ рисуется компонентами (DocView), HTML из него не вставляется.

// Одно чтение на запрос для заголовка страницы и самой страницы (память запроса React, не кеш данных).
const load = cache((ref: string, locale: Locale) => publicArticlePage({ ref, locale }));

export async function generateMetadata({ params }: PageProps<'/[locale]/kb/a/[ref]'>): Promise<Metadata> {
  const locale = (await getLocale()) as Locale;
  const found = await load((await params).ref, locale);
  if (found?.kind !== 'article') return {};
  const t = await getTranslations('kbReader');
  const url = absoluteUrl(getEnv().HUB_URL, publicArticlePath(found.locale, found.number, found.slug));
  return {
    title: t('meta.page', { title: found.title }),
    // Узбекская копия: описание и вариант старой записью латиницы (IMP2-в, решение 0328).
    ...(found.summary ? { description: searchDescription(found.locale, found.summary) } : {}),
    alternates: { canonical: url,
      languages: languageLinks(getEnv().HUB_URL, await publicLocations({ kind: 'article', number: found.number })) },
    // Превью ссылки в мессенджерах (план KB1, решение 8): картинку даёт opengraph-image маршрута.
    ...sharePreview({ type: 'article', title: found.title, description: found.summary, url, locale: found.locale, siteName: t('meta.title'),
      modifiedAt: found.publishedOn, section: found.crumbs.at(-1)?.name ?? null }),
    ...(found.isFallback || found.isMachine ? { robots: { index: false, follow: true } } : {}),
  };
}

export default async function KbArticlePage({ params }: PageProps<'/[locale]/kb/a/[ref]'>) {
  const locale = (await getLocale()) as Locale;
  const found = await load((await params).ref, locale);
  if (!found) notFound();
  if (found.kind === 'moved') permanentRedirect(found.to);
  const article = found;
  const similar = await similarTo(publicSimilarKb({ number: article.number, text: article.title, locale, limit: SIMILAR_MAX + 1 + article.more.length, ...(article.site ? { site: article.site.code } : {}) }), [article.number, ...article.more.map((card) => card.number)]);
  const t = await getTranslations('kbReader');
  // Ссылки на статьи (K-T3): заголовок и адрес только у статей, копия которых видна посетителю.
  const numbers = [...new Set(article.doc.blocks.flatMap((block) => (block.type === 'articleLink' ? [block.attrs.articleNumber] : [])))];
  const links = numbers.length > 0 ? await publicArticleLinks({ numbers, locale }) : new Map<number, { title: string; href: string }>();
  const address = publicArticlePath(locale, article.number, article.slug);
  const original = publicArticlePath(article.originalLocale, article.number, '');
  const base = getEnv().HUB_URL;
  const url = absoluteUrl(base, address);
  // Статья отдельной справки (EXT1-4d, решение 0347): полоса справки с поиском в ней, крошки и "похожие" из неё.
  const home = article.site ? { name: article.site.name, path: publicSitePath(locale, article.site.code) } : { name: t('breadcrumbs.home'), path: publicHomePath(locale) };
  const crumbs = [{ name: home.name, url: absoluteUrl(base, home.path) },
    ...article.crumbs.map(c => ({ name: c.name, url: absoluteUrl(base, publicSectionPath(locale, c.number, c.slug)) })),
    { name: article.title, url }];
  const languageName = (code: Locale) => t(`languages.${code}`);
  // Оглавление сбоку от ширины ноутбука при трёх и более h2 (план IMP2, решение 7): те же видимые блоки, что у DocView.
  const outline = docOutline(article.doc, { hideEmptySections: true });
  const withToc = outline.filter((item) => item.level === 2).length >= TOC_MIN_HEADINGS;
  const site = { base, homeUrl: absoluteUrl(base, publicHomePath(locale)), siteName: t('meta.title'), imageUrl: articleImageUrl(base, address) };
  const originalLink = (
    <a href={original} className="font-semibold underline" hrefLang={article.originalLocale}>
      {t('article.original', { language: languageName(article.originalLocale) })}
    </a>
  );

  return (
    // Одна живая область страницы: итог оценки и комментария (находка U-M1); пометки о языке живыми не являются.
    <LiveStatus>
      {!article.isMachine && !article.isFallback && <StructuredData nodes={[...articleGraph(article, url, site), breadcrumbGraph(crumbs)]} />}
      {/* Просмотр считает сервер по сигналу из браузера: страница отдаётся из кеша (веха K8, KB-53). */}
      <ViewBeacon number={article.number} locale={article.locale} />
      {article.site && <SiteBand name={article.site.name} href={home.path} accent={article.site.accent} search={<SearchBox zone="site" locale={locale} labels={await searchBoxLabels()} site={article.site.code} />} />}
      {/* С оглавлением тело и колонка оглавления стоят сеткой; оболочка от ширины ноутбука расширяется (data-reader-wide). */}
      <div
        data-reader-wide={withToc ? '' : undefined}
        className={withToc ? 'laptop:grid laptop:grid-cols-[minmax(0,var(--container-client-text))_var(--container-section-nav)] laptop:justify-center laptop:gap-8' : 'contents'}
      >
      <article className="flex min-w-0 flex-col gap-4" data-testid="reader-article" data-locale={article.locale} data-fallback={article.isFallback ? 'true' : undefined}>
        <Breadcrumbs
          label={t('breadcrumbs.label')}
          items={[{ label: home.name, href: home.path }, ...article.crumbs.map((crumb) => ({ label: crumb.name, href: publicSectionPath(locale, crumb.number, crumb.slug) }))]}
        />
        <ArticleHeader
          title={article.title}
          locale={article.locale}
          meta={[
            // Дата для поисковиков и AI в <time datetime> (план IMP2, решение 13).
            <time key="updated" dateTime={article.publishedOn.toISOString()}>
              {t('article.updated', { date: formatDate(article.publishedOn, locale) })}
            </time>,
          ]}
          version={article.productVersion ? { label: t('article.forVersion'), text: t('article.versionShort', { version: article.productVersion }) } : null}
          summary={article.summary}
          summaryLabel={t('article.summary')}
          notices={
            <>
              {article.isFallback && (
                <Alert tone="info" live={false}>
                  <span data-testid="reader-fallback-note">{t('article.notTranslated', { language: languageName(article.locale) })}</span>
                </Alert>
              )}
              {article.isMachine && (
                <Alert tone="info" live={false}>
                  {t('article.machine')} {originalLink}
                </Alert>
              )}
              {article.isOutdated && (
                <Alert tone="info" live={false}>
                  {t('article.outdated')} {originalLink}
                </Alert>
              )}
            </>
          }
        />
        {/* Тело статьи (план IMP2, решение 11): ширина по токену текста; на телефоне без рамки и отступов карточки. */}
        <Card className="max-tablet:bg-transparent max-tablet:shadow-none">
          <CardContent className="pt-6 max-tablet:p-0" lang={article.locale}>
            <DocView
              doc={article.doc}
              hideEmptySections
              headingLinks={{ label: t('headingLink.copy'), copied: t('headingLink.copied') }}
              labels={{ warning: t('view.warning'), info: t('view.info'), step: (n) => t('view.step', { n }), articleUnavailable: t('view.articleUnavailable'), video: t('view.video'), videoPlay: t('view.videoPlay'), code: await docCodeLabels() }}
              // Страница статьи: политика пускает кадр видео, он загружается только по нажатию читателя (решение 0209).
              videoFrames
              articleLinks={(n) => links.get(n) ?? null}
              // Файл отдаёт маршрут files/[id] после проверки, что он упомянут в копии, видимой посетителю (решение 7).
              imageSrc={(fileId) => `${address}/files/${fileId.toLowerCase()}`}
            />
          </CardContent>
        </Card>
        {/* "Назад / Далее" по разделу (DOC1-2, решение 0490): соседи из видимых читателю копий раздела. */}
        <ArticlePager
          prev={article.prev ? { href: publicArticlePath(locale, article.prev.number, article.prev.slug), title: article.prev.title, ...(article.prev.locale !== locale ? { lang: article.prev.locale } : {}) } : null}
          next={article.next ? { href: publicArticlePath(locale, article.next.number, article.next.slug), title: article.next.title, ...(article.next.locale !== locale ? { lang: article.next.locale } : {}) } : null}
          labels={{ nav: t('pager.nav'), prev: t('pager.prev'), next: t('pager.next') }}
        />
        {/* Версия для печати (поток Г, задача Г3): отдельная страница на общем компоненте PrintArticle. Markdown только в
            <link rel="alternate">, экспорт через кабинет на открытой странице не предлагается (план KB1, решение 10). */}
        <div data-testid="reader-actions" className="print:hidden">
          <ArticleActions
            printHref={publicPrintPath(locale, article.number, article.slug)}
            printLabel={t('print.link')}
            markdownHref={publicArticlePath(article.locale, article.number, article.slug) + '.md'}
          />
        </div>
        {/* Оценка статьи (поток В, решения 0231 и 0232): от посетителя, POST /api/kb/feedback без кук и свободного текста,
            язык показанной копии. Комментариев на открытой странице нет (KB-60). После "Нет" и причины: "Не помогло?
            Создать обращение" через вход (план KB1, решение 6). */}
        <Card data-testid="reader-feedback" className="print:hidden">
          <CardContent className="pt-6">
            <FeedbackForm
              number={article.number}
              locale={article.locale}
              labels={await feedbackLabels()}
              after={
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="article-feedback-ask">
                  <p>{t('ask.notHelped')}</p>
                  <VisitorAsk href={signInTicketPath(locale)} label={t('ask.button')} note={t('ask.note')} />
                </div>
              }
            />
          </CardContent>
        </Card>
        {/* "Похожие статьи" (макет 18.9; находка U-M8): поиск по заголовку статьи от имени читателя, без новых данных в
          модель; сама статья и статьи из "Ещё в разделе" не повторяются. Ничего не нашлось: блока нет. */}
      {similar.length > 0 && (
        <section aria-labelledby="reader-similar" className="flex flex-col gap-3 print:hidden" data-testid="reader-similar">
          <SectionLabel id="reader-similar">{t('article.similar')}</SectionLabel>
          <ArticleTiles
            testId="reader-similar-list"
            items={similar.map((card) => ({
              href: publicArticlePath(locale, card.number, card.slug),
              title: card.title,
              summary: card.summary,
              ...(card.locale !== locale ? { lang: card.locale } : {}),
            }))}
          />
        </section>
      )}
      {/* "Ещё в разделе" из article.more. */}
        {article.more.length > 0 && (
          <section aria-labelledby="reader-related" className="flex flex-col gap-3 print:hidden" data-testid="reader-related">
            <SectionLabel id="reader-related">{t('article.related')}</SectionLabel>
            <ArticleList
              testId="reader-related-list"
              items={article.more.map((card) => ({
                href: publicArticlePath(locale, card.number, card.slug),
                title: card.title,
                summary: card.summary,
                ...(card.locale !== locale ? { lang: card.locale } : {}),
              }))}
            />
          </section>
        )}
      </article>
      {withToc && (
        <ArticleToc label={t('toc.label')} items={outline} after={<VisitorAsk href={signInTicketPath(locale)} label={t('ask.button')} variant="primary" />} />
      )}
      </div>
    </LiveStatus>
  );
}
