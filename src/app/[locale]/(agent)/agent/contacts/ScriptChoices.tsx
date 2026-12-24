'use client';

import { useState } from 'react';
import { CornerDownRight } from 'lucide-react';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';

export function ScriptChoice({ labels, options }: {
  labels:{ choice:string; stay:string };
  options:{ value:string; label:string; next:string }[];
}) {
  const [choice,setChoice] = useState('');
  const route = options.find(row=>row.value===choice);
  return (
    <div className="grid min-w-0 gap-2">
      <Label className="grid min-w-0 gap-1">
        {labels.choice}
        <Select name="choice" value={choice} onChange={event=>setChoice(event.target.value)}>
          <option value="">{labels.stay}</option>
          {options.map(row=><option key={row.value} value={row.value}>{row.label}</option>)}
        </Select>
      </Label>
      <div aria-live="polite">
        {route && <p className="flex items-start gap-2 rounded-control bg-card-soft p-2 text-sm" data-script-next>
          <CornerDownRight aria-hidden className="size-4 shrink-0 text-link" />{route.next}
        </p>}
      </div>
    </div>
  );
}

export function Replacement({ initial, fixed, goals, versions, labels }: {
  initial:string; fixed:boolean; goals:readonly (readonly [string,string])[];
  versions:[string,string][]; labels:{goal:string; version:string; auto:string};
}) {
  const [goal,setGoal] = useState(initial);
  return (
    <>
      {fixed ? <input type="hidden" name="goal" value={initial} /> : (
        <Label className="grid min-w-0 gap-1">{labels.goal}
          <Select name="goal" value={goal} onChange={e=>setGoal(e.target.value)}>
            {goals.map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </Select>
        </Label>
      )}
      {initial===goal && versions.length>0 && (
        <Label className="grid min-w-0 gap-1">{labels.version}
          <Select name="manualScriptId" defaultValue="">
            <option value="">{labels.auto}</option>
            {versions.map(([id,label])=><option key={id} value={id}>{label}</option>)}
          </Select>
        </Label>
      )}
    </>
  );
}
