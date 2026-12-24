'use client';

import { useContext, useEffect, useId, useState } from 'react';
import { compileSearch, SOUND_RANK } from '@/lib/search';
import { cn } from '@/ui/cn';
import { Dialog, DialogContent, DialogTitle } from './dialog';
import { Input } from './input';
import { SearchLabels } from './SearchField';

function available(field: HTMLSelectElement, option: HTMLOptionElement) {
  return field.isConnected && !field.matches(':disabled') && option.closest('select') === field &&
    !option.disabled && !option.hidden && !option.closest('optgroup[disabled], optgroup[hidden]');
}

export default function SearchSelect({field,onClose}:{field: HTMLSelectElement; onClose: () => void}) {
  const labels = useContext(SearchLabels)!;
  const id = useId();
  const [q,setQ] = useState('');
  const [active,setActive] = useState(0);
  const [limit,setLimit] = useState(40);
  const [options,setOptions] = useState(() => Array.from(field.options));
  useEffect(() => {
    // При обновлении формы не оставляем в открытом диалоге старые подписи, счётчик и выделение.
    const observer = new MutationObserver(() => {
      setOptions(Array.from(field.options));
      setActive(0);
    });
    observer.observe(field, { childList: true, subtree: true, characterData: true, attributeFilter: ['disabled', 'hidden', 'label', 'value'] });
    return () => observer.disconnect();
  }, [field]);
  const names = /assignee|org|staff|user|employee|person|author|owner/i.test(field.name || field.id);
  const match = compileSearch(q,names ? 'name' : 'text');
  const rows = options.flatMap((option) => {
    if (!available(field, option)) return [];
    const score = match(option.label);
    return score === null ? [] : [{ option,score }];
  }).sort((a,b) => a.score - b.score);
  const choose = (option: HTMLOptionElement) => {
    if (!available(field, option)) return;
    option.selected = !field.multiple || !option.selected;
    field.dispatchEvent(new Event('change',{bubbles:true}));
    if (field.multiple) setOptions(Array.from(field.options));
    else onClose();
  };
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent closeLabel={labels.close} aria-describedby={undefined} onCloseAutoFocus={(event) => {
      // До снятия ловушки фокуса Radix вернул бы фокус обратно в закрывающееся окно.
      event.preventDefault();
      if (field.isConnected && !field.disabled) field.focus({ preventScroll: true });
    }}>
      <DialogTitle>{labels.pick}</DialogTitle>
      <Input type="search" role="combobox" aria-expanded aria-autocomplete="list" aria-controls={id}
        aria-activedescendant={rows[active] ? id + '-' + active : undefined}
        aria-label={labels.label} placeholder={labels.label} value={q} maxLength={100} autoComplete="off"
        onChange={(e) => { setQ(e.target.value); setActive(0); setLimit(40); }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            if (rows[active]) choose(rows[active].option);
          }
          if (!['ArrowUp','ArrowDown'].includes(event.key) || !rows.length) return;
          event.preventDefault();
          const next = Math.max(0, Math.min(rows.length - 1, active + (event.key === 'ArrowUp' ? -1 : 1)));
          setLimit((n) => Math.max(n, next + 1));
          setActive(next);
          requestAnimationFrame(() => document.getElementById(id + '-' + next)?.scrollIntoView({block:'nearest'}));
        }}/>
      <span className="text-sm text-muted-foreground" role="status">{rows.length ? labels.count + ' ' + rows.length : labels.empty}</span>
      <div className="min-h-0 overflow-y-auto" role="listbox" id={id} aria-label={labels.pick} aria-multiselectable={field.multiple}>
        {rows.slice(0,limit).map(({option,score},index) =>
          <div role="option" key={option.index} aria-selected={option.selected} id={id+'-'+index}
            className={cn('min-h-control cursor-pointer wrap-anywhere rounded-control px-3 py-2 hover:bg-accent', index === active && 'bg-accent',option.selected && 'font-bold')}
            onMouseDown={(e) => e.preventDefault()} onClick={() => choose(option)}>
            {option.selected && <span aria-hidden>✓ </span>}{option.label}
            {score === SOUND_RANK && <span className="ms-2 text-sm text-muted-foreground">{labels.sound}</span>}
          </div>)}
      </div>
      {rows.length > limit && <button type="button" className="min-h-control" onClick={() => setLimit(limit+40)}>{labels.more}</button>}
    </DialogContent>
  </Dialog>;
}
