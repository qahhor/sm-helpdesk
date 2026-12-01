'use client';

import { Search } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, type KeyboardEvent, useEffect, useId, useState } from 'react';
import type { Locale } from '@/i18n/locales';
import { helpArticlePath, helpSearchPath, publicArticlePath, publicSearchPath } from '@/modules/hdk/api/search-paths';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { cn } from '@/ui/cn';
import { KB_QUERY_MAX, KB_QUERY_MIN, type KbSuggestion, type KbZone, readSuggestPayload } from './search-client';

// Строка поиска справки с подсказками из заголовков (веха K4, поток Д, задача 13; KB-07, KB-65; решение 0238). Одна на
// обе зоны: в открытой справке (шапка ReaderShell и главная) запросы идут с zone=site без кук, в кабинете с zone=portal.
// Подсказки (mode=suggest) это заголовки статей, видимых спрашивающему; выбор подсказки открывает статью. "Найти"
// ведёт на страницу поиска с запросом в ?q=. Без скриптов форма работает обычным переходом GET.

export type SearchBoxLabels = { label: string; placeholder: string; submit: string; suggestions: string };

const SUGGEST_DELAY_MS = 200;

export function SearchBox(props: { zone: KbZone; locale: Locale; labels: SearchBoxLabels; className?: string }) {
  // На странице поиска поле показывает текущий запрос: новый запрос в адресе создаёт поле заново с ним.
  const current = useSearchParams().get('q') ?? '';
  return <SearchField key={current} initial={current} {...props} />;
}

function SearchField({ zone, locale, labels, className, initial }: { zone: KbZone; locale: Locale; labels: SearchBoxLabels; className?: string; initial: string }) {
  const id = useId();
  const router = useRouter();
  const searchPath = zone === 'site' ? publicSearchPath(locale) : helpSearchPath(locale);
  const articlePath = (item: KbSuggestion) => (zone === 'site' ? publicArticlePath(locale, item.number, item.slug) : helpArticlePath(locale, item.number, item.slug));
  const [value, setValue] = useState(initial);
  // Подсказки показываются только для того текста, по которому получены, и только после ввода (не для запроса из адреса).
  const [typed, setTyped] = useState(false);
  const [suggest, setSuggest] = useState<{ text: string; items: KbSuggestion[] }>({ text: '', items: [] });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const text = value.trim();
  const items = typed && suggest.text === text ? suggest.items : [];

  useEffect(() => {
    if (!typed || text.length < KB_QUERY_MIN) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ q: text, locale, zone, mode: 'suggest' });
      fetch(`/api/kb/search?${query}`, { signal: controller.signal, credentials: zone === 'site' ? 'omit' : 'same-origin' })
        .then(async (response) => (response.ok ? readSuggestPayload(await response.json()) : []))
        .then((found) => {
          setSuggest({ text, items: found });
          setActive(-1);
          setOpen(found.length > 0);
        })
        .catch(() => undefined);
    }, SUGGEST_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [typed, text, locale, zone]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (text.length < KB_QUERY_MIN) return;
    setOpen(false);
    router.push(zone === 'site' ? publicSearchPath(locale, text) : helpSearchPath(locale, text));
  };

  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!open || items.length === 0) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      // Вниз с последней подсказки и вверх с первой: обратно в поле (-1).
      setActive((index) => {
        const next = index + step;
        if (next >= items.length) return -1;
        return next < -1 ? items.length - 1 : next;
      });
      return;
    }
    if (event.key === 'Escape') {
      setOpen(false);
      setActive(-1);
      return;
    }
    if (event.key === 'Enter' && active >= 0 && items[active]) {
      event.preventDefault();
      setOpen(false);
      router.push(articlePath(items[active]));
    }
  };

  const listId = `${id}-list`;
  return (
    <form role="search" action={searchPath} method="get" onSubmit={submit} className={cn('relative flex min-w-0 items-center gap-2', className)} data-testid="kb-search-box">
      <label htmlFor={`${id}-q`} className="sr-only">
        {labels.label}
      </label>
      <div className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          id={`${id}-q`}
          name="q"
          type="search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && active >= 0 ? `${id}-opt-${active}` : undefined}
          autoComplete="off"
          enterKeyHint="search"
          maxLength={KB_QUERY_MAX}
          placeholder={labels.placeholder}
          value={value}
          onChange={(event) => {
            setTyped(true);
            setValue(event.target.value);
          }}
          onKeyDown={onKey}
          onBlur={() => setTimeout(() => setOpen(false), SUGGEST_DELAY_MS)}
          onFocus={() => setOpen(items.length > 0)}
          className="ps-9"
        />
        <ul
          id={listId}
          role="listbox"
          aria-label={labels.suggestions}
          hidden={!open || items.length === 0}
          className="absolute inset-x-0 top-full z-40 mt-1 flex flex-col overflow-hidden rounded-control border border-border bg-popover py-1 text-popover-foreground shadow-card"
          data-testid="kb-suggestions"
        >
          {items.map((item, index) => (
            <li key={item.number} id={`${id}-opt-${index}`} role="option" aria-selected={index === active}>
              <a
                href={articlePath(item)}
                tabIndex={-1}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setOpen(false)}
                className={cn('flex min-h-11 items-center px-3 py-2 wrap-anywhere hover:bg-card-soft', index === active && 'bg-card-soft')}
              >
                {item.title}
              </a>
            </li>
          ))}
        </ul>
      </div>
      <Button type="submit" variant="secondary" className="shrink-0">
        {labels.submit}
      </Button>
    </form>
  );
}
