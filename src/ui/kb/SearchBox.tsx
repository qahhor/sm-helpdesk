'use client';

import { Search, X } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import type { Locale } from '@/i18n/locales';
import { helpArticlePath, helpSearchPath, publicArticlePath, publicSearchPath } from '@/modules/hdk/api/search-paths';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { useTypedBeforeHydration } from '@/ui/typed-early';
import { ReaderLink } from '@/ui/reader/ReaderLink';
import { useSitePath } from '@/ui/reader/SiteAddress';
import { cn } from '@/ui/cn';
import { KB_QUERY_MAX, KB_QUERY_MIN, type KbSuggestion, type KbZone, readSuggestPayload } from './search-client';

// Строка поиска справки с подсказками из заголовков (веха K4, поток Д, задача 13; KB-07, KB-65; решение 0238). Одна на
// обе зоны: в открытой справке (шапка ReaderShell и главная) запросы идут с zone=site без кук, в кабинете с zone=portal.
// Подсказки (mode=suggest) это заголовки статей, видимых спрашивающему; выбор подсказки открывает статью. "Найти"
// ведёт на страницу поиска с запросом в ?q=. Без скриптов форма работает обычным переходом GET.

/** clear: подпись кнопки очистки поля (план U2, шаг U2-6б); без неё кнопки нет. */
export type SearchBoxLabels = { label: string; placeholder: string; submit: string; suggestions: string; tooShort: string; clear?: string };

const SUGGEST_DELAY_MS = 200;

/**
 * landmark: false у второй строки на одной странице (первый экран главной справки рядом со строкой в шапке): ориентир
 * "поиск" один, программа экранного доступа не показывает два одинаковых (находка U-M2).
 */
/**
 * hero: строка первого экрана главной справки (план U2, шаг U2-5а; холст, метка Г1): крупная карточка с тенью, поле без
 * своей рамки (рамка фокуса у всей карточки) и кнопка "Найти" цвета действия.
 * site: отдельная справка (EXT1-4d, решение 0347): подсказки и поиск только в ней, только в открытой зоне. Без site
 * строка в шапке страницы поиска берёт ?site= из адреса: уточнение запроса остаётся внутри той же справки.
 */
