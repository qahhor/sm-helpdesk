import { PencilLine } from 'lucide-react';
import { notFound, redirect } from 'next/navigation';
import { after } from 'next/server';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import type { Locale } from '@/i18n/locales';
import { logSearchClick } from '@/modules/hdk/api/search-log';
import { staffKbArticle, staffKbArticleLinks, staffKbArticlePath, staffKbSectionPath } from '@/modules/hdk/api/staff-reader';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent } from '@/ui/components/card';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { docCodeLabels } from '@/ui/doc/code-labels';
import { DocView } from '@/ui/doc/DocView';
import { docOutline, TOC_MIN_HEADINGS } from '@/ui/doc/outline';
import { ArticleSummary } from '@/ui/reader/ArticleHeader';
import { ArticlePager } from '@/ui/reader/ArticlePager';
import { KbReadPage } from '../../_view/KbReadPage';

export const generateMetadata = localizedTitle('agent.kb.read.title');

// Статья базы знаний для чтения сотрудником (план HDK3, Б1). Текст только из hdk_published от актора сотрудника: база
// без уровня, черновик, архив и неверный номер неотличимы, "не найдено". Документ рисует тот же DocView, что у клиента.
// Кому статья видна, написано рядом с датой: внутренний текст сотрудник не должен принять за клиентский.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** В оглавление идут заголовки второго уровня, как у справки клиента. */
const TOC_LEVEL = 2;
const AUDIENCE_TONE = { internal: 'orange', clients: 'blue', public: 'green' } as const;

export default async function KbReadArticlePage({ params, searchParams }: { params: Promise<{ ref: string }>; searchParams: Promise<{ from?: string | string[] }> }) {
  const staff = await requireStaffActor();
  const locale = (await getLocale()) as Locale;
  const { from } = await searchParams;
  const logId = typeof from === 'string' && UUID.test(from) ? from : null;
  const article = await staffKbArticle(staff, { ref: (await params).ref, locale });
  if (!article) notFound();
  if (article.kind === 'moved') redirect(`${article.to}${logId ? `?from=${logId}` : ''}`);
  // Переход из поиска: строка журнала узнаёт, что ответ нашёлся. Имени сотрудника в ней нет.
  if (logId) after(() => logSearchClick({ logId, number: article.number }));

  const r = await getTranslations('agent.kb.read');
  const k = await getTranslations('agent.kb');
  const s = await getTranslations('agent.solutions');
  const t = await getTranslations('kbReader');
  const d = await getDates();
  const numbers = [...new Set(article.doc.blocks.flatMap((block) => (block.type === 'articleLink' ? [block.attrs.articleNumber] : [])))];
  const links = await staffKbArticleLinks(staff, { numbers, locale });
  const outline = docOutline(article.doc, { hideEmptySections: true }).filter((item) => item.level === TOC_LEVEL);
  const bare = (path: string) => path.slice(locale.length + 1);
  const pager = (card: typeof article.prev) => card && { href: staffKbArticlePath(locale, card.number, card.slug), title: card.title, ...(card.locale !== locale ? { lang: card.locale } : {}) };

  return (
    <KbReadPage
      staff={staff}
      title={article.title}
      crumbs={[
        { label: article.space.name, href: `/agent/kb/read/b/${article.space.code}` },
        ...article.crumbs.map((crumb) => ({ label: crumb.name, href: bare(staffKbSectionPath(locale, crumb.number, crumb.slug)) })),
        { label: `#${article.number}` },
      ]}
      place={{ space: article.space.code, sections: article.crumbs.map((crumb) => crumb.number), article: article.number }}
      action={article.canEdit ? (
        <Link href={`/agent/solutions/${article.number}`} className={buttonVariants({ variant: 'primary' })}>
          <PencilLine className="size-4" aria-hidden />{r('edit')}
        </Link>
      ) : undefined}
      meta={
        <>
          <StatusLabel tone={AUDIENCE_TONE[article.audience]}>{k(`spaces.audiences.${article.audience}`)}</StatusLabel>
          <span>{k(`types.${article.type}`)}</span>
          <span>{t('article.updated', { date: d.date(article.publishedOn) })}</span>
          {article.productVersion && <span>{t('article.productVersion', { version: article.productVersion })}</span>}
        </>
      }
    >
      <article className="flex min-w-0 max-w-prose flex-col gap-4" data-testid="kb-read-article" data-locale={article.locale}>
        {article.summary && <ArticleSummary id="kb-read-summary" testId="kb-read-summary" label={t('article.summary')} summary={article.summary} locale={article.locale} />}
        {article.isFallback && <Alert tone="info" live={false}>{t('article.notTranslated', { language: t(`languages.${article.locale}`) })}</Alert>}
        {article.isMachine && <Alert tone="info" live={false}>{t('article.machine')}</Alert>}
        {article.isOutdated && <Alert tone="info" live={false}>{t('article.outdated')}</Alert>}
        {outline.length >= TOC_MIN_HEADINGS && (
          <details className="rounded-card bg-card px-4 shadow-hairline">
            <summary className="cursor-pointer rounded-control py-3 font-semibold text-link outline-none focus-visible:ring-2 focus-visible:ring-ring">{t('toc.label')}</summary>
            <ol lang={article.locale} className="divide-y divide-border pb-2">
              {outline.map((item) => (
                <li key={item.id}>
                  <a href={`#${item.anchor}`} className="flex min-h-11 items-center rounded-control py-2 text-sm text-link wrap-anywhere outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{item.text}</a>
                </li>
              ))}
            </ol>
          </details>
        )}
        <Card>
          <CardContent className="pt-6 [&_h2]:scroll-mt-24 [&_h3]:scroll-mt-24" lang={article.locale}>
            <DocView
              doc={article.doc}
              hideEmptySections
              labels={{ warning: s('view.warning'), info: s('view.info'), step: (n) => s('view.step', { n }), articleUnavailable: r('linkUnavailable'), video: k('blocks.view.video'), videoPlay: k('blocks.view.videoPlay'), code: await docCodeLabels() }}
              videoFrames
              articleLinks={(number) => links.get(number) ?? null}
              imageSrc={(fileId) => `/${locale}/agent/solutions/${article.number}/files/${fileId}`}
            />
          </CardContent>
        </Card>
        <ArticlePager prev={pager(article.prev)} next={pager(article.next)} labels={{ nav: t('pager.nav'), prev: t('pager.prev'), next: t('pager.next') }} />
      </article>
    </KbReadPage>
  );
}
