import type { Flow } from '@/modules/hdr/api/contact-scripts';
import type { StatusTone } from '@/ui/components/StatusLabel';

export const libraryRoot = '/agent/contacts?view=library';
export const scriptTones = {
  template: 'gray', draft: 'blue', review: 'orange', published: 'green', archived: 'purple', revoked: 'danger',
} as const satisfies Record<string, StatusTone>;

export function scriptState(status: string, reviewed: boolean) {
  return status === 'draft' && reviewed ? 'review' : status;
}

export const libraryFields = ['find','categoryGoal','medium','state','own','sheet'] as const;
export type Search = Partial<Record<typeof libraryFields[number],string>>;
export function libraryParams(query: Search) {
  const params = new URLSearchParams({view:'library'});
  for (const name of libraryFields) {
    const value = query[name]?.trim().slice(0,120);
    if (value) params.set(name,value);
  }
  return params;
}

type Entry = {
  goal: string; title: string; owner: string; mine: boolean; revision:number;
  status: string; channel?: string; steps: Flow; module?: string;
};

export function matchesScript(entry: Entry, query: Search) {
  if (query.categoryGoal && query.categoryGoal !== entry.goal) return false;
  if (query.medium && entry.channel && entry.channel !== query.medium) return false;
  if (query.state && query.state !== entry.status) return false;
  if (query.own === '1' && !entry.mine) return false;
  const text = query.find?.trim().toLowerCase();
  if (!text) return true;
  if (/^\d+$/.test(text) && entry.revision === Number(text)) return true;
  return [entry.title,entry.owner,entry.module,...entry.steps.flatMap(s => [
    ...Object.values(s.prompt),...Object.values(s.purpose ?? {}),...Object.values(s.hint ?? {}),
  ])].some(value => value?.toLowerCase().includes(text));
}

export const languages = ['ru','uz','en'] as const;
export type Language = typeof languages[number];
export const results = ['callback','resolved','transfer','refused'];
export const textFields = ['prompt','purpose','hint'] as const;
type Issue = { index:number; code:string; lang?:Language; field?:typeof textFields[number] };

// Подсказка для перехода к полю в редакторе. Сохранение и публикацию всегда проверяет HDR.
export function stepProblem(steps: Flow): Issue | null {
  for (const [index, step] of steps.entries()) {
    for (const lang of languages) {
      for (const field of textFields) {
        if (!step[field]?.[lang]?.trim()) return { index, code:'translation', field, lang };
      }
    }
  }
  const seen = new Set<string>();
  const active = new Set<string>();
  function visit(index: number): Issue | null {
    const step = steps[index];
    if (seen.has(step.key)) return null;
    const targets = Object.values(step.routes);
    if (!targets.length) return {index,code:'empty'};
    active.add(step.key);
    for (const key of targets) {
      if (results.includes(key)) continue;
      if (active.has(key)) return {index,code:'cycle'};
      const target = steps.findIndex(row => row.key === key);
      if (target < 0) return {index,code:'missing'};
      const issue = visit(target);
      if (issue) return issue;
    }
    active.delete(step.key);
    seen.add(step.key);
    return null;
  }
  const first = steps.findIndex(s => s.key === 'start');
  if (first < 0) return {index:0,code:'missing'};
  const issue = visit(first);
  if (issue) return issue;
  const unreachable = steps.findIndex(s => !seen.has(s.key));
  return unreachable < 0 ? null : {index:unreachable,code:'unreachable'};
}

export function coverage(steps: Flow, paths: string[][]) {
  const covered = new Set<string>();
  const routes = steps.flatMap(s => Object.keys(s.routes).map(choice => ({key:s.key,choice})));
  for (const path of paths) {
    let key = 'start';
    const walked: string[] = [];
    for (const choice of path) {
      const step = steps.find(s => s.key === key);
      if (!step || !Object.hasOwn(step.routes,choice)) { key = ''; break; }
      walked.push(key + '.' + choice);
      key = step.routes[choice];
    }
    if (results.includes(key)) for (const part of walked) covered.add(part);
  }
  return {covered, count:routes.length, missing:routes.filter(r => !covered.has(r.key + '.' + r.choice))};
}
