import type { ReactNode } from 'react';
import { ChevronRight, History, LifeBuoy, ScrollText, TriangleAlert } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { Card } from '@/ui/components/card';
import { SectionTitle } from '@/ui/components/typography';
import { ContactActions } from './HelpJourney';

/** Та же сетка, что у главной кабинета. На телефоне порядок задаёт разметка. */
export function HelpColumns({ children, aside }: { children: ReactNode; aside: ReactNode }) {
  return (
    <div data-wide className="grid grid-cols-1 items-start gap-5 laptop:grid-cols-[minmax(0,1fr)_var(--spacing-home-side)] laptop:gap-x-6">
      <div className="flex min-w-0 flex-col gap-5">{children}</div>
      <aside className="flex min-w-0 flex-col gap-5">{aside}</aside>
    </div>
  );
}

export async function HelpLinks() {
  const t = await getTranslations();
  const links = [
    { href: '/problems', icon: TriangleAlert, label: t('client.problems.homeLink') },
    { href: '/help/releases', icon: History, label: t('releaseReader.title') },
    { href: '/tickets?scope=mine', icon: ScrollText, label: t('client.home.myTickets') },
  ];
  return (
    <Card className="p-2">
      <SectionTitle className="px-2 pt-2 pb-3">{t('client.help.links')}</SectionTitle>
      <ul className="divide-y divide-border">
        {links.map(({ href, icon: Icon, label }) => (
          <li key={href}>
            <Link href={href} className="group flex min-h-control items-center gap-3 rounded-control px-2 py-3 text-sm font-semibold outline-none hover:bg-card-soft hover:text-link focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
              <Icon aria-hidden className="size-5 shrink-0 text-link" />
              {label}
              <ChevronRight aria-hidden className="ms-auto size-4 shrink-0 text-muted-foreground group-hover:text-link" />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export async function HelpSupport({ chat }: { chat: boolean }) {
  const t = await getTranslations();
  return (
    <Card className="flex flex-col gap-3 p-4">
      <SectionTitle className="flex items-center gap-2">
        <LifeBuoy aria-hidden className="size-5 shrink-0 text-link" />
        {t('kb.search.page.ask.title')}
      </SectionTitle>
      <p className="text-sm text-secondary-foreground">{t('client.help.contactHint')}</p>
      <ContactActions request={t('kbReader.ask.button')} chat={chat ? t('client.chat.title') : null} />
    </Card>
  );
}
