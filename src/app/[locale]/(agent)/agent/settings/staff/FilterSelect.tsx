'use client';

import { SlidersHorizontal } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from '@/ui/components/button';
import { cn } from '@/ui/cn';
import { Select } from '@/ui/components/select';

export function FilterSelect({ id, name, current, children }: { id: string; name: string; current: string; children: ReactNode }) {
  return (
    <Select id={id} name={name} defaultValue={current} onChange={(event) => event.currentTarget.form?.requestSubmit()}>
      {children}
    </Select>
  );
}

/** На широком экране и без скриптов условия отбора всегда доступны. */
export function FilterPanel({ children, label, active }: { children: ReactNode; label: string; active: boolean }) {
  const [expanded, setExpanded] = useState(active);
  return (
    <>
      <Button type="button" variant="secondary" className="h-field px-3 @md:hidden [@media(scripting:none)]:hidden"
        aria-label={label} title={label} aria-expanded={expanded} aria-controls="staff-filters" data-list-filter=""
        onClick={() => setExpanded(!expanded)}>
        <SlidersHorizontal className="size-4" aria-hidden />
      </Button>
      <div id="staff-filters" className={cn('order-last basis-full flex-wrap gap-2 @md:contents [@media(scripting:none)]:flex', expanded ? 'flex' : 'hidden')}>
        {children}
      </div>
    </>
  );
}
