import { CalendarClock, ChevronRight, CircleHelp, FileCheck2, Headphones, HeartHandshake, ListTree, MessageSquare, Phone, PhoneCall, Search, ShieldAlert } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { flowFor, goals, listScripts } from '@/modules/hdr/api/contact-scripts';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { libraryParams, libraryRoot, matchesScript, scriptState, scriptTones, type Search as Filters } from './script-directory';
import { type View, Choice, root } from './view';

const icons = { help:CircleHelp, callback:PhoneCall, renew:CalendarClock, risk:HeartHandshake, complaint:ShieldAlert, check:Headphones };
const colors = { help:'text-link', callback:'text-label-teal-fg', renew:'text-label-purple-fg', risk:'text-label-orange-fg', complaint:'text-label-orange-fg', check:'text-label-green-fg' };
type Goal = keyof typeof icons;

export function GoalIcon({goal}: {goal:Goal}) {
  const Icon = icons[goal];
  return <span className={'inline-flex size-9 shrink-0 items-center justify-center rounded-control bg-card-soft ' + colors[goal]}>
    <Icon aria-hidden className="size-5" />
  </span>;
}

export async function ScriptDirectory({ v, rows, query, modules }: {
  v:View; rows:Awaited<ReturnType<typeof listScripts>>; query:Filters; modules:Map<string,string>;
}) {
  const { t, d, extra } = v;
  const w = await getTranslations('agent.ccScripts.workspace');
  const s = await getTranslations('agent.ccScripts');
  const params = libraryParams(query);
  const status = (key:string) => key === 'template' ? w('template') : key === 'review' ? s('review') : extra(key);
  const templates = goals.map(goal => ({
    goal, title:t(goal), steps:flowFor(goal,true), revision:0, id:'base', mine:false, status:'template',
    owner:'', channel:undefined, created:'', module:undefined,
  }));
  const versions = rows.flatMap(row => {
    const goal = goals.find(g => g === row.goal);
    if (!goal) return [];
    return [{
      goal, title:t(goal), steps:row.steps, revision:row.revision, id:row.scriptId,
      mine:(row.owner || row.createdBy) === v.board.current.userId,
      status:scriptState(row.status,!!row.review), owner:v.owner(row.owner || row.createdBy),
      channel:row.scope.channel, created:d.dateTime(row.createdOn), module:modules.get(row.scope.moduleId ?? ''),
    }];
  });
  const matches = [...versions,...templates].filter(entry => matchesScript(entry,query));
  const size = 12;
  const last = Math.max(1,Math.ceil(matches.length / size));
  const page = Math.max(1,Math.min(last,Math.trunc(Number(query.sheet)) || 1));
  function pageUrl(num:number) {
    const copy = new URLSearchParams(params);
    copy.set('sheet',String(num));
    return root + '?' + copy.toString();
  }
  return (
    <>
      <Card className="p-3 tablet:p-4">
        <form role="search" className="grid min-w-0 items-end gap-3 @xl:grid-cols-2 @4xl:grid-cols-4">
          <input type="hidden" name="view" value="library" />
          <Label className="grid min-w-0 gap-1">
            {w('searchLabel')}
            <span className="relative">
              <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input name="find" type="search" className="ps-9" maxLength={120} defaultValue={query.find} placeholder={w('searchHint')} />
            </span>
          </Label>
          <Choice name="categoryGoal" label={t('goal')} choices={v.options(goals)} value={query.categoryGoal} empty={w('anyGoal')} />
          <Choice name="medium" label={extra('channel')} choices={v.options(['phone','chat'])} value={query.medium} empty={w('anyChannel')} />
          <Choice name="state" label={t('status')} choices={Object.keys(scriptTones).map(key => [key,status(key)])} value={query.state} empty={w('anyState')} />
          <div className="col-span-full flex flex-wrap items-center gap-3">
            <Label className="flex min-h-control-small cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" name="own" value="1" defaultChecked={query.own === '1'} className="size-4 accent-primary" />{t('mine')}
            </Label>
            <span className="text-sm text-secondary-foreground">{w('matches')} · {matches.length}</span>
            <div className="ms-auto flex flex-wrap items-center gap-2">
              {params.size > 1 && <Link href={libraryRoot} className={buttonVariants({variant:'ghost', size:'small'})}>{t('reset')}</Link>}
              <SubmitButton size="small" variant="secondary">{t('filter')}</SubmitButton>
            </div>
          </div>
        </form>
      </Card>
      {!matches.length && <EmptyState kind="no-results" text={w('noneFound')} reset={{href:libraryRoot,label:t('reset')}} />}
      <ul className="grid min-w-0 gap-3 @xl:grid-cols-2 @5xl:grid-cols-3">
        {matches.slice((page-1)*size,page*size).map(row => {
          const entry = root + '?' + params.toString() + '&goal=' + row.goal + '&edition=' + row.id;
          const Channel = row.channel === 'phone' ? Phone : row.channel ? MessageSquare : Headphones;
          return (
            <li key={row.goal + row.id} className="min-w-0">
              <Card className="flex h-full min-w-0 flex-col gap-3 p-4 wrap-anywhere hover:shadow-field">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <GoalIcon goal={row.goal} />
                  <StatusLabel tone={scriptTones[row.status as keyof typeof scriptTones] ?? 'gray'}>{status(row.status)}</StatusLabel>
                </div>
                <h2 className="font-semibold">
                  <Link href={entry} className="text-link hover:underline">{row.title}{!!row.revision && ' · ' + t('version') + ' ' + row.revision}</Link>
                </h2>
                <p className="line-clamp-2 text-sm text-secondary-foreground">{row.steps.find(step => step.key === 'question')?.prompt[d.locale] || row.steps[0]?.prompt[d.locale] || s('translation')}</p>
                {row.owner && <p className="text-xs text-secondary-foreground">{row.owner} · {row.created}{row.module && ' · ' + row.module}</p>}
                <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-secondary-foreground">
                  <span className="inline-flex items-center gap-1.5"><Channel aria-hidden className="size-4" />{row.channel ? t(row.channel) : w('both')}</span>
                  <span className="inline-flex items-center gap-1.5"><ListTree aria-hidden className="size-4" />{w('steps')} · {row.steps.length}</span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border pt-2 text-sm font-medium">
                  {row.status !== 'revoked' && <Link className="inline-flex min-h-control-small items-center gap-1.5 text-link hover:underline" href={entry+'&panel=practice'}>
                    <FileCheck2 aria-hidden className="size-4 shrink-0" />{s('preview')}
                  </Link>}
                  <Link href={entry} className="ms-auto inline-flex min-h-control-small items-center gap-1 text-link hover:underline">
                    {row.revision ? w('open') : w('useTemplate')}<ChevronRight aria-hidden className="size-4" />
                  </Link>
                </div>
              </Card>
            </li>
          );
        })}
      </ul>
      {last > 1 && <div className="flex items-center justify-center gap-3">
        {page>1 && <Link className={buttonVariants({variant:'secondary'})} href={pageUrl(page-1)}>{t('previous')}</Link>}
        {page} / {last}
        {page<last && <Link className={buttonVariants({variant:'secondary'})} href={pageUrl(page+1)}>{t('next')}</Link>}
      </div>}
    </>
  );
}
