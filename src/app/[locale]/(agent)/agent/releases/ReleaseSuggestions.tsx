'use client';

import { useEffect, useState } from 'react';
import type { Locale } from '@/i18n/locales';
import type { ReleaseItemInput } from '@/modules/hdk/api/release-input';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { requestReleaseItemsAction, releaseSuggestionAction } from './actions';
import type { ReleaseEditorLabels } from './ReleaseForm';

export type ReleaseSources = {
  ideas: { number: number; title: string }[];
  tasks: { taskId: string; ref: string; title: string }[];
};

export function ReleaseSuggestions({ sources, locale, labels, onItems }: {
  sources: ReleaseSources;
  locale: Locale;
  labels: ReleaseEditorLabels['ai'];
  onItems: (items: ReleaseItemInput[]) => void;
}) {
  const [ideaNumbers, setIdeas] = useState<number[]>([]);
  const [taskIds, setTasks] = useState<string[]>([]);
  const [jobId, setJobId] = useState('');
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [items, setItems] = useState<ReleaseItemInput[]>([]);
  const [target, setTarget] = useState(locale);
  const count = ideaNumbers.length + taskIds.length;
  useEffect(() => {
    if (!jobId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const result = await releaseSuggestionAction(jobId);
        if (!active) return;
        if (result.status === 'pending') { timer = setTimeout(poll, 2000); return; }
        setItems(result.items);
        setFailed(result.status === 'failed' || !result.items.length);
      } catch {
        if (active) setFailed(true);
      }
      if (active) { setJobId(''); setPending(false); }
    }
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [jobId]);

  async function generate() {
    setPending(true);
    setFailed(false);
    setItems([]);
    setTarget(locale);
    try {
      const result = await requestReleaseItemsAction({ locale, ideaNumbers, taskIds });
      if (result.ok) { setJobId(result.jobId); return; }
    } catch { /* Сотрудник может продолжить редактирование вручную. */ }
    setFailed(true);
    setPending(false);
  }

  return (
    <details className="rounded-control border border-border p-3">
      <summary className="cursor-pointer font-semibold">{labels.title}</summary>
      <div className="mt-3 flex flex-col gap-3">
        <p className="text-sm text-secondary-foreground">{labels.hint}</p>
        <fieldset disabled={pending} className="flex flex-col gap-2">
          <legend className="font-medium">{labels.ideas}</legend>
          {!sources.ideas.length && <p>{labels.noIdeas}</p>}
          {sources.ideas.map((i) => <label className="flex gap-2 text-sm" key={i.number}><input type="checkbox" checked={ideaNumbers.includes(i.number)}
            disabled={count >= 25 && !ideaNumbers.includes(i.number)} onChange={(e) => setIdeas(e.target.checked ? [...ideaNumbers,i.number] : ideaNumbers.filter((n) => n !== i.number))} />I-{i.number} {i.title}</label>)}
        </fieldset>
        <fieldset disabled={pending} className="flex flex-col gap-2">
          <legend className="font-medium">{labels.tasks}</legend>
          {!sources.tasks.length && <p>{labels.noTasks}</p>}
          {sources.tasks.map((task) => <label className="flex gap-2 text-sm" key={task.taskId}><input type="checkbox" checked={taskIds.includes(task.taskId)}
            disabled={count >= 25 && !taskIds.includes(task.taskId)} onChange={(e) => setTasks(e.target.checked ? [...taskIds,task.taskId] : taskIds.filter((id) => id !== task.taskId))} />{task.ref} {task.title}</label>)}
        </fieldset>
        <Button type="button" variant="secondary" className="self-start" disabled={!count || pending} onClick={generate}>{labels.generate} ({locale.toUpperCase()})</Button>
        {pending && <p role="status">{labels.wait}</p>}
        {failed && <Alert tone="danger">{labels.failed}</Alert>}
        {items.length > 0 && <>
          <ul className="list-inside list-disc">{items.map((i, index) => <li key={index}>{i.texts[target]}</li>)}</ul>
          <Button type="button" variant="secondary" className="self-start" onClick={() => { onItems(items); setItems([]); }}>{labels.use}</Button>
        </>}
      </div>
    </details>
  );
}
