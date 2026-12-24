'use client';

import { useState, type ReactNode } from 'react';
import { Check, FileSpreadsheet, Users } from 'lucide-react';
import { Button } from '@/ui/components/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/ui/components/dialog';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';

export function CampaignConfirm({title, name, hint, close, danger, children}: {
  title:string; name:string; hint:string; close:string; danger:boolean; children:ReactNode;
}) {
  return <Dialog>
    <DialogTrigger asChild>
      <Button variant={danger ? 'ghost' : 'primary'} className={danger ? 'text-destructive-on-bg' : ''}>{title}</Button>
    </DialogTrigger>
    <DialogContent closeLabel={close} className="max-w-md">
      <DialogTitle className="pe-9 wrap-anywhere">{title} · {name}</DialogTitle>
      <DialogDescription>{hint}</DialogDescription>
      <div className="flex flex-wrap items-start justify-end gap-2">
        <DialogClose asChild><Button variant="secondary">{close}</Button></DialogClose>
        {children}
      </div>
    </DialogContent>
  </Dialog>;
}

export function CampaignSource({modes, goals, scripts, texts, manual, upload, interval, daily}: {
  modes: (readonly [string,string])[];
  goals: (readonly [string,string])[];
  scripts: {id:string; goal:string; title:string}[];
  texts: Record<string,string>;
  manual: ReactNode; upload:ReactNode; interval:ReactNode; daily:ReactNode;
}) {
  const [mode,setMode] = useState('manual');
  const [choice,setChoice] = useState('check');
  const [file,setFile] = useState(false);
  const forced = mode === 'control' || mode === 'renewal';
  const goal = forced ? mode === 'control' ? 'check' : 'renew' : choice;
  const list = mode === 'manual';
  return <>
    <Label className="col-span-full grid min-w-0 gap-1">
      {texts.source}
      <Select name="mode" value={mode} onChange={e=>setMode(e.target.value)}>
        {modes.map(([key,name])=><option key={key} value={key}>{name}</option>)}
      </Select>
    </Label>
    <Label className="grid min-w-0 gap-1">
      {texts.goal}
      <Select name="goal" value={goal} onChange={e=>setChoice(e.target.value)}>
        {goals.filter(([key])=>!forced || key === goal).map(([key,name])=><option key={key} value={key}>{name}</option>)}
      </Select>
    </Label>
    <Label className="grid min-w-0 gap-1">
      {texts.script}
      <Select key={goal} name="scriptId" defaultValue="">
        <option value="">{texts.auto}</option>
        {scripts.filter(s=>s.goal===goal).map(s=><option key={s.id} value={s.id}>{s.title}</option>)}
      </Select>
    </Label>
    {forced && <div className="col-span-full grid min-w-0 gap-2">
      <p className="text-sm text-muted-foreground">{texts[mode]}</p>{interval}
    </div>}
    {mode === 'silent' && <div className="col-span-full">{daily}</div>}
    <fieldset hidden={!list} disabled={!list} className="col-span-full min-w-0">
      <legend className="mb-2 font-semibold">{texts.audience}</legend>
      <div className="mb-3 flex flex-wrap gap-2">
        {[false,true].map(csv=>{
          const Icon = csv ? FileSpreadsheet : Users;
          return <Button type="button" key={String(csv)} size="small" variant={csv === file ? 'primary' : 'secondary'}
            aria-pressed={csv===file} onClick={()=>setFile(csv)}>
            <Icon aria-hidden className="size-4" />{csv ? texts.csv : texts.list}
          </Button>;
        })}
      </div>
      <fieldset disabled={file} hidden={file} className="min-w-0">{manual}</fieldset>
      <fieldset disabled={!file} hidden={!file} className="min-w-0">{upload}</fieldset>
    </fieldset>
  </>;
}

export function TeamMember({id,name,limit}: {id:string;name:string;limit:string}) {
  const [chosen,choose] = useState(false);
  return <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-border py-1 last:border-0">
    <Label className="flex min-h-control min-w-0 grow cursor-pointer items-center gap-2 wrap-anywhere">
      <input type="checkbox" name="team" className="size-4 shrink-0 accent-primary" value={id} checked={chosen}
        onChange={e=>choose(e.target.checked)} />
      {name}
    </Label>
    <Label hidden={!chosen} className="min-w-0">
      <span className="sr-only">{name} · </span>
      <span className="me-2 text-xs">{limit}</span>
      <Input name={'limit.'+id} className="inline-block w-20" type="number" min={1} max={100} disabled={!chosen} />
    </Label>
    {chosen && <Check aria-hidden className="size-4 text-label-green-fg" />}
  </div>;
}