export function SearchBox({
  zone,
  locale,
  labels,
  className,
  landmark = true,
  embedded = false,
  hero = false,
  site: siteProp,
  onValueChange,
}: {
  zone: KbZone;
  locale: Locale;
  labels: SearchBoxLabels;
  className?: string;
  landmark?: boolean;
  embedded?: boolean;
  hero?: boolean;
  site?: string;
  onValueChange?: (value: string) => void;
}) {
  const id = useId();
  const router = useRouter();
  const short = useSitePath();
  const searchPath = embedded ? `/${locale}/embed/site-search` : zone === 'site' ? short(publicSearchPath(locale)) : helpSearchPath(locale);
  const articlePath = (item: KbSuggestion) => (zone === 'site' ? short(publicArticlePath(locale, item.number, item.slug)) : helpArticlePath(locale, item.number, item.slug));
  // На странице поиска поле показывает текущий запрос из адреса. Поле не создаётся заново при новом запросе: фокус
  // остаётся в нём (находка U-M6); значение из адреса подставляется, только если поле не в фокусе.
  const params = useSearchParams();
  const current = params.get('q') ?? '';
  const site = zone === 'site' && !embedded ? (siteProp ?? params.get('site') ?? undefined) : undefined;
  const [value, setValue] = useState(current);
  const inputRef = useRef<HTMLInputElement>(null);
  const [showLengthError, setShowLengthError] = useState(false);
  const [focused, setFocused] = useState(false);
  // Подсказки показываются только для того текста, по которому получены, и только после ввода (не для запроса из адреса).
  const [typed, setTyped] = useState(false);
  useTypedBeforeHydration(inputRef, zone === 'portal', (early) => {
    setValue(early);
    onValueChange?.(early);
    setFocused(inputRef.current === document.activeElement);
    setTyped(true);
  });
  const [shown, setShown] = useState(current);
  if (shown !== current) {
    setShown(current);
    setShowLengthError(false);
    if (!focused) {
      setValue(current);
      setTyped(false);
    }
  }
  const [suggest, setSuggest] = useState<{ text: string; items: KbSuggestion[] }>({ text: '', items: [] });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const text = value.trim();
  const items = typed && suggest.text === text ? suggest.items : [];

  useEffect(() => {
    if (!typed || !focused || text.length < KB_QUERY_MIN) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ q: text, locale, zone, mode: 'suggest', ...(site ? { site } : {}) });
      fetch(`/api/kb/search?${query}`, { signal: controller.signal, credentials: zone === 'site' ? 'omit' : 'same-origin' })
        .then(async (response) => (response.ok ? readSuggestPayload(await response.json()) : []))
        .then((found) => {
          if (controller.signal.aborted) return;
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
  }, [typed, focused, text, locale, zone, site]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (text.length < KB_QUERY_MIN) {
      setShowLengthError(true);
      setOpen(false);
      inputRef.current?.focus();
      return;
    }
    setOpen(false);
    setTyped(false);
    router.push(`${searchPath}?${new URLSearchParams({ q: text, ...(site ? { site } : {}) })}`);
  };

  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (items.length === 0) return;
    // Закрытый список с подсказками: стрелка открывает его и выбирает первую (вниз) или последнюю (вверх) подсказку.
    if (!open) {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      setOpen(true);
      setActive(event.key === 'ArrowDown' ? 0 : items.length - 1);
      return;
    }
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
      // Поле type="search" по Escape стирает значение: первый Escape только закрывает подсказки (находка U-I2),
      // повторный при закрытом списке стирает запрос, как обычно.
      event.preventDefault();
      setOpen(false);
      setActive(-1);
      return;
    }
    if (event.key === 'Enter' && active >= 0 && items[active]) {
      event.preventDefault();
      setOpen(false);
      if (embedded) window.open(articlePath(items[active]), '_blank', 'noopener,noreferrer');
      else router.push(articlePath(items[active]));
    }
  };

  const listId = `${id}-list`;
  const expanded = open && items.length > 0;
  const SuggestionLink = zone === 'portal' && !embedded ? ReaderLink : 'a';
  return (
    <form role={landmark ? 'search' : undefined} action={searchPath} method="get" onSubmit={submit} className={cn('relative flex min-w-0 flex-wrap items-center gap-2', hero && 'rounded-card bg-card pe-2 shadow-search-hero focus-within:ring-2 focus-within:ring-ring', hero && zone === 'portal' && 'rounded-control border border-input shadow-field focus-within:border-ring focus-within:ring-ring/30', className)}
      data-testid="kb-search-box"
    >
      <label htmlFor={`${id}-q`} className="sr-only">
        {labels.label}
      </label>
      {site && <input type="hidden" name="site" value={site} />}
      <div className={cn('min-w-0 flex-1', zone !== 'portal' && 'relative')}>
        <div className="relative">
          <Search className={cn('pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted-foreground', hero ? 'start-4 size-5' : 'start-3 size-4')} aria-hidden="true" />
          <Input
            ref={inputRef}
            id={`${id}-q`}
            name="q"
            type="search"
            role="combobox"
            aria-autocomplete="list"
            aria-invalid={showLengthError || undefined}
            aria-describedby={showLengthError ? `${id}-length` : undefined}
            aria-expanded={expanded}
            aria-controls={listId}
            aria-activedescendant={expanded && items[active] ? `${id}-opt-${active}` : undefined}
            autoComplete="off"
            enterKeyHint="search"
            maxLength={KB_QUERY_MAX}
            placeholder={labels.placeholder}
            value={value}
            onChange={(event) => {
              if (event.target.value.trim().length >= KB_QUERY_MIN) setShowLengthError(false);
              setTyped(true);
              setValue(event.target.value);
              onValueChange?.(event.target.value);
              setActive(-1);
              setOpen(false);
            }}
            onKeyDown={onKey}
            onBlur={() => {
              setFocused(false);
              setOpen(false);
              setActive(-1);
            }}
            onFocus={() => {
              setFocused(true);
              setOpen(items.length > 0);
            }}
            className={cn(
              hero ? 'h-search-hero border-0 bg-transparent ps-12 font-medium shadow-none focus-visible:ring-0' : 'ps-9',
              hero && zone === 'portal' && 'max-tablet:ps-10',
              // Значок очистки браузера мелкий и есть не везде: вместо него своя кнопка 44 px (план U2, шаг U2-6б).
              labels.clear && value !== '' && 'pe-11 [&::-webkit-search-cancel-button]:appearance-none',
            )}
          />
          {labels.clear && value !== '' && (
            <button
              type="button"
              data-search-clear=""
              aria-label={labels.clear}
              title={labels.clear}
              onClick={() => {
                setValue('');
                onValueChange?.('');
                setTyped(false);
                setOpen(false);
                setActive(-1);
                setShowLengthError(false);
                inputRef.current?.focus();
              }}
              className="absolute end-0 top-1/2 inline-flex size-control-small -translate-y-1/2 items-center justify-center rounded-control text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <ul
          id={listId}
          role="listbox"
          aria-label={labels.suggestions}
          hidden={!expanded}
          className="absolute inset-x-0 top-full z-dropdown mt-1 flex flex-col overflow-hidden rounded-control border border-border bg-popover py-1 text-popover-foreground shadow-card"
          data-testid="kb-suggestions"
        >
          {items.map((item, index) => (
            <li key={item.number} id={`${id}-opt-${index}`} role="option" aria-selected={index === active}>
              <SuggestionLink
                href={articlePath(item)}
                target={embedded ? '_blank' : undefined}
                rel={embedded ? 'noopener noreferrer' : undefined}
                tabIndex={-1}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setOpen(false)}
                className={cn('flex min-h-target items-center px-3 py-2 wrap-anywhere hover:bg-card-soft', index === active && 'bg-selected text-selected-foreground')}
              >
                {item.title}
              </SuggestionLink>
            </li>
          ))}
        </ul>
      </div>
      <Button type="submit" variant={hero ? 'primary' : 'secondary'} className="shrink-0">
        {labels.submit}
      </Button>
      {showLengthError && (
        <p id={`${id}-length`} role="alert" className="basis-full rounded-control bg-destructive-bg px-2 py-1 text-sm text-destructive-on-bg">
          {labels.tooShort}
        </p>
      )}
    </form>
  );
}
