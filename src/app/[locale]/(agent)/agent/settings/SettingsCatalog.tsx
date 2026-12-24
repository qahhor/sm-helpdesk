import {
  Activity, Blocks, BookOpen, Bot, BriefcaseBusiness, CalendarClock, ChevronRight, FileText, Headset, History, Mail, MessageSquareText,
  MessagesSquare, Network, Search, Server, SlidersHorizontal, Sparkles, Tags, Ticket, ToggleRight, Users, UsersRound, Webhook, Zap,
} from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/ui/cn';
import { Card } from '@/ui/components/card';
import { SectionTitle } from '@/ui/components/typography';
import type { SettingsGroupKey, SettingsSectionKey } from '@/ui/shell/agent/settings-groups';

const groups = {
  team: { icon: UsersRound, color: 'bg-label-blue-bg text-label-blue-fg' },
  tickets: { icon: Ticket, color: 'bg-label-orange-bg text-label-orange-fg' },
  channels: { icon: MessagesSquare, color: 'bg-label-teal-bg text-label-teal-fg' },
  portal: { icon: SlidersHorizontal, color: 'bg-label-gray-bg text-label-gray-fg' },
  ai: { icon: Sparkles, color: 'bg-label-purple-bg text-label-purple-fg' },
} as const;

const icons = {
  staff: Users, hrm: BriefcaseBusiness, audit: History,
  sla: CalendarClock, tags: Tags, templates: FileText, macros: Zap, rules: Network, modules: Blocks,
  channels: Headset, mail: Mail, servers: Server, webhooks: Webhook,
  functions: ToggleRight, system: Activity,
  ai: MessageSquareText, agents: Bot, search: Search, knowledge: BookOpen,
} as const;

type Item = {
  key: SettingsSectionKey;
  label: string;
  href: string;
  summary: string;
  description: string;
  groupKey: SettingsGroupKey;
  groupTitle: string;
};

const rowClass = 'group flex min-h-control items-center gap-3 rounded-control px-2 py-2 hover:bg-card-soft focus-within:bg-selected focus-within:ring-2 focus-within:ring-ring';

function SectionLinks({ items }: { items: Item[] }) {
  return (
    <ul className="divide-y divide-border">
      {items.map((item) => {
        const Icon = icons[item.key];
        return (
          <li key={item.key}>
            <Link
              href={item.href}
              prefetch={false}
              className={cn(rowClass, 'outline-none focus-visible:bg-selected focus-visible:ring-2 focus-visible:ring-ring')}
            >
              <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground group-hover:text-link" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 wrap-anywhere text-sm">
                <span className="font-semibold group-hover:text-link">{item.label}</span>
                <span className="text-secondary-foreground">{item.summary}</span>
              </span>
              <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground group-hover:text-link" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function SettingsCatalog({ sections }: { sections: { key: SettingsGroupKey; title: string; items: Item[] }[] }) {
  return (
    <div className="@container" data-testid="settings-overview">
      <div className="gap-4 space-y-4 @3xl:columns-2">
        {sections.map(({ key, title, items }) => {
          const { icon: Icon, color } = groups[key];
          return (
            <Card key={key} asChild className="break-inside-avoid px-2 pb-1 pt-2">
              <section aria-labelledby={`settings-group-${key}`}>
                <div className="flex items-center gap-2 border-b border-border px-2 pb-2">
                  <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-control', color)}>
                    <Icon aria-hidden className="size-5" />
                  </span>
                  <SectionTitle id={`settings-group-${key}`}>{title}</SectionTitle>
                  <span className="ms-auto text-sm font-medium text-muted-foreground tabular-nums">{items.length}</span>
                </div>
                <SectionLinks items={items} />
              </section>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

export function SettingsMatches({ items }: { items: Item[] }) {
  return (
    <Card className="p-2" data-testid="settings-found">
      <ul className="divide-y divide-border">
        {items.map((item) => {
          const Icon = icons[item.key];
          const id = 'settings-detail-' + item.key;
          return (
            <li key={item.key} className={cn(rowClass, 'relative text-sm')}>
              <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground group-hover:text-link" />
              <div className="flex min-w-0 flex-1 flex-col gap-1 wrap-anywhere">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Link
                    href={item.href}
                    prefetch={false}
                    aria-describedby={id}
                    className="font-semibold outline-none after:absolute after:inset-0 group-hover:text-link"
                  >
                    {item.label}
                  </Link>
                  <span className={cn('rounded-chip px-2 py-0.5 text-caption font-medium', groups[item.groupKey].color)}>
                    {item.groupTitle}
                  </span>
                </div>
                <p id={id} className="text-secondary-foreground">{item.description}</p>
              </div>
              <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground group-hover:text-link" />
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
