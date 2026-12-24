'use client';

import { ArrowLeft, Check, CircleAlert, History, LockKeyhole, Pencil, Play, Plus } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { useUnsavedGuard } from '@/ui/components/unsaved-guard';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { ConfirmScript } from './ScriptDialogs';
import { coverage, languages, scriptState, scriptTones, stepProblem, textFields } from './script-directory';
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import type { Checklist, Flow, ScriptScope } from '@/modules/hdr/api/contact-scripts';
import { Alert } from '@/ui/components/alert';
import { Button, buttonVariants } from '@/ui/components/button';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Label } from '@/ui/components/label';
import { Card } from '@/ui/components/card';
import { Select } from '@/ui/components/select';
import { Textarea } from '@/ui/components/textarea';
import { Input } from '@/ui/components/input';
import { TextLink } from '@/ui/components/TextLink';
import { saveScript } from './script-actions';

type Lang = keyof Flow[number]['prompt'];
type Version = {
  id: string;
  revision: number;
  status: string;
  scope: ScriptScope;
  checklist: Checklist;
  steps: Flow;
  owner: string;
  mine: boolean;
  strictEvidence?:boolean;
  review?: string[][];
  created: string;
};
type Props = {
  initial?: string;
  practice: boolean;
  returnTo: string;
  title: string;
  goal: string;
  admin: boolean;
  template: Flow;
  evidenceLabel:string;
  formatLabel: string;
  formats: [NonNullable<Flow[number]['input']>, string][];
  commandId: string;
  locale: Lang;
  decisions: readonly string[];
  ends: readonly string[];
  versions: Version[];
  defaultChecklist: Checklist;
  opening: readonly (keyof Checklist)[];
  closing: readonly (keyof Checklist)[];
  requirements: readonly Checklist[keyof Checklist][];
  criteria: string[];
  texts: Record<string, string>;
  modules: [string, string][];
  links: [number, string][];
};
const blank = { ru: '', uz: '', en: '' };
const filters = {
  channel: ['phone', 'chat'],
  direction: ['in', 'out'],
  line: ['agent_l1', 'agent_l2', 'sales', 'care', 'admin'],
  ticketType: ['bug', 'question', 'service_request'],
  category: ['A', 'B', 'C', 'D'],
  moduleId: [],
};
function ScriptForm({children,label,command,t,disabled=false,confirm,changed}: {
  children?:ReactNode; label:string; command:(form:FormData)=>unknown; t:Props['texts'];
  disabled?:boolean; confirm?:string; changed?:()=>void;
}) {
  const [problem,report] = useState<string[]>([]);
  const [busy,start] = useTransition();
  const ref = useRef<HTMLFormElement>(null);
  return (
    <form ref={ref} className="grid min-w-0 gap-3" onChange={event => {if(event.target instanceof HTMLElement && event.target.getAttribute("name")) changed?.();if (problem.length) report([]);}}
      onSubmit={event=>{
        event.preventDefault();
        if (busy || disabled) return;
        const form = new FormData(event.currentTarget);
        if (form.get('from') && form.get('until') && String(form.get('from')) > String(form.get('until'))) {
          report(['dates']); return;
        }
        const input = command(form);
        report([]);
        start(async ()=>{
          try { report(await saveScript(input)); }
          catch (failure) {
            if (!(failure instanceof TypeError)) throw failure;
            report(['network']);
          }
        });
      }}>
      <div className="grid min-w-0 gap-3 empty:hidden" inert={busy}>{children}</div>
      {problem.length > 0 && <Alert tone="danger">{problem[1]} {t[problem[0]] ?? t.invalid}</Alert>}
      {confirm ? <div className="justify-self-end"><ConfirmScript title={label} hint={confirm} close={t.close} cancel={t.cancel}
        onConfirm={()=>ref.current?.requestSubmit()} /></div> :
        <SubmitButton className="h-auto min-h-control max-w-full justify-self-start py-2 whitespace-normal" disabled={disabled || busy} aria-busy={busy}>
          {label}
        </SubmitButton>}
    </form>
  );
}
function LanguageButtons({ language, change, t, step }: {
  language:Lang; change:(l:Lang)=>void; t:Props['texts']; step?:Flow[number];
}) {
  return (
    <div role="group" aria-label={t.languages} className="inline-flex max-w-full flex-wrap gap-1">
      {languages.map(lang => {
        const incomplete = step && textFields.some(field => !step[field]?.[lang]?.trim());
        return <Button key={lang} variant={language === lang ? 'primary' : 'secondary'} size="small"
          aria-pressed={language === lang} onClick={() => change(lang)}>
          {lang.toUpperCase()}
          {incomplete && <CircleAlert aria-hidden className="size-4" />}
        </Button>;
      })}
    </div>
  );
}

