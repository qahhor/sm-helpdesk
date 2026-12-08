import { localizedTitle } from '@/i18n/page-metadata';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getEnv } from '@/env';
import { getClientDates } from '@/i18n/dates';
import type { Locale } from '@/i18n/locales';
import { absoluteUrl, clientHelpArticle, clientHelpArticleLinks, helpArticlePath } from '@/modules/hdk/api/reader';
import { requireClientActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { DocView } from '@/ui/doc/DocView';
import { PrintArticle } from '@/ui/doc/PrintArticle';

export const generateMetadata = localizedTitle('kbReader.print.link', { index: false, follow: false });

// Версия для печати статьи в кабинете /{язык}/help/a/{номер}-{slug}/print (веха K3, задача Г3; решение 15 плана K3).
// Только вошедший клиент: чтение то же, что у страницы статьи кабинета (clientHelpArticle), публичная и клиентская
// статья. Архивная, закрытая и неверный номер дают "не найдено", прежний slug ведёт на действующий адрес печати (307,
// как страница статьи кабинета). Оболочку кабинета скрывает правило globals.css по признаку PrintArticle. Закрыта от
// индексации.

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

export default async function HelpPrintPage({ params }: PageProps<'/[locale]/help/a/[ref]/print'>) {
  const client = await requireClientActor();
  const ref = safeDecode((await params).ref);
  if (!ref) notFound();
  const locale = (await getLocale()) as Locale;
  const found = await clientHelpArticle(client, { ref, locale });
  if (!found || found.kind === 'archived') notFound();
  if (found.kind === 'moved') redirect(`${found.to}/print`);
  const article = found;
  const t = await getTranslations('kbReader');
  const d = await getClientDates();
  const numbers = [...new Set(article.doc.blocks.flatMap((block) => (block.type === 'articleLink' ? [block.attrs.articleNumber] : [])))];
  const links = await clientHelpArticleLinks(client, { numbers, locale });
  const path = helpArticlePath(locale, article.number, article.slug);
  const original = `${t('article.original', { language: t(`languages.${article.originalLocale}`) })} (${absoluteUrl(getEnv().HUB_URL, helpArticlePath(article.originalLocale, article.number, ''))})`;
  return (
    <PrintArticle
      title={article.title}
      locale={article.locale}
      meta={[t('article.updated', { date: d.date(article.publishedOn) }), ...(article.productVersion ? [t('article.productVersion', { version: article.productVersion })] : [])]}
      summary={article.summary}
      summaryLabel={t('article.summary')}
      notices={
        <>
          {article.isFallback && (
            <Alert tone="info" live={false}>
              {t('article.notTranslated', { language: t(`languages.${article.locale}`) })}
            </Alert>
          )}
          {/* Машинный и отстающий перевод на бумаге тоже помечен, адрес оригинала полный (находка U-M7, KB-64). */}
          {article.isMachine && (
            <Alert tone="info" live={false}>
              {t('article.machine')} {original}
            </Alert>
          )}
          {article.isOutdated && (
            <Alert tone="info" live={false}>
              {t('article.outdated')} {original}
            </Alert>
          )}
        </>
      }
      address={absoluteUrl(getEnv().HUB_URL, helpArticlePath(article.locale, article.number, article.slug))}
      addressLabel={t('print.address')}
      printLabel={t('print.button')}
    >
      <DocView
        doc={article.doc}
        hideEmptySections
        expandDetails
        labels={{ warning: t('view.warning'), info: t('view.info'), step: (n) => t('view.step', { n }), articleUnavailable: t('view.articleUnavailable'), video: t('view.video'), videoPlay: t('view.videoPlay') }}
        articleLinks={(n) => links.get(n) ?? null}
        // Файл отдаёт маршрут files/[id] кабинета после проверки, что он упомянут в копии, видимой клиенту.
        imageSrc={(fileId) => `${path}/files/${fileId.toLowerCase()}`}
      />
    </PrintArticle>
  );
}
