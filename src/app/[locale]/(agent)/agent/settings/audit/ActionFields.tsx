'use client';

import { SlidersHorizontal } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { cn } from '@/ui/cn';
import { Button } from '@/ui/components/button';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';

export function ExtraFilters({ label, active, children }: { label: string; active: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(active);
  return (
    <>
      <Button variant="secondary" className="px-3 @2xl:hidden [@media(scripting:none)]:hidden" aria-expanded={open}
        aria-controls="audit-filters" onClick={() => setOpen(!open)}>
        <SlidersHorizontal className="size-4" aria-hidden />{label}
      </Button>
      <div id="audit-filters" className={cn('order-last grid-cols-2 gap-3 basis-full @2xl:grid @2xl:grid-cols-6 @5xl:grid-cols-12 [@media(scripting:none)]:grid', open ? 'grid' : 'hidden')}>
        {children}
      </div>
    </>
  );
}

type Choice = { value: string; label: string };
type Section = Choice & { actions: Choice[] };

export function ActionFields({ sections, group, action, labels }: {
  sections: Section[]; group: string; action: string;
  labels: { group: string; action: string; anyGroup: string; anyAction: string };
}) {
  const [selected, setSelected] = useState(group);
  const [event, setEvent] = useState(action);
  const visible = selected ? sections.filter((s) => s.value === selected) : sections;
  return (
    <>
      <div className="col-span-full flex min-w-0 flex-col gap-1 @md:col-span-1 @2xl:col-span-2 @5xl:col-span-3">
        <Label htmlFor="audit-group">{labels.group}</Label>
        <Select id="audit-group" name="group" value={selected} onChange={(e) => {
          const value = e.target.value;
          setSelected(value);
          if (value && !sections.find((s) => s.value === value)?.actions.some((a) => a.value === event)) setEvent('');
        }}>
          <option value="">{labels.anyGroup}</option>
          {sections.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </Select>
      </div>
      <div className="col-span-full flex min-w-0 flex-col gap-1 @md:col-span-1 @2xl:col-span-3 @5xl:col-span-3">
        <Label htmlFor="audit-action">{labels.action}</Label>
        <Select id="audit-action" name="action" value={event} onChange={(e) => setEvent(e.target.value)}>
          <option value="">{labels.anyAction}</option>
          {selected ? visible.flatMap((s) => s.actions.map((a) => <option key={a.value} value={a.value}>{a.label}</option>))
            : sections.map((s) => <optgroup key={s.value} label={s.label}>
              {s.actions.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
            </optgroup>)}
        </Select>
      </div>
    </>
  );
}
