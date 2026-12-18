import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/ui/components/button';
import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import { clientHelpHome, helpSectionPath } from '@/modules/hdk/api/reader';
import { requireClientActor } from '@/modules/hdu/api';
import { EmptyState } from '@/ui/components/EmptyState';
import { searchBoxLabels } from '@/ui/kb/labels';
import { SearchBox } from '@/ui/kb/SearchBox';
import { SearchSlot } from '@/ui/reader/SearchSlot';
import { SectionGrid } from '@/ui/reader/SectionGrid';
import { PageTitle, SectionLabel } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('kbReader.meta.title', { index: false, follow: false });

// Главная справки в кабинете (веха K3, задача Б2): пространства, открытые клиенту (публичные и клиентские), и их
// разделы со счётчиками статей, видимых ему. Страница кабинета: только после входа, в поиск не попадает.

export default async function HelpHomePage() {
  const releases = await getTranslations('releaseReader');
  const client = await requireClientActor();
  const locale = (await getLocale()) as Locale;
  const t = await getTranslations('kbReader');
  const home = await clientHelpHome(client, { locale });
  const spaces = home.spaces.filter((space) => space.sections.length > 0);
  return (
    <>
      <section className="flex flex-col gap-3" data-testid="reader-hero">
        <PageTitle size="hero" className="wrap-anywhere">
          {t('brand')}
        </PageTitle>
        <p className="text-secondary-foreground">{t('home.lead')}</p>
        {/* Цель касания не меньше 44 px и не шире текста (приёмка KA, kb-reading.spec.ts). */}
        <a href={`/${locale}/help/releases`} className="inline-flex min-h-11 items-center self-start text-link underline">{releases('title')}</a>
        <SearchSlot>
          <SearchBox zone="portal" locale={locale} labels={await searchBoxLabels()} hero />
        </SearchSlot>
      </section>
      {spaces.length === 0 ? (
        <EmptyState
          title={t('home.empty.title')}
          text={t('home.empty.text')}
          action={<Link href="/tickets/new" className={buttonVariants({ variant: 'secondary' })}>{t('ask.button')}</Link>}
        />
      ) : (
        spaces.map((space) => (
          <section key={space.code} aria-labelledby={`space-${space.code}`} className="flex flex-col gap-3" data-testid="reader-space">
            <SectionLabel id={`space-${space.code}`}>{spaces.length > 1 ? space.name : t('home.sections')}</SectionLabel>
            <SectionGrid items={space.sections.map((card) => ({ href: helpSectionPath(locale, card.number, card.slug), name: card.name, count: t('count', { count: card.articleCount }) }))} />
          </section>
        ))
      )}
    </>
  );
}
