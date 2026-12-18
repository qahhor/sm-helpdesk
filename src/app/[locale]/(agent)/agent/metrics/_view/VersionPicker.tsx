'use client';

import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Select } from '@/ui/components/select';

type Choice={id:string;family:string;name:string;version:string;complete:boolean};
type Props={choices:Choice[];initial:string;baseline?:string;carry:string;labels:Record<string,string>};

export function VersionPicker({choices,initial,baseline,carry,labels}:Props){
  const [target,setTarget]=useState(initial);
  const [base,setBase]=useState(baseline??'');
  const selected=choices.find(c=>c.id===target)!;
  const options=choices.filter(c=>c.id!==target&&c.complete&&c.family===selected.family);
  const pick=(id:string)=>{
    const item=choices.find(c=>c.id===id)!;
    const earlier=choices.slice(choices.indexOf(item)+1).find(c=>c.family===item.family&&c.complete);
    setTarget(id);
    setBase(earlier?.id??'');
  };
  return <form method="get" className="grid min-w-0 items-end gap-3 tablet:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto]">
    {[...new URLSearchParams(carry)].map(([k,v])=><input key={k} type="hidden" name={k} value={v}/>)}
    <label className="grid min-w-0 gap-1 text-sm font-medium">{labels.base}
      <Select name="base" value={base} onChange={e=>setBase(e.target.value)} disabled={!options.length||!selected.complete}>
        {!base&&<option value="">{labels.none}</option>}
        {options.map(c=><option key={c.id} value={c.id}>{c.version}</option>)}
      </Select>
    </label>
    <label className="grid min-w-0 gap-1 text-sm font-medium">{labels.target}
      <Select name="catalog" value={target} onChange={e=>pick(e.target.value)}>
        {choices.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
      </Select>
    </label>
    <SubmitButton>{labels.compare}<ArrowRight className="size-4" aria-hidden/></SubmitButton>
  </form>;
}