function Rehearsal({ base, steps, props }: { base?: Version; steps:Flow; props:Props }) {
  const { texts:t, goal } = props;
  const [lang,setLang] = useState(props.locale);
  const [path,move] = useState<string[]>([]);
  const [completed,setCompleted] = useState<string[][]>(base?.review ?? []);
  const { covered, missing, count } = coverage(steps,completed);
  const key = path.reduce((id,answer) => steps.find(s => s.key === id)!.routes[answer], 'start');
  const step = steps.find(s => s.key === key);
  const index = steps.findIndex(s => s.key === key);
  const eligible = base?.status === 'draft' && base.mine && !base.review;
  return (
    <div className="grid min-w-0 items-start gap-4 @4xl:grid-cols-3">
      <Card className="grid min-w-0 gap-4 p-4 @4xl:col-span-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{step ? t.step + ' ' + (index+1) : t.outcome}</h3>
          <LanguageButtons language={lang} change={setLang} t={t} />
        </div>
        {path.length > 0 && <p className="text-sm text-secondary-foreground">{path.map(c=>t[c]).join(' / ')}</p>}
        <p aria-live="polite" className="rounded-control border-s-2 border-primary bg-selected p-4 font-semibold whitespace-pre-wrap text-selected-foreground">
          {step ? step.prompt[lang] : t[key]}
        </p>
        {step && <>
          <div className="grid gap-2 rounded-control bg-card-soft p-3 text-sm">
            <strong className="inline-flex items-center gap-2"><LockKeyhole aria-hidden className="size-4" />{t.operator}</strong>
            <p>{step.purpose?.[lang]}</p><p>{step.hint?.[lang]}</p>
            {step.regulation && <TextLink href={'/agent/solutions/' + step.regulation} target="_blank" rel="noopener noreferrer">
              {props.links.find(([id])=>id === step.regulation)?.[1] ?? t.unpublished}
            </TextLink>}
          </div>
          <strong>{t.answer}</strong>
          <div className="flex flex-wrap gap-2">
            {Object.entries(step.routes).map(([choice,target]) => (
              <Button variant="secondary" key={choice} className="h-auto min-h-control max-w-full py-1 whitespace-normal"
                onClick={() => {
                  const next = [...path,choice];
                  if (props.ends.includes(target) &&
                    [...coverage(steps,[next]).covered].some(route => !covered.has(route))) {
                    setCompleted([...completed,next]);
                  }
                  move(next);
                }}>
                {covered.has(step.key+'.'+choice) && <Check aria-hidden className="size-4 shrink-0 text-label-green-fg" />}
                {t[choice]}
              </Button>
            ))}
          </div>
        </>}
        {!!path.length && <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          <Button variant="secondary" onClick={()=>move(path.slice(0,-1))}>{t.previous}</Button>
          <Button variant="ghost" onClick={()=>move([])}>{t.restart}</Button>
        </div>}
      </Card>
      <Card className="grid min-w-0 gap-3 p-4">
        <div className="flex flex-wrap justify-between gap-2 font-semibold">
          <span>{t.coverage}</span><span className="tabular-nums">{covered.size}/{count}</span>
        </div>
        <progress className="h-2 w-full accent-primary" aria-label={t.coverage} value={covered.size} max={count} />
        {!base && <p className="text-sm text-secondary-foreground">{t.testOnly}</p>}
        {missing.length ? <>
          <p className="text-sm text-secondary-foreground">{t.rehearsalHint}</p>
          <details>
            <summary className="min-h-control-small cursor-pointer font-medium text-link">{t.missingBranches} · {missing.length}</summary>
            <ul className="grid gap-1 text-sm">
              {missing.map(row=><li key={row.key+row.choice}>{t.step} {steps.findIndex(r=>r.key===row.key)+1} · {t[row.choice]}</li>)}
            </ul>
          </details>
        </> : <Alert tone="success">{t.ready}</Alert>}
        {eligible && <>
          <p className="text-sm">{t.readiness}</p>
          <ScriptForm t={t} label={t.submit} disabled={!!missing.length}
            command={()=>({ kind:'submit',goal,scriptId:base.id,paths:completed })} />
        </>}
        {base && base.status === 'draft' && base.review && (
          props.admin && !base.mine ? (
            <ScriptForm t={t} label={t.publish} command={()=>({kind:'publish',goal,scriptId:base.id})}>
              <Label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1 size-4 shrink-0 accent-primary" required />{t.approval}
              </Label>
            </ScriptForm>
          ) : <p className="text-sm text-secondary-foreground">{t.reviewWait}</p>
        )}
      </Card>
    </div>
  );
}
function ChecklistRules({ props, rules, editable }: { props: Props; rules: Checklist; editable?: boolean }) {
  const { texts: t, criteria, requirements } = props;
  return (
    <details>
      <summary className="cursor-pointer font-semibold">
        {t.checklistRules} · {t.qualityRules}
      </summary>
      <div className="grid min-w-0 gap-3 pt-2">
        <p>{t.conditionsHint}</p>
        {(['opening', 'closing'] as const).map((section) => (
          <fieldset key={section} className="grid min-w-0 gap-2 tablet:grid-cols-2">
            <legend className="font-semibold">{t[section]}</legend>
            {props[section].map((key) =>
              editable ? (
                <Label key={key} className="grid min-w-0 gap-1">
                  {t['check_' + key]}
                  <Select name={'check_' + key} defaultValue={rules[key]}>
                    {requirements
                      .filter((level) => key !== 'identity' || level === 'required')
                      .map((level) => (
                        <option key={level} value={level}>
                          {t[level]}
                        </option>
                      ))}
                  </Select>
                </Label>
              ) : (
                <p key={key}>
                  {t['check_' + key]} · {t[rules[key]]}
                </p>
              ),
            )}
          </fieldset>
        ))}
        <strong>{t.qualityRules}</strong>
        <p>{criteria.join(' · ')}</p>
      </div>
    </details>
  );
}

