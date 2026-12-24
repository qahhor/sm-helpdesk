'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { paletteSearchable, PALETTE_MAX, type PalettePage, type PaletteResult } from '@/lib/palette';
import { layoutVariants, SOUND_RANK } from '@/lib/search';
import { searchFeatures } from '@/lib/search-features';
import { cn } from '@/ui/cn';
import { Button } from '@/ui/components/button';
import { Dialog, DialogContent, DialogTitle } from '@/ui/components/dialog';
import { Input } from '@/ui/components/input';
import type { Command } from '@/ui/hotkeys/bus';
import { corrected, defaultOption, localCommands, type Option, paletteSections, schedulePalette } from './palette';

export type PaletteLabels = typeof import('../../../messages/ru.json')['agent']['keys']['palette'];
type Search = { query: string; pages: PalettePage[]; original?: boolean };
type Props = {
  open: boolean;
  locale: string;
  onOpenChange: (open: boolean) => void;
  commands: Command[];
  go: (href: string) => void;
  openTicket: (number: number) => void;
  openTicketLabel: string;
  labels: PaletteLabels;
};

// Палитра (UX-A-02, UX-S-14): команды экрана и номер доступны без сети, данные не переживают закрытие.
export function CommandPalette({ open, locale, onOpenChange, commands, go, openTicket, openTicketLabel, labels }: Props) {
  const field = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [search, setSearch] = useState<Search>({ query: '', pages: [] });
  const [reply, setReply] = useState<{ search: Search; result: PaletteResult }>();
  const [selected, setSelected] = useState<string>();
  const [composing, setComposing] = useState(false);
  const { query, pages, original } = search;
  const q = query.trim();
  const page = pages.at(-1);
  const remote = open && !composing && searchFeatures.palette && paletteSearchable(q);

  useEffect(() => {
    if (!remote) return;
    return schedulePalette({ q, locale, page, original }, result => setReply({ search, result }));
  }, [remote, q, locale, page, original, search]);

  const result = remote && reply?.search === search ? reply.result : undefined;
  const groups = result && 'groups' in result ? result.groups : [];
  const failed = result && 'error' in result ? result.error : undefined;
  const incomplete = groups.filter(g => g.unavailable || g.partial).map(g => labels.groups[g.kind]);
  const basicTickets = (original || q.includes('@')) && groups.some(group => group.kind === 'tickets' && group.partial);
  const loading = remote && !result;
  const local = useMemo(() => page ? [] : localCommands(commands, q, openTicketLabel, openTicket),
    [commands, q, openTicketLabel, openTicket, page]);
  // Команды локальные. Удалённые строки уже отобраны до LIMIT, в том числе по
  // другому доступному полю, которое нельзя выводить в подписи карточки.
  const visible = paletteSections(original ? local.filter(row => row.rank < 3) : local, groups, q, labels.more);
  const variants = original || visible.some(section => section.rows.some(row => row.rank >= 3));
  const rows = visible.flatMap(section => section.rows);
  const count = rows.filter(row => !row.more).length;
  // Закрепляем выбор по идентификатору. При добавлении групп Enter не переключается на соседнюю запись.
  const active = rows.find(row => row.id === selected) ?? defaultOption(rows);
  const optionId = (row: Option) => 'palette-' + row.id;
  const status = failed ? labels[failed]
    : incomplete.length ? labels.partial.replace('{groups}', incomplete.join(', '))
      : loading ? labels.loading
        : composing || count ? ''
          : q && searchFeatures.palette && !remote ? labels.short : labels.empty;

  const change = (next: Search) => {
    setSearch(next);
    setSelected(undefined);
    field.current?.focus();
    document.getElementById('palette-list')?.scrollTo(0, 0);
  };
  const choose = (row?: Option) => {
    if (!row) return;
    if (row.expand) return change({ ...search, pages: [{ kind: row.expand }] });
    opener.current = null;
    onOpenChange(false);
    if (row.href) go(row.href);
    else row.run?.();
  };
  const next = groups[0]?.next;
  const layouts = layoutVariants(q);
  const reason = (row: Option) => {
    if (row.rank === SOUND_RANK) return labels.sound;
    if (row.rank === 5) return labels.typo;
    if (row.rank !== 4) return '';
    const variant = layouts.find(value => row.label.toLowerCase().includes(value.toLowerCase()));
    return variant ? labels.layout + ' · ' + variant : labels.layout;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={labels.close} aria-describedby={undefined} className="gap-3 max-tablet:p-4"
        onOpenAutoFocus={event => {
          event.preventDefault();
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          field.current?.focus();
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={event => { if (composing || event.isComposing) event.preventDefault(); }}
        onKeyDown={event => event.stopPropagation()}>
        <DialogTitle className="pe-12">{page ? labels.groups[page.kind] : labels.title}</DialogTitle>
        <Input
          ref={field}
          type="search"
          role="combobox"
          aria-label={labels.search}
          aria-autocomplete="list"
          aria-expanded={rows.length > 0}
          aria-controls="palette-list"
          aria-activedescendant={active ? optionId(active) : undefined}
          autoComplete="off"
          enterKeyHint="go"
          maxLength={PALETTE_MAX}
          placeholder={labels.placeholder}
          value={query}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}
          onChange={event => change({ query: event.target.value, pages: [] })}
          onKeyDown={event => {
            if (composing || event.nativeEvent.isComposing) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              if (!rows.length) return;
              const index = active ? rows.indexOf(active) + (event.key === 'ArrowDown' ? 1 : -1) : event.key === 'ArrowDown' ? 0 : -1;
              const row = rows[(index + rows.length) % rows.length]!;
              setSelected(row.id);
              document.getElementById(optionId(row))?.scrollIntoView({ block: 'nearest' });
            } else if (event.key === 'Enter') {
              event.preventDefault();
              choose(active);
            }
          }}
        />
        {/* Живая область остаётся смонтированной и при переходе от загрузки к пустому ответу (UX8, Р-13). */}
        <p role="status" aria-live="polite" className={status ? 'text-sm text-secondary-foreground' : 'sr-only'}>{status}</p>
        <span className="sr-only" aria-live="polite">{q && count ? labels.count.replace('{count}', String(count)) : ''}</span>
        {(page || failed || incomplete.length > 0 || variants) && (
          <div className="flex flex-wrap gap-2">
            {page && <Button size="small" variant="secondary" onClick={() => change({ ...search, pages: [] })}>{labels.back}</Button>}
            {pages.length > 1 && <Button size="small" variant="ghost" onClick={() => change({ ...search, pages: pages.slice(0, -1) })}>{labels.prev}</Button>}
            {page && next && <Button size="small" variant="ghost" onClick={() => change({ ...search, pages: [...pages, { kind: page.kind, after: next }] })}>{labels.next}</Button>}
            {(failed || incomplete.length > 0) && <Button size="small" variant="secondary" onClick={() => change({ ...search })}>{labels.retry}</Button>}
            {basicTickets && <Button size="small" variant="secondary" onClick={() => {
              opener.current = null;
              onOpenChange(false);
              go('/agent/queues?queue=all');
            }}>{labels.fullQueue}</Button>}
            {variants && <Button size="small" variant="ghost" onClick={() => {
              change({ query, original: !original, pages: page ? [{ kind: page.kind }] : [] });
            }}>{original ? labels.variants : labels.original}</Button>}
          </div>
        )}
        <div id="palette-list" role="listbox" aria-label={labels.list} aria-busy={loading} hidden={!rows.length}
          className="min-h-0 max-h-96 overflow-y-auto">
          {visible.map(section => {
            const label = section.kind === 'commands' ? labels.list : labels.groups[section.kind];
            return (
              <div key={section.kind} role="group" aria-label={label}>
                {section.kind !== 'commands' && <div aria-hidden className="px-3 py-2 text-xs font-semibold text-secondary-foreground">{label}</div>}
                {section.rows.map(row => (
                  <div key={row.id} id={optionId(row)} role="option" aria-selected={row === active}
                    onMouseDown={event => event.preventDefault()} onClick={() => choose(row)}
                    className={cn('flex min-h-control cursor-pointer flex-wrap items-center justify-between gap-x-3 rounded-control px-3 py-2 text-sm wrap-anywhere hover:bg-accent',
                      row === active && 'bg-selected text-selected-foreground', row.more && 'font-semibold text-link')}>
                    <span className="min-w-0" lang={row.lang}>{row.label}</span>
                    {row.detail && <span className="min-w-0 text-xs text-secondary-foreground">{row.detail}</span>}
                    {corrected(row) && <span className="w-full text-xs text-secondary-foreground">{reason(row)}</span>}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
