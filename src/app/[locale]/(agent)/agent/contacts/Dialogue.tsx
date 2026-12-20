'use client';

import { stereoIntervals } from './stereo';
import { useRef, useState } from 'react';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';

type Line = { id: string; text: string; speaker: string; from?: number; to?: number };

export function DialogueEditor({ phone, original, labels, focus }: { focus?:string; labels:Record<string,string>; phone: boolean; original?: Line[] }) {
  const t = (key:string) => labels[key]!;
  const lab = t;
  const [rows,setRows] = useState<Line[]>(original ?? [
    {id:'a',speaker:'client',text:'',from:0,to:3}, {id:'b',speaker:'staff',text:'',from:3,to:6},
  ]);
  const [segments,setSegments]=useState<ReturnType<typeof stereoIntervals>>();
  const generation=useRef(0);
  const [active,setActive] = useState(!!original);
  return <div className="grid min-w-0 gap-2">
    {original ? <input type="hidden" name="custom" value="1" /> :
      <Label><input type="checkbox" name="custom" checked={active} onChange={e=>setActive(e.target.checked)} />{t('dialogue')}</Label>}
    {active && <>
      {phone && <details>
        <summary>{t('stereo')}</summary>
        <Input type="file" aria-label={t('stereo')} accept=".wav,audio/wav" onChange={async e=>{
          const id=++generation.current;
          const file=e.target.files?.[0];
          setSegments(undefined);
          if (!file) return;
          try {
            if(file.size>60000000) throw new Error();
            const data=await file.arrayBuffer();
            const header=new DataView(data);
            if(header.getUint32(0)!==0x52494646 || header.getUint32(8)!==0x57415645 ||
               header.getUint16(20,true)!==1 || header.getUint16(22,true)!==2 ||
               header.getUint32(24,true)<8000 || file.size>header.getUint32(28,true)*300+4096) throw new Error();
            const sound=await new OfflineAudioContext(2,1,16000).decodeAudioData(data);
            if(id===generation.current) setSegments(stereoIntervals(sound.getChannelData(0),sound.getChannelData(1),sound.sampleRate));
          } catch {if(id===generation.current)setSegments(null);}
        }}/>
        {segments===null && <p role="alert">{t('badTrack')}</p>}
        {segments && <button type="button" className="text-link underline" onClick={()=>{
          setRows(segments.map((part,i)=>({...part,id:crypto.randomUUID(),text:rows[i]?.text??''})));
          setSegments(undefined);
        }}>{t('segments')} ({segments.length})</button>}
      </details>}
      <Label>{t('focus')}<select name="focus" defaultValue={focus??'staff'} className="rounded border p-2">
        <option value="staff">{t('staff')}</option><option value="colleague">{t('colleague')}</option>
      </select></Label>
      {rows.map((line,i) => <fieldset key={line.id} className="grid min-w-0 gap-2">
        <legend>{t('reply')} {i+1}</legend>
        <Label>{lab('speaker')}
          <select name="speaker" defaultValue={line.speaker} className="rounded border p-2">
            <option value="client">{lab('client')}</option><option value="staff">{lab('staff')}</option><option value="colleague">{t('colleague')}</option>
          </select>
        </Label>
        {phone && <div className="grid grid-cols-2 gap-2">
          <Label>{t('from')}<Input type="number" required name="fromSec" min={0} max={86399} defaultValue={line.from} /></Label>
          <Label>{t('to')}<Input type="number" required name="toSec" min={1} max={86400} defaultValue={line.to} /></Label>
        </div>}
        <Textarea aria-label={t('reply')+' '+(i+1)} required name="line" rows={2} maxLength={300} value={line.text} onChange={e=>setRows(rows.map(r=>r===line?{...r,text:e.target.value}:r))} />
        {rows.length > 2 && <button className="text-link underline" type="button" onClick={()=>setRows(rows.filter(r=>r!==line))}>{t('remove')}</button>}
      </fieldset>)}
      {rows.length < 60 && <button className="text-link underline" type="button" onClick={()=>{
        const last = rows.at(-1)!;
        setRows([...rows,{id:crypto.randomUUID(),speaker:last.speaker==='client'?'staff':'client',text:'',from:last.to,to:(last.to??0)+3}]);
      }}>{t('add')}</button>}
      <Label><input type="checkbox" required name="synthetic" />{t('fiction')}</Label>
    </>}
  </div>;
}

export function Transcript({ lines,phone,labels }: {labels:Record<string,string>; lines:Line[]; phone:boolean}) {
  const t = (key:string) => labels[key]!;
  const lab = t;
  const audio = useRef<HTMLAudioElement>(null);
  const stop = useRef<number | null>(null);
  const [time,setTime] = useState(-1);
  const [loaded,setLoaded] = useState(false);
  const [error,setError] = useState(false);
  return <>
    {phone && <>
      <Label>{t('audio')}<Input type="file" accept="audio/*" onChange={e=>{
        const player = audio.current!;
        if (player.src) URL.revokeObjectURL(player.src);
        setLoaded(false); setTime(-1); setError(false); stop.current=null;
        const file=e.target.files?.[0];
        if (file) player.src=URL.createObjectURL(file);
        else player.removeAttribute('src');
      }}/></Label>
      <audio className="w-full" controls ref={audio}
        onError={()=>setError(true)}
        onLoadedMetadata={e=>{
          URL.revokeObjectURL(e.currentTarget.src);
          setLoaded(true);
        }}
        onTimeUpdate={e=>{
          const p=e.currentTarget;
          setTime(p.currentTime);
          if(stop.current!==null && p.currentTime>=stop.current){p.pause();stop.current=null;}
        }} />
      {error && <p role="alert">{lab('blocked')}</p>}
    </>}
    <ol className="grid gap-2">
      {lines.map(line=><li key={line.id} id={'lab-'+line.id} className="break-words"
        aria-current={line.from!==undefined && time>=line.from && time<line.to! ? 'true':undefined}>
        <strong>{lab(line.speaker)}</strong>{' '}
        {line.from!==undefined && <button type="button" className="text-link underline aria-current:font-bold"
          disabled={!loaded} title={t('play')} onClick={()=>{
            const p=audio.current!;
            if(line.to!>p.duration){setError(true);return;}
            p.currentTime=line.from!;stop.current=line.to!;
            void p.play().catch(()=>setError(true));
          }}>{line.from}-{line.to}</button>} {line.text}
      </li>)}
    </ol>
  </>;
}
