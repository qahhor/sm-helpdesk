import { localizedTitle } from '@/i18n/page-metadata';
import { after } from 'next/server';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getClientDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/locales';
import { clientSolutionPage } from '@/modules/hdk/api/client';
import { searchKb } from '@/modules/hdk/api/kb-search';
import { SIMILAR_MAX, similarTo } from '@/ui/reader/similar';
import { clientHelpArticle, clientHelpArticleLinks, clientHelpNav, helpArticlePath, helpPrintPath, helpSectionPath } from '@/modules/hdk/api/reader';
import { listActiveModules } from '@/modules/hdr/api';
import { noteArticleView } from '@/modules/hdk/api/article-metrics';
import { requireClientActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { ReturnToResults } from '../../_reader/HelpJourney';
import { ArticleToc } from '@/ui/reader/ArticleToc';
import { docOutline, TOC_MIN_HEADINGS } from '@/ui/doc/outline';
import { DocView } from '@/ui/doc/DocView';
import { docCodeLabels } from '@/ui/doc/code-labels';
import { ApiNavList } from '@/ui/reader/ApiNav';
import { ReaderNavList } from '@/ui/reader/ReaderNav';
import { ArticlePager } from '@/ui/reader/ArticlePager';
import { ArticleList } from '@/ui/reader/ArticleList';
import { Breadcrumbs } from '@/ui/reader/Breadcrumbs';
import { ExportActions } from '@/ui/reader/ExportActions';
import { LiveStatus } from '@/ui/reader/LiveStatus';
import { ReaderLink } from '@/ui/reader/ReaderLink';
import { ArticleComments } from '../../_reader/ArticleComments';
import { ArticleFeedback } from '../../_reader/ArticleFeedback';
import { ArticleSummary } from '@/ui/reader/ArticleHeader';
import { PageTitle, SectionLabel, SectionTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('kbReader.brand', { index: false, follow: false });

// Страница решения для вошедшего клиента (ТЗ 8.3 "Страница решения"; план M5, задача 4; FR-SOL-15, 17, решения 9, 11,
// 12, 16). Текст только из hdk_published (CLAUDE.md): модуль, пометки перевода, оценка и комментарии. Черновик,
// внутреннее и несуществующее решение неразличимы: "не найдено". Снятое решение: "Решение больше не действует" с
// кнопкой нового обращения. Документ рисуется компонентами (DocView), HTML из него не вставляется.
//
// Веха K3, задача Б2 (решения 0230 и 0231). Страницу открывает ядро чтения справки (clientHelpArticle): статья вида
// для чтения, копия которой видна клиенту; фрагмент для AI скрыт по виду (решение 0229, пункт 3). От него же хлебные
// крошки, "Ещё в разделе" и ссылка на замену архивной статьи, если замена клиенту видна. Модуль, файлы и исход
// подсказки по-прежнему даёт точка входа этапа 1 (clientSolutionPage). Ссылки-блоки получают заголовок только у статей
// вида для чтения (clientHelpArticleLinks). Адрес с прежним slug перенаправляется кодом 307. В поиск страница не
// попадает (noindex).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

export default async function SolutionPage({ params, searchParams }: { params: Promise<{ ref: string }>; searchParams: Promise<{ s?: string }> }) {
  const client = await requireClientActor();
  const ref = safeDecode((await params).ref);
  if (!ref) notFound();
  const locale = (await getLocale()) as Locale;
  const { s: session } = await searchParams;
  const sessionId = session && UUID.test(session) ? session : null;
  const found = await clientHelpArticle(client, { ref, locale });
  if (!found) notFound();
  // Адрес с устаревшим или пропущенным slug ведёт на верный: одна страница на решение (код 307, как на этапе 1).
  if (found.kind === 'moved') redirect(`${found.to}${sessionId ? `?s=${sessionId}` : ''}`);
  const t = await getTranslations('client.solution');
  const tr = await getTranslations('kbReader');

  if (found.kind === 'archived')
    return (
      <Card data-testid="solution-archived">
        <EmptyState
          title={t('archived.title')}
          text={t('archived.text')}
          action={
            <Link href="/tickets/new" className={buttonVariants()}>
              {t('newRequest')}
            </Link>
          }
        />
        {/* Замена архивной статьи (решение 0212, пункт 15): только если она видна клиенту. */}
        {found.replacement && (
          <p className="flex flex-wrap items-center justify-center gap-x-2 px-4 pb-6 text-center" data-testid="solution-replacement">
            <span>{tr('archived.replacement')}</span>
            <ReaderLink href={found.replacement.href} className="inline-flex min-h-target items-center font-semibold text-link underline underline-offset-2 wrap-anywhere">
              {found.replacement.title}
            </ReaderLink>
          </p>
        )}
      </Card>
    );

  const article = found;
  const tree = article.api ? null : await clientHelpNav(client, { space: article.space.code, section: article.crumbs.at(-1)?.number ?? null, locale });
  const page = await clientSolutionPage(client, { ref: `${article.number}-${article.slug}`, locale });
  const similar = await similarTo(searchKb(client.actor, { text: article.title, locale, limit: SIMILAR_MAX + 1 + article.more.length, like: article.number }), [article.number, ...article.more.map((card) => card.number)]);
  // Между двумя чтениями статью могли снять: тогда её нет.
  if (!page || page.kind !== 'solution') notFound();
  const { solution } = page;
  // Просмотр в кабинете (веха K8, KB-53): после ответа (after), системой после проверки видимости; из подсказки (?s=)
  // статья отмечается открытой.
  after(() => noteArticleView(client.actor, { number: solution.number, locale: solution.locale, zone: 'cabinet', ...(sessionId ? { sessionId } : {}) }));
  const d = await getClientDates();
  const modules = await listActiveModules(client.actor, locale);
  const moduleNames = solution.moduleIds.map((id) => modules.find((m) => m.moduleId === id)?.name).filter((name): name is string => Boolean(name));
  const files = new Set(solution.fileIds);
  // Ссылки на статьи (веха K1, задача 1; K-T3): заголовок и адрес только у статей, копия которых видна клиенту.
  const numbers = solution.doc.blocks.flatMap((block) => (block.type === 'articleLink' ? [block.attrs.articleNumber] : []));
  const links = await clientHelpArticleLinks(client, { numbers: [...new Set(numbers)], locale });
  const original = `/${solution.originalLocale}/help/a/${page.canonicalRef}`;
  const th = await getTranslations('client.help');
  const outline = docOutline(solution.doc, { hideEmptySections: true }).filter((item) => item.level === 2);
  const languageName = (code: string) => t(`languages.${code}`);

  return (
    // Одна живая область страницы: итог оценки и комментария (находка U-M1); пометки о языке живыми не являются.
    <LiveStatus>
      <article data-wide className="grid min-w-0 grid-cols-1 items-start gap-5 laptop:grid-cols-[minmax(0,1fr)_var(--spacing-home-side)] laptop:grid-rows-[auto_1fr] laptop:gap-x-6" data-testid="solution-page" data-locale={solution.locale}>
        <div className="flex min-w-0 flex-col gap-4">
          <ReturnToResults label={th('back')} />
          <Breadcrumbs
            label={tr('breadcrumbs.label')}
            items={[{ label: tr('breadcrumbs.home'), href: `/${locale}/help` }, ...article.crumbs.map((crumb) => ({ label: crumb.name, href: helpSectionPath(locale, crumb.number, crumb.slug) }))]}
          />
          <header className="flex flex-col gap-2">
            <PageTitle className="wrap-anywhere">{solution.title}</PageTitle>
            <p className="text-sm text-secondary-foreground">
              {moduleNames.length > 0 && <span>{t('module', { module: moduleNames.join(', ') })} · </span>}
              {t('updated', { date: d.date(solution.publishedOn) })}
              {solution.productVersion && <span> · {t('productVersion', { version: solution.productVersion })}</span>}
              {article.changedIn && <> · <Link href={`/help/releases/${article.changedIn}`} className="text-link underline underline-offset-2">{tr('article.changedIn', { version: article.changedIn })}</Link></>}
            </p>
          </header>
          {/* "Коротко" первым блоком (KB-61, веха K1, задача 2): ответ одним-двумя предложениями из опубликованной копии. */}
          {solution.summary && <ArticleSummary id="solution-summary" testId="solution-summary" label={t('summary')} summary={solution.summary} locale={solution.locale} />}
          {page.notTranslated && <Alert tone="info" live={false}>{t('notTranslated', { language: languageName(solution.locale) })}</Alert>}
          {solution.isMachine && (
            <Alert tone="info" live={false}>
              {t('machine')}{' '}
              <a href={original} className="font-semibold underline" lang={solution.originalLocale}>
                {t('original', { language: languageName(solution.originalLocale) })}
              </a>
            </Alert>
          )}
          {solution.isOutdated && (
            <Alert tone="info" live={false}>
              {t('outdated')}{' '}
              <a href={original} className="font-semibold underline" lang={solution.originalLocale}>
                {t('original', { language: languageName(solution.originalLocale) })}
              </a>
            </Alert>
          )}
          {outline.length >= TOC_MIN_HEADINGS && (
            <details className="rounded-card bg-card px-4 shadow-hairline laptop:hidden">
              <summary className="cursor-pointer rounded-control py-3 font-semibold text-link outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {tr('toc.label')}
              </summary>
              <ol lang={solution.locale} className="divide-y divide-border pb-2">
                {outline.map((item) => (
                  <li key={item.id}>
                    <a href={`#${item.anchor}`} className="flex min-h-target items-center rounded-control py-2 text-sm text-link wrap-anywhere outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                      {item.text}
                    </a>
                  </li>
                ))}
              </ol>
            </details>
          )}
          <Card>
            <CardContent className="pt-6 [&_h2]:scroll-mt-24 [&_h3]:scroll-mt-24" lang={solution.locale}>
              <DocView
                doc={solution.doc}
                hideEmptySections
                labels={{ warning: t('view.warning'), info: t('view.info'), step: (n) => t('view.step', { n }), articleUnavailable: t('view.articleUnavailable'), video: t('view.video'), videoPlay: t('view.videoPlay'), code: await docCodeLabels() }}
                // Страница статьи: политика пускает кадр видео, он загружается только по нажатию читателя (решение 0209).
                videoFrames
                articleLinks={(n) => links.get(n) ?? null}
                imageSrc={(fileId) => (files.has(fileId.toLowerCase()) ? `/${locale}/help/a/${page.canonicalRef}/files/${fileId.toLowerCase()}` : null)}
              />
            </CardContent>
          </Card>
          {/* "Назад / Далее" по разделу (DOC1-2, решение 0490): соседи из видимых читателю копий раздела. */}
          <ArticlePager
            prev={article.prev ? { href: helpArticlePath(locale, article.prev.number, article.prev.slug), title: article.prev.title, ...(article.prev.locale !== locale ? { lang: article.prev.locale } : {}) } : null}
            next={article.next ? { href: helpArticlePath(locale, article.next.number, article.next.slug), title: article.next.title, ...(article.next.locale !== locale ? { lang: article.next.locale } : {}) } : null}
            labels={{ nav: tr('pager.nav'), prev: tr('pager.prev'), next: tr('pager.next') }}
          />
          {/* Оценка статьи (поток В, решения 0231 и 0232): "Да" и "Нет" с причиной, язык показанной копии, исход сессии
              подсказки (?s=) обновляется вместе с оценкой. */}
          <Card>
            <CardContent className="pt-6">
              <ArticleFeedback number={article.number} locale={article.locale} sessionId={sessionId} />
            </CardContent>
          </Card>
        </div>
        <aside className="flex min-w-0 flex-col gap-4 laptop:col-start-2 laptop:row-span-2 laptop:row-start-1">
          {tree && (
            <nav aria-label={tr('tree')} className="rounded-card bg-card p-2 shadow-hairline">
              <ReaderNavList tree={tree} current={article.number} locale={locale} hrefs={{ section: (number, slug) => helpSectionPath(locale, number, slug), article: (number, slug) => helpArticlePath(locale, number, slug) }} />
            </nav>
          )}
          {article.api && (
            <nav aria-label={tr('api.nav')} className="rounded-card bg-card p-2 shadow-hairline">
              <ApiNavList tree={article.api} current={article.number} locale={locale} hrefOf={(item) => helpArticlePath(locale, item.number, item.slug)} />
            </nav>
          )}
          <ArticleToc label={tr('toc.label')} items={outline} />
          <Card className="flex flex-col gap-2 p-4">
            <SectionTitle size="sub">{th('saveArticle')}</SectionTitle>
            {/* Версия для печати (поток Г, задача Г3): отдельная страница на общем компоненте PrintArticle. */}
            <div id="export"><ExportActions target="article" number={article.number} locale={locale} /></div>
            <p>
              <ReaderLink href={helpPrintPath(locale, article.number, article.slug)} className="inline-flex min-h-target items-center font-semibold text-link underline underline-offset-2">
                {tr('print.link')}
              </ReaderLink>
            </p>
          </Card>
          {/* "Похожие статьи" (макет 18.9; находка U-M8): поиск по заголовку статьи от имени читателя, без новых данных в
              модель; сама статья и статьи из "Ещё в разделе" не повторяются. Ничего не нашлось: блока нет. */}
          {similar.length > 0 && (
            <section aria-labelledby="reader-similar" className="flex flex-col gap-3" data-testid="reader-similar">
              <SectionLabel id="reader-similar">{tr('article.similar')}</SectionLabel>
              <ArticleList
                testId="reader-similar-list"
                items={similar.map((card) => ({
                  href: helpArticlePath(locale, card.number, card.slug),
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
              <SectionLabel id="reader-related">{tr('article.related')}</SectionLabel>
              <ArticleList
                testId="reader-related-list"
                items={article.more.map((card) => ({
                  href: helpArticlePath(locale, card.number, card.slug),
                  title: card.title,
                  summary: card.summary,
                  ...(card.locale !== locale ? { lang: card.locale } : {}),
                }))}
              />
            </section>
          )}
        </aside>
        {/* Комментарии клиентов (поток В; KB-60: только в кабинете, после модерации) на языке показанной копии. */}
        <Card className="min-w-0 laptop:col-start-1 laptop:row-start-2">
          <CardContent className="pt-6">
            <ArticleComments client={client} number={article.number} locale={article.locale} />
          </CardContent>
        </Card>
      </article>
    </LiveStatus>
  );
}
