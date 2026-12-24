import { localizedTitle } from '@/i18n/page-metadata';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import { clientHelpSection, helpArticlePath, helpSectionPath } from '@/modules/hdk/api/reader';
import { clientChatEnabled, requireClientActor } from '@/modules/hdu/api';
import { Card } from '@/ui/components/card';
import { searchBoxLabels } from '@/ui/kb/labels';
import { PortalSearchBox } from '../../_reader/HelpJourney';
import { HelpColumns, HelpLinks, HelpSupport } from '../../_reader/HelpPanels';
import { ArticleCard, SectionHead } from '@/ui/reader/ArticleList';
import { Breadcrumbs } from '@/ui/reader/Breadcrumbs';
import { ExportActions } from '@/ui/reader/ExportActions';
import { SectionGrid } from '@/ui/reader/SectionGrid';
import { EmptyState } from '@/ui/components/EmptyState';
import { sectionIsEmpty } from '@/ui/reader/section-empty';
import { PageTitle, SectionLabel, SectionTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('kbReader.section.articles', { index: false, follow: false });

// Раздел справки в кабинете /{язык}/help/s/{номер}-{slug} (веха K3, задача Б2). То же ядро чтения, что у открытой
// зоны: клиент видит публичные и клиентские статьи раздела. Прежний и пропущенный slug перенаправляются на действующий
// адрес кодом 307, как страница решения этапа 1. Раздел без статьи, видимой клиенту: "не найдено" (решение 0231).

export default async function HelpSectionPage({ params }: PageProps<'/[locale]/help/s/[ref]'>) {
  const client = await requireClientActor();
  const locale = (await getLocale()) as Locale;
  const found = await clientHelpSection(client, { ref: (await params).ref, locale });
  if (!found) notFound();
  if (found.kind === 'moved') redirect(found.to);
  const t = await getTranslations('kbReader');
  const th = await getTranslations('client.help');
  const [chat, search] = await Promise.all([clientChatEnabled(client.actor), searchBoxLabels()]);
  const empty = sectionIsEmpty(found);
  return (
    <HelpColumns aside={<><HelpSupport chat={chat} /><HelpLinks /></>}>
      <Breadcrumbs
        label={t('breadcrumbs.label')}
        items={[
          { label: t('breadcrumbs.home'), href: `/${locale}/help` },
          ...found.crumbs.map((crumb) => ({ label: crumb.name, href: helpSectionPath(locale, crumb.number, crumb.slug) })),
          { label: found.name },
        ]}
      />
      <Card className="flex flex-col gap-4 p-4 tablet:p-5">
        <SectionHead
          title={<PageTitle className="wrap-anywhere">{found.name}</PageTitle>}
          description={found.description}
          lang={found.titleLocale}
          count={empty ? undefined : t('count', { count: found.articles.length + found.children.reduce((sum, child) => sum + child.articleCount, 0) })}
        />
        <PortalSearchBox labels={{ ...search, placeholder: search.label }} />
      </Card>
      {empty && <EmptyState text={t('section.empty')} />}
      {found.children.length > 0 && (
        <section aria-labelledby="section-children" className="flex flex-col gap-3">
          <SectionLabel id="section-children">{t('section.children')}</SectionLabel>
          <SectionGrid portal items={found.children.map((card) => ({ href: helpSectionPath(locale, card.number, card.slug), name: card.name, count: t('count', { count: card.articleCount }) }))} />
        </section>
      )}
      {found.articles.length > 0 && (
        <ArticleCard
          id="section-articles"
          title={t('section.articles')}
          items={found.articles.map((card) => ({
            href: helpArticlePath(locale, card.number, card.slug),
            title: card.title,
            summary: card.summary,
            ...(card.locale !== locale ? { lang: card.locale, note: t('article.fallback', { language: t(`languages.${card.locale}`) }) } : {}),
          }))}
        />
      )}
      {!empty && <div id="export">
        <Card className="flex flex-col gap-3 p-4">
          <SectionTitle size="sub">{th('saveSection')}</SectionTitle>
          <ExportActions target="section" number={found.number} locale={locale} />
        </Card>
      </div>}
    </HelpColumns>
  );
}
