import { Link } from '@/i18n/navigation';
import type { ReleaseSummary } from '@/modules/hdk/api/release-reader';
import { Card } from '@/ui/components/card';
import { PageTitle, SectionTitle } from '@/ui/components/typography';

export function ReleaseList({ items, base, labels, personal = false }: { items: ReleaseSummary[]; base: string; labels: Record<string, string>; personal?: boolean }) {
  return <>
    <PageTitle>{labels.title}</PageTitle>
    {items.length ? <ul className="flex flex-col gap-3">{items.map((item) => <Card asChild key={item.version} className="p-4"><li>
      <p className="text-sm text-secondary-foreground">{item.version} · <time dateTime={item.releasedAt}>{item.releasedAt}</time>{personal && !item.read && <> · {labels.unread}</>}</p>
      <SectionTitle lang={item.locale}><Link href={`${base}/${item.version}`} prefetch={false} className="text-link underline underline-offset-2">{item.title}</Link></SectionTitle>
      {item.intro && <p className="whitespace-pre-wrap" lang={item.locale}>{item.intro}</p>}
    </li></Card>)}</ul> : <p>{labels.empty}</p>}
  </>;
}
