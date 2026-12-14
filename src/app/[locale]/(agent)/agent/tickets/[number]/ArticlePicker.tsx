'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { Button } from '@/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/ui/components/dialog';
import { Input } from '@/ui/components/input';
import { cn } from '@/ui/cn';
import type { ReplyArticle } from '@/modules/hdk/api/reply-articles';
import { replyDraftAction } from './actions';
import { searchReplyArticlesAction } from './article-actions';

// Окно вставки статьи или решения в ответ (план GAP1, пункт CR-4; решение 0520; идея Crisp "?"). Открывается знаком
// "?" в начале слова или кнопкой "Статья". Поиск по справке на языке обращения, только то, что откроет клиент; справа
// превью из "Коротко" опубликованной копии. "Вставить ссылку": заголовок и адрес; "Ответ из решения": тот же черновик,
// что в блоке "Связанные решения" (шаги дословно, без модели). На телефоне окно прижато к низу экрана, как нижний лист.
// Файл грузится только при первом открытии окна: бюджет скриптов страницы обращения не растёт.

export type ArticlePickerLabels = {
  open: string;
  title: string;
  search: string;
  hint: string;
  busy: string;
  empty: string;
  list: string;
  preview: string;
  otherLanguage: string;
  insertLink: string;
  fromSolution: string;
  keys: string;
  close: string;
  /** Подписи видов статей (agent.kb.types). */
  types: Record<string, string>;
};

const SEARCH_DELAY_MS = 250;
const QUERY_MIN = 2;
/** Виды, у которых есть шаги для "Ответа из решения". */
const STEP_TYPES = new Set(['solution', 'instruction']);

export function ArticlePicker({
  open,
  onOpenChange,
  number,
  locale,
  labels,
  onInsert,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Номер обращения: для "Ответа из решения". */
  number: number;
  /** Язык обращения: на нём ищем и строим ссылку. */
  locale: string;
  labels: ArticlePickerLabels;
  onInsert: (text: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<ReplyArticle[]>([]);
  const [searched, setSearched] = useState(false);
  const [active, setActive] = useState(0);
  const [searching, startSearch] = useTransition();
  const [drafting, startDraft] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(0);
  const id = useId();
  const listId = `${id}-list`;

  // Поиск через 250 мс после последнего ввода; ответ на устаревший запрос отбрасывается.
  useEffect(() => {
    const text = query.trim();
    if (text.length < QUERY_MIN) return;
    const ticket = ++asked.current;
    const timer = window.setTimeout(() => {
      startSearch(async () => {
        const found = await searchReplyArticlesAction(text, locale).catch(() => []);
        if (ticket !== asked.current) return;
        setItems(found);
        setSearched(true);
        setActive(0);
      });
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [query, locale]);

  const short = query.trim().length < QUERY_MIN;
  const shown = short ? [] : items;
  const current = shown[active] ?? null;

  const insertLink = (article: ReplyArticle) => onInsert(article.link);
  const insertDraft = (article: ReplyArticle) =>
    startDraft(async () => {
      const result = await replyDraftAction(number, article.number);
      if ('error' in result) {
        setError(result.error);
        return;
      }
      setError(null);
      onInsert(result.text);
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        closeLabel={labels.close}
        data-article-picker=""
        // Ниже 1024 px окно прижато к низу экрана (нижний лист): так его достаёт большой палец.
        className="max-w-4xl max-laptop:inset-x-0 max-laptop:top-auto max-laptop:bottom-0 max-laptop:max-w-none max-laptop:rounded-b-none max-laptop:p-4"
      >
        <DialogTitle className="pe-12">{labels.title}</DialogTitle>
        <DialogDescription>{labels.hint}</DialogDescription>
        <Input
          type="search"
          autoFocus
          value={query}
          maxLength={200}
          aria-label={labels.search}
          placeholder={labels.search}
          role="combobox"
          aria-expanded={shown.length > 0}
          aria-controls={listId}
          aria-activedescendant={current ? `${listId}-${current.number}` : undefined}
          onChange={(event) => {
            setQuery(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (shown.length === 0) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setActive((index) => (index + (event.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length);
            } else if (event.key === 'Enter' && current) {
              event.preventDefault();
              insertLink(current);
            }
          }}
          data-article-search=""
        />
        <p className="text-xs text-muted-foreground max-laptop:hidden">{labels.keys}</p>
        <div className="grid gap-4 laptop:grid-cols-2">
          <div aria-live="polite" className="flex flex-col gap-2">
            {searching && <p className="text-sm text-muted-foreground">{labels.busy}</p>}
            {!short && searched && !searching && shown.length === 0 && <p className="text-sm text-muted-foreground">{labels.empty}</p>}
            {shown.length > 0 && (
              <ul id={listId} role="listbox" aria-label={labels.list} className="flex max-h-80 flex-col gap-1 overflow-y-auto">
                {shown.map((article, index) => (
                  <li
                    key={article.number}
                    id={`${listId}-${article.number}`}
                    role="option"
                    aria-selected={index === active}
                    data-article-option={article.number}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => setActive(index)}
                    className={cn('flex cursor-pointer flex-col gap-1 rounded-control px-2 py-2 text-sm', index === active && 'bg-accent')}
                  >
                    <span className="font-semibold">{article.title}</span>
                    <span className="text-xs text-secondary-foreground">
                      {[labels.types[article.type] ?? article.type, article.section].filter(Boolean).join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {current && (
            <section aria-label={labels.preview} className="flex flex-col gap-3 rounded-card border border-border p-3" data-article-preview={current.number}>
              <h3 className="font-semibold">{current.title}</h3>
              <p className="text-sm text-secondary-foreground">{[labels.types[current.type] ?? current.type, current.section].filter(Boolean).join(' · ')}</p>
              {current.summary && <p className="text-sm">{current.summary}</p>}
              {current.locale !== locale && <p className="text-xs text-muted-foreground">{labels.otherLanguage}</p>}
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="small" onClick={() => insertLink(current)} data-article-insert-link="">
                  {labels.insertLink}
                </Button>
                {STEP_TYPES.has(current.type) && (
                  <Button type="button" size="small" variant="secondary" disabled={drafting} onClick={() => insertDraft(current)} data-article-insert-draft="">
                    {labels.fromSolution}
                  </Button>
                )}
              </div>
              {error && (
                <p role="status" className="text-xs text-destructive">
                  {error}
                </p>
              )}
            </section>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
