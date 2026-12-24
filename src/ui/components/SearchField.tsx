'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useRef, useTransition, type ReactNode } from 'react';
import { Input } from './input';

type Labels = Record<'label' | 'history' | 'lines' | 'prev' | 'next' | 'pick' | 'clear' | 'close' | 'sound' | 'empty' | 'loading' | 'more' | 'count' | 'retry' | 'limited', string>;
export const SearchLabels = createContext<Labels | null>(null);

// Ссылка, открывающая запись до конца паузы ввода, забирает текущий запрос.
// Таймер с прежней целью не должен возвращать пользователя в список.
const PendingSearch = createContext<(id: string) => string | null>(() => null);
export const usePendingSearch = () => useContext(PendingSearch);

// Обычные формы GET остаются рабочими без JS. Живой поиск заменяет только параметры этой формы.
// Таймер живёт выше списка, чтобы смена ключа серверной формы не потеряла фокус и свежий ввод.
export function SearchProvider({labels,children}:{ labels: Labels; children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [pending, transition] = useTransition();
  const target = useRef<{id: string; value: string; offset: number | null; path: string} | null>(null);
  const takePending = useCallback((id: string) => {
    const current = target.current;
    if (!current || current.path !== path || current.id !== id) return null;
    target.current = null;
    return current.value;
  }, [path]);
  useEffect(() => {
    const current = target.current;
    if (!current || current.path !== path) return;
    const field = document.getElementById(current.id);
    if (field instanceof HTMLInputElement && (document.activeElement === document.body || document.activeElement === field)) {
      if (field.value !== current.value) field.value = current.value;
      field.focus({preventScroll:true});
      field.setSelectionRange(current.offset, current.offset);
    }
    if ((params.get(field instanceof HTMLInputElement ? field.name : 'q') ?? '') === current.value) target.current = null;
  }, [params, path]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => { clearTimeout(timer); target.current = null; };
    function schedule(field: EventTarget | null, composing: boolean) {
      if (!(field instanceof HTMLInputElement) || !field.matches('input[data-live-search]')) return;
      const form = field.form;
      if (!form || form.method !== 'get' || form.target || !field.id || form.hasAttribute('data-manual-search')) return;
      const url = new URL(form.action);
      if (url.origin !== location.origin || url.pathname !== location.pathname) return;
      cancel();
      if (composing) return;
      const latest = { id: field.id, value: field.value, offset: field.selectionStart, path };
      target.current = latest;
      timer = setTimeout(() => {
        if (target.current !== latest || location.pathname !== url.pathname) return;
        const visible = document.getElementById(latest.id);
        if (!(visible instanceof HTMLInputElement) || !visible.form || !visible.form.checkValidity()) return cancel();
        const data = new URLSearchParams();
        for (const [key, value] of new FormData(visible.form)) {
          if (typeof value === 'string' && value && !['after','before','cursor','page'].includes(key)) data.append(key,value);
        }
        // При завершении предыдущего перехода форма могла смениться раньше, чем сработал таймер.
        if (latest.value) data.set(field.name, latest.value);
        else data.delete(field.name);
        const href = url.pathname + (data.size ? '?' + data : '');
        if (href !== location.pathname + location.search) transition(() => router.replace(href, { scroll:false }));
        else cancel();
      }, 250);
    }
    function input(event: Event) {
      schedule(event.target, event instanceof InputEvent && event.isComposing);
    }
    document.addEventListener('input',input);
    document.addEventListener('compositionend',input);
    document.addEventListener('submit',cancel);
    window.addEventListener('popstate',cancel);
    // Поля доступны до загрузки скриптов. Подхватываем ранний ввод только в активном поле.
    const active = document.activeElement;
    if (active instanceof HTMLInputElement && active.value !== active.defaultValue) schedule(active, false);
    return () => {
      cancel();
      document.removeEventListener('input',input);
      document.removeEventListener('compositionend',input);
      document.removeEventListener('submit',cancel);
      window.removeEventListener('popstate',cancel);
    };
  }, [path,router]);
  return <SearchLabels.Provider value={labels}><PendingSearch.Provider value={takePending}>{children}</PendingSearch.Provider>
    <span className="sr-only" role="status">{pending ? labels.loading : ''}</span>
  </SearchLabels.Provider>;
}

export function SearchField({ q, id = 'list-q', total, limited, name = 'q' }: { q: string; id?: string; total?: number; limited?: boolean; name?: string }) {
  const labels = useContext(SearchLabels)!;
  const params = useSearchParams();
  return <form key={q} role="search" method="get" className="flex min-w-0 flex-wrap items-center gap-2">
    {[...params].map(([key,value],i) => ![name,'page','cursor','after','before'].includes(key) &&
      <input type="hidden" key={key+i} name={key} value={value}/>)}
    <Input type="search" id={id} name={name} aria-label={labels.label} placeholder={labels.label}
      autoComplete="off" defaultValue={q} maxLength={100} data-live-search="" className="min-w-0 flex-1"/>
    <button type="submit" className="min-h-control rounded-control border border-input px-3 text-sm hover:bg-accent">{labels.label}</button>
    {q && <span role="status" className="text-sm text-muted-foreground">{limited ? labels.limited : total === 0 ? labels.empty : total !== undefined ? labels.count + ' ' + total : ''}</span>}
  </form>;
}
