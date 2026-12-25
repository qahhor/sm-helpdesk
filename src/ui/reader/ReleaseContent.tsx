import type { ReleaseView } from '@/modules/hdk/api/release-reader';
import { formatDate } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { groupReleaseItems } from '@/modules/hdk/api/constants';
import { Card } from '@/ui/components/card';
import { PageTitle, SectionTitle } from '@/ui/components/typography';
import { SiteAnchor } from './SiteAddress';

/** Дата выпуска по правилам языка страницы: в базе день без времени. */
export const releaseDate = (day: string, locale: Locale) => formatDate(new Date(`${day}T12:00:00Z`), locale);

export function ReleaseContent({ release, labels, locale, external = false }: { release: ReleaseView; locale: Locale; labels: Record<string, string>; external?: boolean }) {
  return <article className="flex flex-col gap-4">
    <header className="flex flex-col gap-1">
      <p className="text-sm text-secondary-foreground"><span>{release.version}</span> · <time dateTime={release.releasedAt}>{releaseDate(release.releasedAt, locale)}</time></p>
      <PageTitle className="wrap-anywhere" lang={release.locale}>{release.title}</PageTitle>
      {release.intro && <p className="whitespace-pre-wrap" lang={release.locale}>{release.intro}</p>}
    </header>
    {/* Группы "Новое", "Улучшено", "Исправлено" (план HDK3, Г1): вид написан один раз, у группы. */}
    {groupReleaseItems(release.items).map((group) => (
      <section key={group.kind} aria-labelledby={`release-${group.kind}`} className="flex flex-col gap-2" data-kind={group.kind}>
        <SectionTitle id={`release-${group.kind}`}>{labels[group.kind]}</SectionTitle>
        <ul className="flex flex-col gap-3">
          {group.items.map((item, i) => <Card asChild key={i} className="p-3"><li>
            <p lang={item.locale} className="whitespace-pre-wrap wrap-anywhere">{item.text}</p>
            {item.links.map((link) => <SiteAnchor key={link.href} href={link.href} portal target={external ? '_blank' : undefined} rel={external ? 'noopener noreferrer' : undefined}
              className="me-3 text-link underline underline-offset-2">{link.kind === 'article' ? link.label : `${labels[link.kind]} #${link.label}`}</SiteAnchor>)}
          </li></Card>)}
        </ul>
      </section>
    ))}
  </article>;
}
