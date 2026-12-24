import { Bot, CheckCheck, ChevronRight, Clock3, Inbox, MessageCircleReply, UserRound } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { highlightParts } from '@/lib/search-words';
import { formatTicketRef } from '@/lib/ticket-ref';
import { cn } from '@/ui/cn';
import type { Labels } from './ChatInbox';
import { needsReply, type ChatRow } from './inbox';
import { WaitTimer } from './WaitTimer';

export const icons = { all: Inbox, reply: MessageCircleReply, waiting: Clock3, mine: UserRound, ai: Bot };
const tones = {
  waiting: 'bg-label-orange-bg text-label-orange-fg',
  mine: 'bg-label-blue-bg text-label-blue-fg',
  ai: 'bg-label-purple-bg text-label-purple-fg',
  sent: 'bg-label-green-bg text-label-green-fg',
};
export const focus = 'outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';

function Highlight({ value, query }: { value: string; query: string }) {
  if (!query) return value;
  return highlightParts(value, query).map((part, index) => part.match
    ? <mark key={index} className="bg-label-orange-bg font-semibold text-label-orange-fg">{part.text}</mark>
    : part.text);
}

export function ChatItem({ row, active, compact, href, labels: l, now, query }: {
  row: ChatRow; active: boolean; compact: boolean; href: string; labels: Labels; now: number; query: string;
}) {
  const name = row.contact || row.name || l.unassigned;
  const company = row.name && row.name !== name ? row.name : '';
  const waiting = needsReply(row);
  const replied = row.group === 'mine' && row.lastAuthor === 'staff';
  const state = row.group === 'ai' ? l.states.ai : replied ? l.workspace.replied : row.group === 'waiting'
    ? waiting ? l.states.waiting : l.workspace.unowned
    : waiting ? l.reply : l.states.mine;
  const State = replied ? CheckCheck : waiting ? Clock3 : icons[row.group];
  const prefix = row.lastAuthor === 'staff' ? l.staff : row.lastAuthor === 'ai' ? 'AI' : row.lastAuthor === 'system' ? l.system : '';
  const preview = row.preview.trim() || row.title;
  const reference = formatTicketRef(row.number);
  const initials = name.trim().split(/\s+/u).slice(0, 2).map((word) => Array.from(word)[0]).join('').toUpperCase();
  const details = (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="truncate font-semibold" title={name}><Highlight value={name} query={query} /></span>
      {company && <span className="truncate text-xs text-secondary-foreground" title={company}><Highlight value={company} query={query} /></span>}
    </span>
  );
  return (
    <li>
      <Link
        data-chat={row.number}
        data-group={row.group}
        data-dialog-number={row.number}
        href={href}
        prefetch={false}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'relative flex min-w-0 flex-col gap-1.5 px-3 py-3 motion-safe:transition-colors', focus,
          active ? 'bg-selected text-selected-foreground' : 'hover:bg-card-soft',
          !compact && 'tablet:flex-row tablet:items-center tablet:gap-4 tablet:px-5 tablet:py-4',
        )}
      >
        {active && <span aria-hidden className="absolute inset-y-2 start-0 w-1 rounded-e-control bg-link" />}
        <span className={cn('flex min-w-0 shrink-0 items-center gap-3', !compact && 'tablet:w-1/4')}>
          <span aria-hidden className={cn('relative flex size-9 shrink-0 items-center justify-center self-start rounded-chip text-xs font-semibold',
            tones[row.group], !compact && 'tablet:size-10 tablet:self-center tablet:text-sm')}>
            {row.group === 'ai' ? <Bot className="size-5" /> : initials}
            {waiting && <span className="absolute end-0 bottom-0 size-2.5 rounded-chip bg-link ring-2 ring-card" />}
          </span>
          {details}
        </span>
        <span className={cn('flex min-w-0 flex-col gap-1.5 ps-12', !compact && 'tablet:flex-1 tablet:flex-row tablet:items-center tablet:gap-4 tablet:ps-0')}>
          <span className={cn('flex min-w-0 flex-col gap-1', !compact && 'tablet:flex-1')}>
            {row.title !== preview && (
              <span className={cn('truncate font-semibold', !query && (compact ? 'hidden' : 'max-tablet:hidden'))} title={row.title}>
                <Highlight value={row.title} query={query} />
              </span>
            )}
            <span className={cn('line-clamp-2 wrap-anywhere', !compact && 'tablet:line-clamp-1', waiting ? 'text-foreground' : 'text-secondary-foreground')} title={preview}>
              {prefix && <span className="font-medium">{prefix} · </span>}<Highlight value={preview} query={query} />
            </span>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-secondary-foreground">
              <span className="tabular-nums"><Highlight value={reference} query={query.replace(/#(?=\d)/gu, '')} /></span>
              {row.group === 'mine' && <span className="inline-flex items-center gap-1"><UserRound className="size-3" aria-hidden />{l.workspace.own}</span>}
            </span>
          </span>
          <span className={cn('flex flex-wrap items-center gap-1.5 text-xs', !compact && 'tablet:w-44 tablet:flex-col tablet:items-start')}>
            <span className={cn('inline-flex max-w-full items-center gap-1 rounded-chip px-2 py-1 font-semibold wrap-anywhere',
              tones[replied ? 'sent' : waiting ? 'waiting' : row.group])}>
              <State aria-hidden className="size-3.5 shrink-0" />{state}
            </span>
            {row.group !== 'ai' && (
              <span title={waiting ? l.wait : l.last} className="flex items-center gap-1">
                <Clock3 aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="sr-only">{waiting ? l.wait : l.last}</span>
                <WaitTimer since={new Date(row.since).toISOString()} due={row.due === null ? null : new Date(row.due).toISOString()} soon={row.soon === null ? null : new Date(row.soon).toISOString()} serverNow={now} labels={l.timer} />
              </span>
            )}
          </span>
        </span>
        {!compact && <ChevronRight className="hidden size-4 shrink-0 text-muted-foreground tablet:block" aria-hidden />}
      </Link>
    </li>
  );
}
