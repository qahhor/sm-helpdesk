import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { cache } from 'react';
import { getEnv } from '@/env';
import { formatDate } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { absoluteUrl, publicArticleLinks, publicArticlePage, publicArticlePath, publicHomePath, publicPrintPath, publicSearchKb, publicSectionPath } from '@/modules/hdk/api/public';
import { SIMILAR_MAX, similarTo } from '@/ui/reader/similar';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { DocView } from '@/ui/doc/DocView';
import { ArticleHeader } from '@/ui/reader/ArticleHeader';
import { ArticleList } from '@/ui/reader/ArticleList';
import { Breadcrumbs } from '@/ui/reader/Breadcrumbs';
import { FeedbackForm } from '@/ui/reader/FeedbackForm';
import { LiveStatus } from '@/ui/reader/LiveStatus';
import { ReaderLink } from '@/ui/reader/ReaderLink';
import { ViewBeacon } from '@/ui/reader/ViewBeacon';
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
  return {
    title: t('meta.page', { title: found.title }),
    ...(found.summary ? { description: found.summary } : {}),
    alternates: { canonical: absoluteUrl(getEnv().HUB_URL, publicArticlePath(found.locale, found.number, found.slug)),
      languages: languageLinks(getEnv().HUB_URL, await publicLocations({ kind: 'article', number: found.number })) },
    ...(found.isFallback || found.isMachine ? { robots: { index: false, follow: true } } : {}),
  };
}

export default async function KbArticlePage({ params }: PageProps<'/[locale]/kb/a/[ref]'>) {
  const locale = (await getLocale()) as Locale;
  const found = await load((await params).ref, locale);
  if (!found) notFound();
  if (found.kind === 'moved') permanentRedirect(found.to);
  const article = found;
  const similar = await similarTo(publicSearchKb({ text: article.title, locale, limit: SIMILAR_MAX + 1 + article.more.length }), [article.number, ...article.more.map((card) => card.number)]);
  const t = await getTranslations('kbReader');
  // Ссылки на статьи (K-T3): заголовок и адрес только у статей, копия которых видна посетителю.
  const numbers = [...new Set(article.doc.blocks.flatMap((block) => (block.type === 'articleLink' ? [block.attrs.articleNumber] : [])))];
  const links = numbers.length > 0 ? await publicArticleLinks({ numbers, locale }) : new Map<number, { title: string; href: string }>();
  const address = publicArticlePath(locale, article.number, article.slug);
  const original = publicArticlePath(article.originalLocale, article.number, '');
  const base = getEnv().HUB_URL;
  const url = absoluteUrl(base, address);
  const crumbs = [{ name: t('breadcrumbs.home'), url: absoluteUrl(base, publicHomePath(locale)) },
    ...article.crumbs.map(c => ({ name: c.name, url: absoluteUrl(base, publicSectionPath(locale, c.number, c.slug)) })),
    { name: article.title, url }];
  const languageName = (code: Locale) => t(`languages.${code}`);
  const originalLink = (
    <a href={original} className="font-semibold underline" hrefLang={article.originalLocale}>
      {t('article.original', { language: languageName(article.originalLocale) })}
    </a>
  );

  return (
    // Одна живая область страницы: итог оценки и комментария (находка U-M1); пометки о языке живыми не являются.
    <LiveStatus>
      {!article.isMachine && !article.isFallback && <StructuredData nodes={[...articleGraph(article, url), breadcrumbGraph(crumbs)]} />}
      {/* Просмотр считает сервер по сигналу из браузера: страница отдаётся из кеша (веха K8, KB-53). */}
      <ViewBeacon number={article.number} locale={article.locale} />
      <article className="flex flex-col gap-4" data-testid="reader-article" data-locale={article.locale} data-fallback={article.isFallback ? 'true' : undefined}>
        <Breadcrumbs
          label={t('breadcrumbs.label')}
          items={[{ label: t('breadcrumbs.home'), href: publicHomePath(locale) }, ...article.crumbs.map((crumb) => ({ label: crumb.name, href: publicSectionPath(locale, crumb.number, crumb.slug) }))]}
        />
        <ArticleHeader
          title={article.title}
          locale={article.locale}
          meta={[t('article.updated', { date: formatDate(article.publishedOn, locale) }), ...(article.productVersion ? [t('article.productVersion', { version: article.productVersion })] : [])]}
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
        <Card>
          <CardContent className="pt-6" lang={article.locale}>
            <DocView
              doc={article.doc}
              hideEmptySections
              labels={{ warning: t('view.warning'), info: t('view.info'), step: (n) => t('view.step', { n }), articleUnavailable: t('view.articleUnavailable'), video: t('view.video'), videoPlay: t('view.videoPlay') }}
              // Страница статьи: политика пускает кадр видео, он загружается только по нажатию читателя (решение 0209).
              videoFrames
              articleLinks={(n) => links.get(n) ?? null}
              // Файл отдаёт маршрут files/[id] после проверки, что он упомянут в копии, видимой посетителю (решение 7).
              imageSrc={(fileId) => `${address}/files/${fileId.toLowerCase()}`}
            />
          </CardContent>
        </Card>
        {/* Версия для печати (поток Г, задача Г3): отдельная страница на общем компоненте PrintArticle. */}
        <p>
          <a href={publicArticlePath(article.locale, article.number, article.slug) + '.md'} className="me-3 inline-flex min-h-11 items-center text-link underline">{t('markdown')}</a>
          <ReaderLink href={publicPrintPath(locale, article.number, article.slug)} className="inline-flex min-h-11 items-center font-semibold text-link underline underline-offset-2">
            {t('print.link')}
          </ReaderLink>
          <ReaderLink href={`/${locale}/help/a/${article.number}-${article.slug}#export`} className="ms-3 inline-flex min-h-11 items-center font-semibold text-link underline underline-offset-2">
            {t('export.inCabinet')}
          </ReaderLink>
        </p>
        {/* Оценка статьи (поток В, решения 0231 и 0232): от посетителя, POST /api/kb/feedback без кук и свободного текста,
            язык показанной копии. Комментариев на открытой странице нет (KB-60). */}
        <Card>
          <CardContent className="pt-6">
            <FeedbackForm number={article.number} locale={article.locale} labels={await feedbackLabels()} />
          </CardContent>
        </Card>
        {/* "Похожие статьи" (макет 18.9; находка U-M8): поиск по заголовку статьи от имени читателя, без новых данных в
          модель; сама статья и статьи из "Ещё в разделе" не повторяются. Ничего не нашлось: блока нет. */}
      {similar.length > 0 && (
        <section aria-labelledby="reader-similar" className="flex flex-col gap-3" data-testid="reader-similar">
          <h2 id="reader-similar" className="text-sm font-semibold uppercase text-secondary-foreground">
            {t('article.similar')}
          </h2>
          <ArticleList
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
          <section aria-labelledby="reader-related" className="flex flex-col gap-3" data-testid="reader-related">
            <h2 id="reader-related" className="text-sm font-semibold uppercase text-secondary-foreground">
              {t('article.related')}
            </h2>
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
    </LiveStatus>
  );
}