function VersionHistory({props}: {props: Props}) {
  const {versions, texts:t, goal, locale, admin, modules, links} = props;
  return (
    <div className="grid min-w-0 gap-3">
      {!versions.length && <Card className="p-4 text-sm text-secondary-foreground">{t.emptyHistory}</Card>}
      {versions.map((v,i) => {
        const previous = versions[i+1];
        const status = scriptState(v.status,!!v.review);
        const keys = new Set([...v.steps,...(previous?.steps ?? [])].map(step=>step.key));
        const changes = previous ? [...keys].filter(key=>
          JSON.stringify(v.steps.find(s=>s.key===key)) !== JSON.stringify(previous.steps.find(s=>s.key===key))) : [];
        const link = props.returnTo + '&goal=' + goal + '&edition=' + v.id;
        return (
          <Card key={v.id} className="grid min-w-0 gap-3 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <strong>{t.version} {v.revision}</strong>
              <StatusLabel tone={scriptTones[status as keyof typeof scriptTones] ?? 'gray'}>{t[status]}</StatusLabel>
              <span className="text-sm text-secondary-foreground">{v.owner} · {v.created}</span>
              <Link href={link} className={buttonVariants({variant:'secondary',size:'small',className:'ms-auto'})}>{t.copy}</Link>
              {status!=='revoked' && <Link href={link+'&panel=practice'} className={buttonVariants({size:'small'})}>{t.preview}</Link>}
            </div>
            <p className="text-sm text-secondary-foreground">
              {Object.entries(v.scope).map(([k,value]) => {
                const name = k === 'moduleId' ? modules.find(([id])=>id===value)?.[1]
                  : k === 'ticketType' ? t['type_'+value] : t[value];
                return t[k]+' '+(name ?? value);
              }).join(' · ')}
            </p>
            {v.strictEvidence && <p className="text-sm">{props.evidenceLabel}</p>}
            <ChecklistRules props={props} rules={v.checklist} />
            <details>
              <summary className="min-h-control-small cursor-pointer font-medium text-link">{t.steps} · {v.steps.length}</summary>
              {v.steps.map((step,index)=><details key={step.key} className="border-t border-border py-2">
                <summary className="cursor-pointer font-medium">{index+1}. {step.prompt[locale]}</summary>
                {languages.map(l=><div key={l} className="mt-2 grid gap-1 rounded-control bg-card-soft p-3 text-sm">
                  <strong>{l.toUpperCase()}</strong><p>{step.prompt[l]}</p><p>{t.title} · {step.purpose?.[l]}</p><p>{t.hint} · {step.hint?.[l]}</p>
                </div>)}
                {step.regulation && <TextLink href={'/agent/solutions/'+step.regulation} target="_blank" rel="noopener noreferrer">
                  {links.find(([id])=>id===step.regulation)?.[1] ?? t.unpublished}
                </TextLink>}
                {Object.entries(step.routes).map(([answer,to])=><p key={answer}>{t[answer]} → {t[to] ?? to}</p>)}
              </details>)}
            </details>
            {previous && <details>
              <summary className="min-h-control-small cursor-pointer font-medium text-link">{t.changed} · {previous.revision} → {v.revision} · {changes.length}</summary>
              {changes.map(key=><div key={key} className="grid min-w-0 gap-3 border-t border-border py-2 tablet:grid-cols-2">
                {[previous,v].map(row=>{
                  const step = row.steps.find(s=>s.key===key);
                  return <div key={row.id} className="grid content-start gap-1 text-sm">
                    <strong>{t.version} {row.revision} · {key}</strong>
                    {step && <>
                      {languages.map(l=><p key={l}>{l.toUpperCase()} · {step.prompt[l]} · {step.purpose?.[l]} · {step.hint?.[l]}</p>)}
                      <p>{step.regulation && t.regulation+' '+step.regulation+' · '}{props.formats.find(([k])=>k===(step.input ?? 'text'))?.[1]}</p>
                      {Object.entries(step.routes).map(([answer,to])=><p key={answer}>{t[answer]} → {t[to] ?? to}</p>)}
                    </>}
                  </div>;
                })}
              </div>)}
            </details>}
            {admin && status!=='revoked' && <ScriptForm t={t} label={t.revoke} confirm={t.revokeHint}
              command={()=>({kind:'revoke',goal,scriptId:v.id})} />}
          </Card>
        );
      })}
    </div>
  );
}
export function ScriptEditor(props: Props) {
  const {texts:t,template,goal,commandId,links,modules,decisions,ends,locale} = props;
  const base = props.versions.find(v=>v.id===props.initial);
  const [steps,setSteps] = useState(base?.steps ?? template);
  const [index,select] = useState(0);
  const [lang,setLang] = useState(locale);
  const [revision,bump] = useState(0);
  const [dirty,markDirty] = useState(false);
  const [tab,setTab] = useState(props.practice && base?.status!=='revoked' ? 'preview' : 'editor');
  const scope = base?.scope;
  const step = steps[index];
  const issue = stepProblem(steps);
  const state = base ? scriptState(base.status,!!base.review) : 'template';
  const problem = issue && t.step+' '+(issue.index+1)+(issue.lang ? ' · '+issue.lang.toUpperCase()+' · '+t[issue.field==='purpose'?'title':issue.field!] : '')+' · '+t[issue.code];
  useUnsavedGuard(dirty);
  useEffect(()=>{
    if (!dirty) return;
    const guard = (e: MouseEvent) => {
      const link = e.target instanceof Element ? e.target.closest('a') : null;
      if (!link || link.target === '_blank' || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      if (!window.confirm(t.discard)) { e.preventDefault(); e.stopPropagation(); }
    };
    document.addEventListener('click',guard,true);
    return ()=>document.removeEventListener('click',guard,true);
  },[dirty,t.discard]);

  function patch(fields: Partial<Flow[number]>) {
    markDirty(true);
    bump(old=>old+1);
    setSteps(steps.map((s,i)=>i === index ? {...s,...fields} : s));
  }
  function remove() {
    markDirty(true);
    bump(old=>old+1);
    setSteps(steps.filter(s=>s.key!==step.key).map(s=>({
      ...s, routes:Object.fromEntries(Object.entries(s.routes).filter(([,to])=>to!==step.key)),
    })));
    select(Math.max(0,index-1));
  }
  function add() {
    let n = 1;
    while (steps.some(s=>s.key==='step_'+n)) n++;
    markDirty(true);
    bump(old=>old+1);
    select(steps.length);
    setSteps([...steps,{key:'step_'+n,prompt:blank,routes:{}}]);
  }
  function jump() {
    if (!issue) return;
    setTab('editor');
    select(issue.index);
    if (issue.lang) setLang(issue.lang);
    requestAnimationFrame(()=>document.getElementById('script-'+(issue.field ?? 'routes'))?.focus());
  }
  function stepName(key:string) {
    if (key.startsWith('detail_')) return t.detail;
    if (key.startsWith('step_')) return t.step+' '+(steps.findIndex(s=>s.key===key)+1);
    return t[key] ?? key;
  }
  return (
    <section className="grid min-w-0 gap-3 wrap-anywhere">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link href={props.returnTo} className="inline-flex min-h-control-small items-center gap-1.5 text-sm font-medium text-link hover:underline">
          <ArrowLeft aria-hidden className="size-4" />{t.backList}
        </Link>
        <h2 className="font-semibold">{props.title}{base && ' · '+t.version+' '+base.revision}</h2>
        <StatusLabel tone={scriptTones[state as keyof typeof scriptTones] ?? 'gray'}>{t[state]}</StatusLabel>
        {base && <span className="text-sm text-secondary-foreground">{base.owner} · {base.created}</span>}
        {dirty && <span className="text-sm font-medium text-label-orange-fg">{t.dirty}</span>}
      </div>
      <div className="flex min-w-0 flex-wrap gap-1.5">
        {['editor','preview','history'].map(name=>{
          const Icon = name==='editor'?Pencil:name==='preview'?Play:History;
          return <Button key={name} variant={tab===name?'primary':'secondary'} aria-pressed={tab===name}
            disabled={name==='preview' && state==='revoked' && !dirty} onClick={()=>setTab(name)}
            className="h-auto min-h-control max-w-full py-2 whitespace-normal">
            <Icon aria-hidden className="size-4 shrink-0" />{t[name]}{name==='history' && ' · '+props.versions.length}
          </Button>;
        })}
      </div>
      <div hidden={tab!=='editor'} className="min-w-0">
        <ScriptForm label={base?t.duplicateVersion:t.savedDraft} t={t} disabled={!!issue} changed={()=>markDirty(true)}
          command={form=>({
            kind:'draft', goal, commandId, steps, strictEvidence:form.has('strictEvidence'),
            checklist:Object.fromEntries([...props.opening,...props.closing].map(key=>[key,form.get('check_'+key)])),
            scope:{
              ...Object.fromEntries([...Object.keys(filters),'from','until'].filter(k=>form.get(k)).map(k=>[k,form.get(k)])),
              priority:Number(form.get('priority')),
            },
          })}>
          <div className="grid min-w-0 items-start gap-4 @4xl:grid-cols-3">
            <Card className="grid min-w-0 gap-3 p-3 tablet:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>{t.steps} · {steps.length}/30</strong>
                <Button variant="secondary" size="small" disabled={steps.length>=30} onClick={add}><Plus aria-hidden className="size-4" />{t.add}</Button>
              </div>
              <Label className="grid min-w-0 gap-1 @4xl:hidden">{t.stepName}
                <Select value={index} onChange={e=>select(Number(e.target.value))}>
                  {steps.map((row,i)=><option key={row.key} value={i}>{i+1}. {stepName(row.key)} · {row.prompt[lang].slice(0,48)}</option>)}
                </Select>
              </Label>
              <div className="hidden min-w-0 gap-1 @4xl:grid">
                {steps.map((row,i)=>(
                  <button key={row.key} type="button" aria-current={i===index?'step':undefined} onClick={()=>select(i)}
                    className="flex min-w-0 cursor-pointer items-start gap-2 rounded-control border border-transparent p-2 text-start text-sm hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-ring aria-[current=step]:border-primary aria-[current=step]:bg-selected aria-[current=step]:text-selected-foreground">
                    <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-chip border border-current text-xs font-semibold">{i+1}</span>
                    <span className="grid min-w-0 gap-1">
                      <strong>{stepName(row.key)}</strong>
                      <span className="line-clamp-2 text-xs">{row.prompt[lang] || t.translation}</span>
                    </span>
                    {issue?.index===i && <CircleAlert aria-hidden className="size-4 shrink-0 text-label-orange-fg" />}
                  </button>
                ))}
              </div>
              <p className="border-t border-border pt-3 text-xs leading-relaxed text-secondary-foreground">{base?t.newVersion:t.editorHelp}</p>
            </Card>
            <Card className="grid min-w-0 gap-3 p-3 tablet:p-4 @4xl:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">{t.step} {index+1} · {stepName(step.key)}</h3>
                <LanguageButtons language={lang} change={setLang} t={t} step={step} />
              </div>
              {textFields.map(field=>(
                <Label className="grid min-w-0 gap-1" key={step.key+field+lang}>
                  {field==='purpose'?t.title:field==='prompt'?t.say:t.hint} · {lang.toUpperCase()}
                  <Textarea id={'script-'+field} className="min-h-16" rows={2} maxLength={600} required
                    name={step.key+'.'+(field==='prompt'?'':field+'.')+lang}
                    value={step[field]?.[lang] ?? ''} aria-invalid={!step[field]?.[lang]?.trim()}
                    onChange={e=>patch({[field]:{...blank,...step[field],[lang]:e.target.value}})} />
                </Label>
              ))}
              <div className="grid min-w-0 items-end gap-3 @2xl:grid-cols-2">
                <Label className="grid min-w-0 gap-1">{props.formatLabel}
                  <Select value={step.input ?? 'text'} onChange={e=>patch({input:e.target.value as Flow[number]['input']})}>
                    {props.formats.map(([key,label])=><option key={key} value={key}>{label}</option>)}
                  </Select>
                </Label>
                <Label className="grid min-w-0 gap-1">{t.regulation}
                  <Select value={step.regulation ?? ''} onChange={e=>patch({regulation:Number(e.target.value)||undefined})}>
                    <option value="">{t.none}</option>
                    {step.regulation && !links.some(([id])=>id===step.regulation) && <option value={step.regulation}>{t.unpublished}</option>}
                    {links.map(([id,title])=><option value={id} key={id}>{title}</option>)}
                  </Select>
                </Label>
              </div>
              <fieldset id="script-routes" tabIndex={-1} className="grid min-w-0 gap-2 border-t border-border pt-3 @2xl:grid-cols-2">
                <legend className="font-semibold">{t.target}</legend>
                {decisions.map(answer=><Label className="grid min-w-0 gap-1 text-sm" key={answer}>
                  {t[answer]}
                  <Select name={step.key+'.'+answer} value={step.routes[answer] ?? ''} onChange={e=>{
                    const routes={...step.routes};
                    if(e.target.value) routes[answer]=e.target.value; else delete routes[answer];
                    patch({routes});
                  }}>
                    <option value="">{t.noRoute}</option>
                    <optgroup label={t.nextStep}>
                      {steps.map((row,i)=>row.key!==step.key && row.key!=='start' &&
                        <option key={row.key} value={row.key}>{i+1}. {row.prompt[lang].slice(0,48) || stepName(row.key)}</option>)}
                    </optgroup>
                    <optgroup label={t.outcome}>
                      {ends.map(end=><option key={end} value={end}>{t[end]}</option>)}
                    </optgroup>
                  </Select>
                </Label>)}
              </fieldset>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {step.key!=='start' && <ConfirmScript title={t.remove} hint={t.removeHint} onConfirm={remove} cancel={t.cancel} close={t.close} />}
                <div className="ms-auto flex flex-wrap gap-2">
                  {index>0 && <Button variant="secondary" size="small" onClick={()=>select(index-1)}>{t.previous}</Button>}
                  {index<steps.length-1 && <Button variant="secondary" size="small" onClick={()=>select(index+1)}>{t.nextStep}</Button>}
                </div>
              </div>
            </Card>
          </div>
          <Card className="grid min-w-0 gap-3 p-4">
        <details>
          <summary className="min-h-control-small cursor-pointer font-semibold text-link">{t.scope}</summary>
          <div className="grid min-w-0 items-end gap-3 tablet:grid-cols-2 desktop:grid-cols-3">
            {Object.entries(filters).map(([k, values]) => (
              <Label key={k} className="grid min-w-0 gap-1">
                {t[k]}
                <Select name={k} defaultValue={scope?.[k as keyof typeof filters] ?? ''}>
                  <option value="">{t.all}</option>
                  {k === 'moduleId' && scope?.moduleId && !modules.some(([id])=>id===scope.moduleId) && <option value={scope.moduleId}>{t.inactiveModule}</option>}
                  {k === 'moduleId'
                    ? modules.map(([id, title]) => (
                        <option key={id} value={id}>
                          {title}
                        </option>
                      ))
                    : values.map((v) => (
                        <option key={v} value={v}>
                          {k === 'ticketType' ? t['type_' + v] : (t[v] ?? v)}
                        </option>
                      ))}
                </Select>
              </Label>
            ))}
            {(['from', 'until'] as const).map((k) => (
              <Label className="grid min-w-0 gap-1" key={k}>
                {t[k]}
                <Input type="date" name={k} defaultValue={scope?.[k]} />
              </Label>
            ))}
            <Label className="grid min-w-0 gap-1">
              {t.priority}
              <Input required type="number" name="priority" min={0} max={999} defaultValue={scope?.priority ?? 0} />
            </Label>
          </div>
        </details>
        <Label className="flex items-start gap-2 text-sm"><input className="mt-1 size-4 shrink-0 accent-primary" name="strictEvidence" type="checkbox" defaultChecked={base?.strictEvidence}/>{props.evidenceLabel}</Label>
        <ChecklistRules props={props} rules={base?.checklist ?? props.defaultChecklist} editable />
          </Card>
          {issue ? <Alert tone="danger">{problem}
            <Button variant="secondary" size="small" className="ms-2" onClick={jump}>{t.needFix}</Button>
          </Alert> : <span className="inline-flex items-center gap-2 text-sm font-medium text-label-green-fg">
            <Check aria-hidden className="size-4" />{t.valid}
          </span>}
        </ScriptForm>
      </div>
      <div hidden={tab!=='preview'} className="min-w-0">
        {tab==='preview' && issue && <Alert tone="danger">{problem}
          <Button variant="secondary" size="small" className="ms-2" onClick={jump}>{t.needFix}</Button>
        </Alert>}
        {!issue && (dirty || state!=='revoked') &&
          <Rehearsal key={dirty?revision:base?.id ?? goal} steps={steps} base={dirty ? undefined : base} props={props} />}
      </div>
      {tab==='history' && <VersionHistory props={props} />}
    </section>
  );
}
