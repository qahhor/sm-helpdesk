'use client';

import { useEffect, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { Button } from '@/ui/components/button';
import type { IdeaStatus } from '@/modules/hdi/api/constants';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { IDEA_STATUS_TONE } from '../../../idea-status';
import { voteAction } from '../actions';

// Блок "Похожие идеи" на форме подачи (FR-IDEA-02; план M7, задача 3, решение 23). После трёх слов заголовка или
// описания запрос уходит через 400 мс после последнего знака, ответ старее последнего запроса отбрасывается. Голос
// ставится без ухода со страницы: отклик сразу, откат при ошибке. Код маленький: бюджет скриптов телефона (ТЗ 8.9).

const DELAY_MS = 400;

type Item = { number: number; title: string; voteCount: number; status: IdeaStatus; voted: boolean; isMachine: boolean };

export type SimilarLabels = {
  empty: string;
  loading: string;
  failed: string;
  perOrg: boolean;
  statuses: Record<string, string>;
  withdraw: string;
  title: string; votes: string; vote: string; voted: string; machine: string; error: string;
};

export function SimilarIdeas({ query, locale, labels }: { query: string; locale: string; labels: SimilarLabels }) {
  const [result, setResult] = useState<{ query: string; items: Item[] | null }>();
  const [error, setError] = useState<number | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  useEffect(() => {
    if (busy !== null || result?.query === query) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      let items: Item[] | null = null;
      try {
        const response = await fetch(`/api/ideas/similar?${new URLSearchParams({ text: query, locale })}`, { signal: controller.signal, headers: { Accept: 'application/json' } });
        if (response.ok) items = (await response.json()).items;
      } catch {
        // Сбой поиска не мешает отправить идею.
      }
      if (!controller.signal.aborted) setResult({ query, items });
    }, DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, locale, busy, result?.query]);

  const visible = result?.query === query ? result.items : undefined;
  const toggle = async (item: Item) => {
    const vote = !item.voted;
    const patch = (change: Partial<Item>) => setResult((current) => current?.items
      ? { ...current, items: current.items.map((i) => i.number === item.number ? { ...i, ...change } : i) }
      : current);
    setError(null);
    setBusy(item.number);
    patch({ voted: vote, voteCount: item.voteCount + (vote ? 1 : -1) });
    const response = await voteAction({ number: item.number, vote }).catch(() => ({ error: 'failed' }));
    setBusy(null);
    if ('error' in response) {
      patch(item);
      setError(item.number);
    } else patch(response);
  };

  return (
    <section aria-labelledby="similar-title" className="flex flex-col gap-3 rounded-card bg-card p-4 shadow-hairline tablet:p-5" data-testid="similar-ideas">
      <h2 id="similar-title" className="font-semibold">{labels.title}</h2>
      <div aria-live="polite">
        {!visible?.length ? (
          <p className="text-sm leading-relaxed text-secondary-foreground">
            {visible === undefined ? labels.loading : visible === null ? labels.failed : labels.empty}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {visible.map((item) => (
              <li key={item.number} className="flex flex-col items-start gap-2 py-3 first:pt-0 last:pb-0">
                <Link href={`/ideas/${item.number}`} className="max-w-full break-words font-medium text-link underline-offset-2 hover:underline">{item.title}</Link>
                <div className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
                  <StatusLabel tone={IDEA_STATUS_TONE[item.status]}>{labels.statuses[item.status]}</StatusLabel>
                  {!labels.perOrg && labels.votes.replace('{count}', String(item.voteCount))}
                  {item.isMachine && <span>{labels.machine}</span>}
                </div>
                {(item.status === 'open' || item.status === 'shortlisted') && (
                  <Button type="button" variant={item.voted ? 'primary' : 'secondary'} disabled={busy !== null} aria-pressed={item.voted}
                    title={item.voted ? labels.withdraw : labels.vote} onClick={() => toggle(item)}>
                    {item.voted ? labels.voted : labels.vote}
                  </Button>
                )}
                {error === item.number && <p role="alert" className="text-sm text-destructive-on-bg">{labels.error}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
