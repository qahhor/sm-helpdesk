import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { localizedTitle } from '@/i18n/page-metadata';
import type { Locale } from '@/i18n/locales';
import { groupReleaseItems, PRODUCT_VERSION_PATTERN } from '@/modules/hdk/api/constants';
import { staffKbRelease } from '@/modules/hdk/api/staff-reader';
import { requireStaffActor } from '@/modules/hdu/api';
import { Card } from '@/ui/components/card';
import { SectionTitle } from '@/ui/components/typography';
import { ReaderLink } from '@/ui/reader/ReaderLink';
import { KbReadPage } from '../../_view/KbReadPage';

export const generateMetadata = localizedTitle('agent.kb.read.releases');

export default async function KbReadReleasePage({ params }: { params: Promise<{ version: string }> }) {
  const staff = await requireStaffActor();
  const { version } = await params;
  if (!PRODUCT_VERSION_PATTERN.test(version)) notFound();
  const locale = (await getLocale()) as Locale;
  const release = await staffKbRelease(staff, { version, locale });
  if (!release) notFound();
  const r = await getTranslations('agent.kb.read');
  const t = await getTranslations('releaseReader');
  const d = await getDates();
  return (
    <KbReadPage
      staff={staff}
      title={release.title}
      crumbs={[{ label: r('releases'), href: '/agent/kb/read/releases' }, { label: release.version }]}
      meta={<span>{release.version} · {d.date(`${release.releasedAt}T12:00:00Z`)}</span>}
    >
      <div className="flex max-w-prose flex-col gap-3">
        {release.intro && <p className="whitespace-pre-wrap" lang={release.locale}>{release.intro}</p>}
        {groupReleaseItems(release.items).map((group) => (
          <section key={group.kind} aria-labelledby={`release-${group.kind}`} className="flex flex-col gap-2" data-kind={group.kind}>
            <SectionTitle id={`release-${group.kind}`}>{t(group.kind)}</SectionTitle>
            <ul className="flex flex-col gap-3">
              {group.items.map((item, index) => (
                <Card asChild key={index} className="p-3">
                  <li>
                    <p lang={item.locale} className="whitespace-pre-wrap wrap-anywhere">{item.text}</p>
                    {item.links.map((link) => <ReaderLink key={link.href} href={link.href} className="text-link underline underline-offset-2">{link.label}</ReaderLink>)}
                  </li>
                </Card>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </KbReadPage>
  );
}
