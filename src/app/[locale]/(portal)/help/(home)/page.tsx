import { BookOpen } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import { localizedTitle } from '@/i18n/page-metadata';
import { clientHelpHome, clientHelpLatest, helpArticlePath, helpSectionPath } from '@/modules/hdk/api/reader';
import { clientChatEnabled, requireClientActor } from '@/modules/hdu/api';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { PageTitle, SectionTitle } from '@/ui/components/typography';
import { searchBoxLabels } from '@/ui/kb/labels';
import { ArticleList } from '@/ui/reader/ArticleList';
import { SearchSlot } from '@/ui/reader/SearchSlot';
import { SectionGrid } from '@/ui/reader/SectionGrid';
import { PortalSearchBox as SearchBox } from '../_reader/HelpJourney';
import { HelpColumns, HelpLinks, HelpSupport } from '../_reader/HelpPanels';

export const generateMetadata = localizedTitle('kbReader.meta.title', { index: false, follow: false });

export default async function HelpHomePage() {
  const client = await requireClientActor();
  const locale = (await getLocale()) as Locale;
  const t = await getTranslations('kbReader');
  const th = await getTranslations('client.help');
  const [home, latest, chat, labels] = await Promise.all([
    clientHelpHome(client, { locale }),
    clientHelpLatest(client, { locale }),
    clientChatEnabled(client.actor),
    searchBoxLabels(),
  ]);
  const spaces = home.spaces.filter((space) => space.sections.length > 0);
  return (
    <HelpColumns aside={<><HelpSupport chat={chat} /><HelpLinks /></>}>
      <Card asChild className="flex flex-col gap-4 p-4 tablet:p-6"><section data-testid="reader-hero">
        <div className="flex items-center gap-3">
          <span className="inline-flex size-section-head-icon shrink-0 items-center justify-center rounded-card bg-selected text-primary">
            <BookOpen aria-hidden className="size-6" />
          </span>
          <div className="min-w-0">
            <PageTitle size="hero" className="wrap-anywhere">{t('brand')}</PageTitle>
            <p className="mt-1 text-sm text-secondary-foreground">{t('home.lead')}</p>
          </div>
        </div>
        <SearchSlot>
          <SearchBox labels={{ ...labels, placeholder: th('placeholder') }} hero />
        </SearchSlot>
      </section></Card>
      {spaces.length === 0 && latest.length === 0 && (
        <EmptyState title={t('home.empty.title')} text={t('home.empty.text')} />
      )}
      {spaces.map((space) => (
        <section key={space.code} aria-labelledby={`space-${space.code}`} className="flex flex-col gap-3" data-testid="reader-space">
          <SectionTitle id={`space-${space.code}`}>{spaces.length > 1 ? space.name : t('home.sections')}</SectionTitle>
          <SectionGrid portal items={space.sections.map((card) => ({
            href: helpSectionPath(locale, card.number, card.slug),
            name: card.name,
            count: t('count', { count: card.articleCount }),
          }))} />
        </section>
      ))}
      {latest.length > 0 && (
        <section aria-labelledby="help-latest" className="flex flex-col gap-3">
          <SectionTitle id="help-latest">{th('latest')}</SectionTitle>
          <ArticleList testId="help-latest-list" items={latest.map((card) => ({
            href: helpArticlePath(locale, card.number, card.slug),
            title: card.title,
            summary: card.summary,
            ...(card.locale !== locale ? { lang: card.locale, note: t('article.fallback', { language: t(`languages.${card.locale}`) }) } : {}),
          }))} />
        </section>
      )}
    </HelpColumns>
  );
}
