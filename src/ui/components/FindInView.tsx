'use client';

import { ArrowDown, ArrowUp, Search } from 'lucide-react';
import { useContext, useEffect, useRef, useState } from 'react';
import { matchingLines } from '@/lib/list-search';
import { compileSearch } from '@/lib/search';
import { Input } from './input';
import { SearchLabels } from './SearchField';

type Target = { node: HTMLElement; line?: { number: number; start: number; end: number } };

/** Обход видимой переписки в порядке чтения. Никаких сетевых запросов и изменений в форме. */
export function FindInView({ editor, adjacent = false }: { editor?: string; adjacent?: boolean }) {
  const labels = useContext(SearchLabels);
  const accordion = useRef<HTMLDetailsElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Target[]>([]);
  const [index, setIndex] = useState(-1);
  const current = hits[index]?.node;

  useEffect(() => {
    if (!open || !q.trim()) return;
    const root = accordion.current;
    const list = editor ? document.getElementById(editor) : adjacent ? root?.nextElementSibling : root?.parentElement;
    if (!list) return;
    const refresh = () => {
      const rank = compileSearch(q);
      if (list instanceof HTMLTextAreaElement) {
        setHits(matchingLines(list.value, q).map(line => ({ node: list, line })));
      } else {
        const candidates = list.querySelectorAll<HTMLElement>(adjacent ? ':scope > *' : '[data-search-entry]');
        setHits(Array.from(candidates).filter(el => el.getClientRects().length && rank(el.innerText) !== null)
          .map(node => ({ node })));
      }
      setIndex(-1);
    };
    const observer = new MutationObserver(records => {
      if (records.some(change => !root?.contains(change.target))) refresh();
    });
    if (editor) list.addEventListener('input', refresh);
    else observer.observe(list, { subtree: true, childList: true, characterData: true });
    const timer = setTimeout(refresh, 120);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      list.removeEventListener('input', refresh);
    };
  }, [q, open, editor, adjacent]);

  useEffect(() => {
    if (!current || editor) return;
    current.classList.add('outline-2', 'outline-ring');
    return () => current.classList.remove('outline-2', 'outline-ring');
  }, [current, editor]);

  if (!labels) return null;
  const label = editor ? labels.lines : labels.history;
  const reset = (value: string) => {
    setQ(value);
    setIndex(-1);
    setHits([]);
  };
  const move = (step: number) => {
    if (!hits.length) return;
    const next = ((index < 0 && step < 0 ? 0 : index) + step + hits.length) % hits.length;
    const {node, line} = hits[next]!;
    if (!node.isConnected) return;
    setIndex(next);
    if (line && node instanceof HTMLTextAreaElement) {
      node.focus();
      node.setSelectionRange(line.start, line.end);
    }
    node.scrollIntoView({ block: 'center', inline: 'nearest' });
  };

  return (
    <details ref={accordion} className="min-w-0 shrink-0 text-sm" onToggle={event => {
      const expanded = event.currentTarget.open;
      setOpen(expanded);
      if (expanded) field.current?.focus();
      else reset('');
    }}>
      <summary className="flex min-h-control cursor-pointer items-center gap-2 rounded-control px-2 text-link"
        data-open-search="">
        <Search aria-hidden className="size-4 shrink-0" />{label}
      </summary>
      <div className="flex min-w-0 flex-wrap items-center gap-1 px-1 pb-1">
        <Input ref={field} type="search" className="min-w-0 flex-1" aria-label={label} value={q}
          maxLength={100} autoComplete="off" onChange={e => reset(e.target.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              move(event.shiftKey ? -1 : 1);
            } else if (event.key === 'Escape' && accordion.current) {
              event.preventDefault();
              event.stopPropagation();
              accordion.current.open = false;
              accordion.current.querySelector('summary')?.focus();
            }
          }} />
        <span role="status" className="text-xs tabular-nums">
          {q.trim() && (hits.length ? (index + 1) + ' / ' + hits.length : labels.empty)}
          {hits[index]?.line && ' · №' + hits[index].line.number}
        </span>
        {([-1, 1] as const).map(step => {
          const Icon = step < 0 ? ArrowUp : ArrowDown;
          const title = step < 0 ? labels.prev : labels.next;
          return <button key={step} type="button" aria-label={title} title={title} disabled={!hits.length}
            className="inline-flex size-control items-center justify-center rounded-control hover:bg-accent disabled:opacity-50"
            onClick={() => move(step)}><Icon aria-hidden className="size-4" /></button>;
        })}
      </div>
    </details>
  );
}
