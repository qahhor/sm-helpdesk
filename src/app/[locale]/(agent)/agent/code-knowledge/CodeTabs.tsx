import { ArrowLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { deskHref, type Desk } from './desk';
import { getTranslations } from 'next-intl/server';
import { Tabs } from '@/ui/components/Tabs';

// Разделы "Знания из кода" (8.12, FR-ADM-15): очередь утверждения, история сканирований, карта модулей. Общий
// компонент вкладок, как у настроек AI (HDA1, часть З, находка Д2): один вид вкладок в модуле.

const TABS = [
  { key: 'queue', href: '/agent/code-knowledge' },
  { key: 'scans', href: '/agent/code-knowledge/scans' },
  { key: 'modules', href: '/agent/code-knowledge/modules' },
] as const;

export async function CodeTabs({ current, desk }: { desk: Desk; current: (typeof TABS)[number]['key'] }) {
  const t = await getTranslations('agent.codeKnowledge.tabs');
  const short = await getTranslations('agent.codeKnowledge.desk.tabs');
  const items = TABS.map(tab => ({ key: tab.key, href: deskHref(desk, {}, tab.href), label: t(tab.key) }));
  return (
    <div className="@container min-w-0">
      <div className="@max-2xl:hidden"><Tabs label={t('label')} current={current} items={items} /></div>
      <nav aria-label={t('label')} className="grid grid-cols-3 border-b border-border @2xl:hidden">
        {items.map(tab => (
          <Link key={tab.key} href={tab.href} aria-label={tab.label} aria-current={tab.key === current ? 'page' : undefined}
            className="flex min-h-control items-center justify-center border-b-2 border-transparent text-center text-sm text-secondary-foreground aria-[current=page]:rounded-t-control aria-[current=page]:border-primary aria-[current=page]:bg-selected aria-[current=page]:font-semibold aria-[current=page]:text-selected-foreground">
            {short(tab.key)}
          </Link>
        ))}
      </nav>
    </div>
  );
}

export async function TicketReturn({ number }: { number: number }) {
  const s = await getTranslations('agent.codeKnowledge.desk');
  return (
    <Link href={`${ticketPath(number)}#code-knowledge`} className="inline-flex min-h-control items-center gap-1 text-sm font-medium text-link hover:underline">
      <ArrowLeft aria-hidden className="size-4" />{s('returnTicket', { ref: formatTicketRef(number) })}
    </Link>
  );
}
