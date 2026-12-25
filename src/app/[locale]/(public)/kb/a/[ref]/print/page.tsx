import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { cache } from 'react';
import { formatDate } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { absoluteUrl, publicArticleLinks, publicArticlePage, publicArticlePath, publicHost } from '@/modules/hdk/api/public';
import { Alert } from '@/ui/components/alert';
import { DocView } from '@/ui/doc/DocView';
import { PrintArticle } from '@/ui/doc/PrintArticle';

// Версия для печати статьи открытой справки /{язык}/kb/a/{номер}-{slug}/print (веха K3, задача Г3; решение 15 плана
// K3). Чтение то же, что у страницы статьи (publicArticlePage от посетителя): закрытая статья, архивная без видимой
// замены и неверный номер дают "не найдено", прежний slug отвечает 308 на действующий адрес печати. Страница закрыта от
// индексации, canonical на статью. Оболочку справки скрывает правило globals.css по признаку PrintArticle.

const load = cache((ref: string, locale: Locale) => publicArticlePage({ ref, locale }));

export async function generateMetadata({ params }: PageProps<'/[locale]/kb/a/[ref]/print'>): Promise<Metadata> {
  const locale = (await getLocale()) as Locale;
  const found = await load((await params).ref, locale);
  if (found?.kind !== 'article') return {};
  const host = await publicHost();
  const t = await getTranslations('kbReader');
  return {
    title: t('print.title', { title: found.title }),
    alternates: { canonical: absoluteUrl(host.base, host.path(publicArticlePath(found.locale, found.number, found.slug))) },
    robots: { index: false, follow: false },
  };
}

export default async function KbPrintPage({ params }: PageProps<'/[locale]/kb/a/[ref]/print'>) {
  const locale = (await getLocale()) as Locale;
  const found = await load((await params).ref, locale);
  if (!found) notFound();
  if (found.kind === 'moved') permanentRedirect(`${found.to}/print`);
  const article = found;
  const t = await getTranslations('kbReader');
  const numbers = [...new Set(article.doc.blocks.flatMap((block) => (block.type === 'articleLink' ? [block.attrs.articleNumber] : [])))];
  const links = numbers.length > 0 ? await publicArticleLinks({ numbers, locale }) : new Map<number, { title: string; href: string }>();
  const host = await publicHost();
  const path = host.path(publicArticlePath(locale, article.number, article.slug));
  const original = `${t('article.original', { language: t(`languages.${article.originalLocale}`) })} (${absoluteUrl(host.base, host.path(publicArticlePath(article.originalLocale, article.number, '')))})`;
  return (
    <PrintArticle
      title={article.title}
      locale={article.locale}
      meta={[t('article.updated', { date: formatDate(article.publishedOn, locale) }), ...(article.productVersion ? [t('article.productVersion', { version: article.productVersion })] : [])]}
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
      address={absoluteUrl(host.base, host.path(publicArticlePath(article.locale, article.number, article.slug)))}
      addressLabel={t('print.address')}
      printLabel={t('print.button')}
    >
      <DocView
        doc={article.doc}
        hideEmptySections
        expandDetails
        labels={{ warning: t('view.warning'), info: t('view.info'), step: (n) => t('view.step', { n }), articleUnavailable: t('view.articleUnavailable'), video: t('view.video'), videoPlay: t('view.videoPlay') }}
        articleLinks={(n) => links.get(n) ?? null}
        imageSrc={(fileId) => `${path}/files/${fileId.toLowerCase()}`}
      />
    </PrintArticle>
  );
}
