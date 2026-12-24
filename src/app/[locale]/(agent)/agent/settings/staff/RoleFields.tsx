'use client';

import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import type { RoleAccess } from '@/modules/hdu/api';
import { Checkbox } from '@/ui/components/checkbox';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';

export type RoleOption = {
  value: string;
  title: string;
  rights: { key: string; title: string; access: RoleAccess; label: string; leadLabel: string; note?: string }[];
};
export type RoleLabels = { role: string; isLead: string; preview: string; admin: string; leadHint: string };

export function RoleFields({ id, current, lead, options, labels }: {
  id: string;
  current: string;
  lead: boolean;
  options: RoleOption[];
  labels: RoleLabels;
}) {
  const [choice, setChoice] = useState(current);
  const [isLead, setLead] = useState(lead);
  const selected = options.find((item) => item.value === choice);
  return (
    <div className="@container flex min-w-0 flex-col gap-3">
      <div className="flex flex-col gap-2 @xl:flex-row @xl:items-end @xl:gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Label htmlFor={id}>{labels.role}</Label>
          <Select id={id} name="role" defaultValue={current} onChange={(event) => setChoice(event.currentTarget.value)}>
            {options.map(({ value, title }) => <option key={value} value={value}>{title}</option>)}
          </Select>
        </div>
        <label className="inline-flex min-h-field cursor-pointer items-center gap-2 text-sm">
          <Checkbox name="isLead" defaultChecked={lead} onChange={(event) => setLead(event.currentTarget.checked)} />
          {labels.isLead}
        </label>
      </div>
      {selected && (
        <div data-role-preview="" className="flex min-w-0 flex-col gap-2 rounded-control bg-card-soft p-3 text-sm">
          <div aria-live="polite" className="flex flex-col gap-1">
            <span className="flex items-center gap-2 font-semibold">
              <ShieldCheck className="size-4 shrink-0 text-link" aria-hidden />{selected.title}
            </span>
            {selected.value === 'admin' && <span className="font-medium text-label-orange-fg">{labels.admin}</span>}
            {isLead && <span>{labels.leadHint}</span>}
          </div>
          <details>
            <summary className="min-h-control-small cursor-pointer content-center rounded-control font-medium text-link focus-visible:ring-2 focus-visible:ring-ring">
              {labels.preview}
            </summary>
            <dl className="divide-y divide-border">
              {selected.rights.map((right) => {
                const extended = isLead && right.key === 'metrics';
                const access = extended ? 'yes' : right.access;
                return (
                  <div key={right.key} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 py-2">
                    <dt>{right.title}{right.note && <span className="block text-caption text-muted-foreground">{right.note}</span>}</dt>
                    <dd><StatusLabel tone={access === 'yes' ? 'green' : access === 'no' ? 'gray' : 'blue'}>
                      {extended ? right.leadLabel : right.label}
                    </StatusLabel></dd>
                  </div>
                );
              })}
            </dl>
          </details>
        </div>
      )}
    </div>
  );
}
