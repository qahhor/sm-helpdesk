import type { ReleaseView } from '@/modules/hdk/api/release-reader';
import { Card } from '@/ui/components/card';
import { PageTitle } from '@/ui/components/typography';

export function ReleaseContent({ release, labels, external = false }: { release: ReleaseView; labels: Record<string, string>; external?: boolean }) {
  return <article className="flex flex-col gap-4">
    <header className="flex flex-col gap-1">
      <p className="text-sm text-secondary-foreground"><span>{release.version}</span> · <time dateTime={release.releasedAt}>{release.releasedAt}</time></p>
      <PageTitle className="wrap-anywhere" lang={release.locale}>{release.title}</PageTitle>
      {release.intro && <p className="whitespace-pre-wrap" lang={release.locale}>{release.intro}</p>}
    </header>
    <ul className="flex flex-col gap-3">
      {release.items.map((item, i) => <Card asChild key={i} className="p-3"><li>
        <p className="text-sm font-semibold text-secondary-foreground">{labels[item.kind]}</p>
        <p lang={item.locale} className="whitespace-pre-wrap wrap-anywhere">{item.text}</p>
        {item.links.map((link) => <a key={link.href} href={link.href} target={external ? '_blank' : undefined} rel={external ? 'noopener noreferrer' : undefined}
          className="me-3 text-link underline underline-offset-2">{link.kind === 'article' ? link.label : `${labels[link.kind]} #${link.label}`}</a>)}
      </li></Card>)}
    </ul>
  </article>;
}
