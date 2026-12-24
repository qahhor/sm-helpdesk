import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import type { solutionSourceThreads } from '@/modules/hdk/api/from-ticket';
import { Card } from '@/ui/components/card';
import { SectionTitle } from '@/ui/components/typography';

/** Переписка обращений, из которых написан черновик (поправка 101, пункт 8): рядом с текстом, пока его пишут. */
export async function SourceThreads({ sources, allHref }: { sources: Awaited<ReturnType<typeof solutionSourceThreads>>; allHref: string }) {
  const s = await getTranslations('agent.solutions');
  const { threads } = sources;
  return (
    <section aria-labelledby="solution-sources" className="flex flex-col gap-2" data-testid="solution-sources">
      <SectionTitle id="solution-sources">
        {s('fromTicket.sourceTitle')}
      </SectionTitle>
      <p className="text-sm text-secondary-foreground">{s('fromTicket.sourceHint')}</p>
      {threads.map((thread) => (
        <Card key={thread.number} className="flex flex-col gap-3 p-4">
          <Link href={ticketPath(thread.number)} className="font-semibold text-link underline">
            {formatTicketRef(thread.number)} {thread.title}
          </Link>
          <ol className="flex flex-col gap-2 text-sm">
            {thread.messages.map((message, index) => (
              <li key={index} className="flex flex-col gap-1 rounded-control border border-border p-2">
                <span className="text-xs font-medium text-secondary-foreground">{s(`fromTicket.roles.${message.role}`)}</span>
                {/* Текст клиента только текстом: без разметки и ссылок. */}
                <span className="break-words whitespace-pre-wrap">{message.body}</span>
              </li>
            ))}
          </ol>
        </Card>
      ))}
      {sources.total > threads.length && (
        <Link href={allHref} className="text-sm text-link underline underline-offset-2">
          {s('fromTicket.sourcesAll', { count: sources.total })}
        </Link>
      )}
    </section>
  );
}
