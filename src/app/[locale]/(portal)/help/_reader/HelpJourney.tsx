'use client';

import { ArrowLeft, MessagesSquare, TicketPlus } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { Link, useLocale, usePathname } from '@/i18n/navigation';
import { helpSearchPath } from '@/modules/hdk/api/search-paths';
import { buttonVariants } from '@/ui/components/button';
import { SearchBox, type SearchBoxLabels } from '@/ui/kb/SearchBox';
import { KB_QUERY_MAX, KB_QUERY_MIN, ticketQuestion } from '@/ui/kb/search-client';
import { ReaderLink } from '@/ui/reader/ReaderLink';
import { chatHref } from '../../describe-href';

const Journey = createContext<{ question: string; results: string; change: (value: string) => void }>({ question: '', results: '', change: () => {} });

// Только для текущего перехода внутри кабинета. Текста запроса нет ни в адресе статьи, ни в хранилище браузера.
export function HelpJourney({ children }: { children: ReactNode }) {
  const path = usePathname();
  const params = useSearchParams();
  const query = path === '/help/search' ? ticketQuestion(params.get('q')).slice(0, KB_QUERY_MAX) : '';
  const [state, setState] = useState({ path, query, question: query, results: query });
  if (path !== state.path || query !== state.query) {
    const reading = path.startsWith('/help/a/');
    setState({
      path, query,
      results: reading ? state.results : query,
      question: reading ? (state.question || state.results) : query,
    });
  }
  return (
    <Journey.Provider value={{ ...state, change: (question) => setState((old) => ({ ...old, question: ticketQuestion(question) })) }}>
      {children}
    </Journey.Provider>
  );
}

export function PortalSearchBox({ labels, hero }: { labels: SearchBoxLabels; hero?: boolean }) {
  const { change } = useContext(Journey);
  return <SearchBox zone="portal" locale={useLocale()} labels={labels} hero={hero} onValueChange={change} />;
}

export function ReturnToResults({ label }: { label: string }) {
  const { results } = useContext(Journey);
  const locale = useLocale();
  if (results.length < KB_QUERY_MIN) return null;
  return (
    <ReaderLink href={helpSearchPath(locale, results)} className="inline-flex min-h-target items-center gap-2 rounded-control text-sm font-semibold text-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
      <ArrowLeft aria-hidden className="size-4" />{label}
    </ReaderLink>
  );
}

export function ContactActions({ request, chat, sessionId, article }: {
  request: string; chat?: string | null; sessionId?: string | null; article?: boolean;
}) {
  const { question } = useContext(Journey);
  const params = new URLSearchParams();
  if (sessionId) params.set('s', sessionId);
  else if (question) params.set('q', question);
  if (article) params.set('open', '1');
  return (
    <div data-testid="help-contact" className="flex flex-col gap-2">
      <Link prefetch={false} href={params.size ? '/tickets/new?' + params : '/tickets/new'} className={buttonVariants({ variant: 'secondary', className: 'h-auto min-h-control whitespace-normal py-2' })}>
        <TicketPlus aria-hidden className="size-4 shrink-0 text-link" />{request}
      </Link>
      {chat && (
        <Link prefetch={false} href={chatHref(question)} className={buttonVariants({ variant: 'ghost', className: 'h-auto min-h-control whitespace-normal py-2 text-link' })}>
          <MessagesSquare aria-hidden className="size-4 shrink-0" />{chat}
        </Link>
      )}
    </div>
  );
}
