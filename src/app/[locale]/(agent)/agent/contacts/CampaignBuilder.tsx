import { getTranslations } from 'next-intl/server';
import { CalendarClock, ClipboardList, Users, Repeat2 } from 'lucide-react';
import type { StaffContext } from '@/modules/hdc/api';
import { listScripts } from '@/modules/hdr/api/contact-scripts';
import { goals } from '@/modules/hdt/api/contacts';
import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { Input } from '@/ui/components/input';
import { Form, OrganizationChoices } from './Form';
import { TaskSettings, Check, Choice, Due, Fields, Text, type View } from './view';
import { sources } from './campaigns';
import { CampaignSource, TeamMember } from './CampaignControls';

export async function CampaignBuilder({ctx, v, back}: {ctx:StaffContext;v:View;back:string}) {
  const {t,extra,d,orgs,owners} = v;
  const [m,cc,w,plus,summary,queue,scripts] = await Promise.all([
    getTranslations('agent.ccCampaign'),getTranslations('agent.ccNext'),getTranslations('agent.ccWork'),
    getTranslations('agent.ccPlus'),getTranslations('agent.ccSummary'),getTranslations('agent.ccQueue'),listScripts(ctx),
  ]);
  const errors = {...v.errors,...Object.fromEntries(['listError','periodError','windowError','dueError'].map(k=>[k,m(k)]))};
  const mode = (key:string) => key === 'renewal' || key === 'control' ? plus(key) : extra(key);
  const heading = 'col-span-full flex items-center gap-2 font-semibold';
  const field = 'grid min-w-0 gap-1';
  return <Form kind="preview" errors={errors} label={extra('preview')}>
    <Fields />
    <input type="hidden" name="campaignBack" value={back}/>
    <div className="grid min-w-0 items-start gap-4 @4xl:grid-cols-2">
      <Card className="grid min-w-0 gap-3 p-4 @md:grid-cols-2">
        <h3 className={heading}><ClipboardList aria-hidden className="size-5 text-link"/>{m('setup')}</h3>
        <Label className="col-span-full grid min-w-0 gap-1">{extra('name')}
          <Input name="name" required maxLength={120} placeholder={m('example')}/>
        </Label>
        <Due v={v}/>
        <Label className={field}>{plus('priority')}<Input type="number" name="priority" min={0} max={9} defaultValue={0}/></Label>
        <CampaignSource modes={sources.map(k=>[k,mode(k)])} goals={v.options(goals)}
          texts={{source:m('source'),goal:t('goal'),script:cc('script'),auto:cc('auto'),list:m('list'),csv:m('csv'),
            audience:m('audience'),renewal:m('renewalHint'),control:m('controlHint')}}
          scripts={scripts.filter(s=>s.status==='published' && s.scope.channel !== 'chat' && s.scope.direction !== 'in')
            .map(s=>({id:s.scriptId,goal:s.goal,title:t(s.goal)+' · '+t('version')+' '+s.revision}))}
          interval={<Label className={field}>{plus('leadDays')}<Input type="number" name="leadDays" min={1} max={90} required defaultValue={7}/></Label>}
          daily={<Check name="daily" value="1" label={w('daily')}/>}
          manual={<div className="grid min-w-0 gap-3">
            <div className="grid max-h-64 min-w-0 gap-1 overflow-y-auto rounded-control bg-card-soft p-3">
              <OrganizationChoices orgs={orgs} search={summary('search')} hint={summary('limit')} selected={m('chosen')} empty={m('emptyOrg')}/>
            </div>
            <details><summary className="cursor-pointer text-sm font-medium text-link">{m('codes')}</summary>
              <div className="pt-2"><Text name="import" label={cc('codes')} optional/></div>
            </details>
          </div>}
          upload={<div className="grid min-w-0 gap-2">
            <Label className={field}>{w('file')}<Input type="file" required accept=".csv,text/csv" name="csv"/></Label>
            <p className="text-sm wrap-anywhere">{w('format')}</p><p className="text-xs text-muted-foreground">{queue('hint')}</p>
          </div>}/>
      </Card>
      <div className="grid min-w-0 gap-4">
        <Card className="grid min-w-0 gap-3 p-4 @md:grid-cols-2">
          <h3 className={heading}><Users aria-hidden className="size-5 text-link"/>{m('assignment')}</h3>
          <Choice name="distribution" label={cc('distribution')} choices={['capacity','equal','manual'].map(k=>[k,cc(k)])}/>
          <Label className={field}>{extra('limit')}<Input type="number" name="limit" required min={1} max={100} defaultValue={10}/></Label>
          <fieldset className="col-span-full min-w-0">
            <legend className="text-sm text-muted-foreground">{extra('team')}</legend>
            <div className="mt-2 max-h-56 overflow-y-auto">
              {owners.map(([id,name])=><TeamMember key={id} id={id} name={name} limit={plus('capacity')}/>)}
            </div>
          </fieldset>
        </Card>
        <Card className="min-w-0 p-4">
          <details>
            <summary className="cursor-pointer font-semibold">
              <CalendarClock aria-hidden className="mx-1 inline size-5 text-link"/>{m('schedule')}
            </summary>
            <div className="grid min-w-0 gap-3 pt-3 @md:grid-cols-2">
              <Label className="col-span-full grid min-w-0 gap-1">{cc('zone')}<Input name="zone" defaultValue="Asia/Tashkent" required maxLength={80}/></Label>
              <div className="col-span-full grid min-w-0 grid-cols-2 gap-2">
                <Label className={field}>{cc('from')}<Input type="time" name="from" defaultValue="09:00" required/></Label>
                <Label className={field}>{cc('until')}<Input type="time" name="until" defaultValue="18:00" required/></Label>
              </div>
              <fieldset className="col-span-full flex min-w-0 flex-wrap gap-x-3">
                <legend className="text-sm font-medium">{cc('days')}</legend>
                {[1,2,3,4,5,6,0].map(day=><Check key={day} name="days" value={String(day)}
                  label={d.weekday(new Date(Date.UTC(2026,11,20+day)),'UTC')} checked={day>0 && day<6}/>)}
              </fieldset>
              <Label className={field}>{plus('start')}<Input type="datetime-local" name="starts"/></Label>
              <Label className={field}>{plus('ends')}<Input type="datetime-local" name="ends"/></Label>
            </div>
          </details>
          <details className="mt-3 border-t border-border pt-3">
            <summary className="cursor-pointer font-semibold">
              <Repeat2 aria-hidden className="mx-1 inline size-5 text-link"/>{m('policy')}
            </summary>
            <div className="grid min-w-0 gap-3 pt-3 @md:grid-cols-2">
              <TaskSettings v={v}/>
              <Label className={field}>{plus('hours')}<Input type="number" name="hours" min={24} max={720} required defaultValue={24}/></Label>
              <Label className={field}>{plus('attempts')}<Input type="number" name="attempts" min={1} max={10} required defaultValue={3}/></Label>
              <Choice name="success" label={plus('success')} choices={['resolved','verified'].map(k => [k,plus(k)])}/>
            </div>
          </details>
        </Card>
      </div>
    </div>
    <p className="text-sm text-muted-foreground">{m('before')}</p>
  </Form>;
}
