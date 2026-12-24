'use client';

import { BookOpen, ChevronDown, Database, Languages, Pin, RefreshCw } from 'lucide-react';
import { useState, useTransition } from 'react';
import type { SearchCollection, SearchIndexSnapshot } from '@/modules/hdc/api';
import type { SearchSettingKind } from '@/modules/hdk/api/search-settings';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { indexAction, refreshIndexAction } from './actions';
import { RuleEditor } from './RuleEditor';
import { indexStatus, tones } from './view';

export type Labels = Pick<typeof import('../../../../../../../messages/ru.json').agent.settings.search, 'ui' | 'states' | 'jobs' | 'errors' | 'reauth'>;
export type Editor = {
  kind: SearchSettingKind; initial: string; limit: number; title: string; label: string;
  intro: string; example: string; save: string; saved: string;
};
type Props = {
  initial: SearchIndexSnapshot;
  labels: Labels;
  reauthHref: string;
  collections: { value: SearchCollection; label: string }[];
  editors: Editor[];
};

const providerNames = { postgres: 'PostgreSQL', typesense: 'Typesense', stub: 'Stub' };
const jobTones = { created: 'blue', retry: 'orange', active: 'blue', completed: 'green', failed: 'danger', cancelled: 'gray' } as const;
const icons = { synonyms: BookOpen, stems: Languages, curation: Pin };

export function SearchSettings({ initial, labels, reauthHref, collections, editors }: Props) {
  const { ui } = labels;
  const [snapshot, setSnapshot] = useState(initial);
  const [refreshing, startRefresh] = useTransition();
  const [updated, setUpdated] = useState(false);
  const [feedback, setFeedback] = useState<Awaited<ReturnType<typeof indexAction>> | null>(null);
  const [selected, setSelected] = useState<SearchCollection>('solutions');
  const { provider, queue, rebuild } = snapshot;
  const status = indexStatus(provider, queue);
  const enabled = provider === 'typesense';
  const busy = rebuild && ['created', 'active', 'retry'].includes(rebuild.state);
  const collectionLabel = (name: SearchCollection) => collections.find(item => item.value === name)?.label;
  const reload = async () => {
    try {
      setSnapshot(await refreshIndexAction());
      return true;
    } catch {
      setSnapshot(current => ({ ...current, queue: null, rebuild: null }));
      return false;
    }
  };
  function refresh() {
    setUpdated(false);
    setFeedback(null);
    startRefresh(async () => setUpdated(await reload()));
  }
  async function submit(data: FormData) {
    setUpdated(false);
    setFeedback(null);
    try {
      setFeedback(await indexAction(data));
    } catch {
      setFeedback({ ok: false, error: 'failure' });
    }
    await reload();
  }
  return (
    <>
      <Card className="@container flex min-w-0 flex-col gap-3 p-4" data-index-panel="">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-control bg-selected p-2 text-selected-foreground"><Database className="size-5" aria-hidden /></span>
          <h2 className="text-base font-semibold">{ui.overview}</h2>
          <span data-search-provider="" className="text-sm font-medium text-secondary-foreground">{providerNames[provider]}</span>
          <span data-index-status=""><StatusLabel tone={tones[status]} className="whitespace-normal">{labels.states[status]}</StatusLabel></span>
          <Button variant="secondary" disabled={refreshing} aria-busy={refreshing} onClick={refresh} className="w-full @xl:ms-auto @xl:w-auto">
            <RefreshCw className={refreshing ? 'size-4 motion-safe:animate-spin' : 'size-4'} aria-hidden />{ui.refresh}
          </Button>
        </div>
        <p className="text-sm text-secondary-foreground">{provider === 'postgres' ? ui.off : enabled ? ui.on : ui.stub}</p>
        {enabled && queue && (
          <dl className="grid grid-cols-2 gap-3 rounded-control bg-card-soft p-3 text-sm @2xl:grid-cols-4">
            <div><dt className="text-xs text-secondary-foreground">{ui.queue}</dt><dd className="mt-1 font-semibold tabular-nums">{queue.pending}</dd></div>
            <div><dt className="text-xs text-secondary-foreground">{ui.delay}</dt><dd className="mt-1 font-semibold tabular-nums">{queue.lagSec} {ui.seconds}</dd></div>
            <div><dt className="text-xs text-secondary-foreground">{ui.failures}</dt><dd className={'mt-1 font-semibold tabular-nums ' + (queue.dropped ? 'text-destructive-on-bg' : '')}>{queue.dropped}</dd></div>
            <div>
              <dt className="text-xs text-secondary-foreground">{ui.rebuilds}</dt>
              <dd className="mt-1 flex flex-wrap items-center gap-1">
                {rebuild ? <>
                  <StatusLabel tone={jobTones[rebuild.state]}>{labels.jobs[rebuild.state]}</StatusLabel>
                  <span className="text-xs">{rebuild.collections.map(collectionLabel).join(', ')}</span>
                </> : ui.noJob}
              </dd>
            </div>
          </dl>
        )}
        {status === 'unknown' && <Alert tone="danger">{ui.unavailable}</Alert>}
        {status === 'failed' && <Alert tone="danger">{ui.failedHint}</Alert>}
        {updated && status !== 'unknown' && <span role="status" className="text-sm text-label-teal-fg">{ui.updated}</span>}
        {feedback && (
          <FocusNotice trigger={feedback} className="scroll-mt-header">
            <Alert tone={feedback.ok ? 'success' : 'danger'}>
              {feedback.ok ? (feedback.task === 'sync' ? ui.syncSent : ui.sent)
                : feedback.error === 'rate_limited' ? ui.rate
                : feedback.error === 'stale_session' ? <>{labels.errors.stale_session} <a href={reauthHref} className="font-semibold underline">{labels.reauth}</a></>
                : feedback.error === 'forbidden' ? labels.errors.forbidden : ui.operationError}
            </Alert>
          </FocusNotice>
        )}
        <details className="group border-t border-border pt-1" open={enabled}>
          <summary className="flex min-h-control cursor-pointer items-center gap-2 rounded-control text-sm font-semibold text-link focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronDown aria-hidden className="size-4 group-open:rotate-180" />{ui.manage}
          </summary>
          <div className="flex flex-col gap-3 pt-1 text-sm">
            {!enabled && <p className="text-secondary-foreground">{ui.disabled}</p>}
            <div className="grid items-end gap-4 @2xl:grid-cols-2">
              <form action={submit} className="flex min-w-0 flex-col items-start gap-2">
                <input type="hidden" name="task" value="sync" />
                <p className="text-secondary-foreground">{ui.syncHint}</p>
                <SubmitButton data-search-sync="" variant="secondary" disabled={!enabled || !queue || refreshing}>{ui.sync}</SubmitButton>
              </form>
              <div className="flex min-w-0 flex-col gap-2">
                <Label htmlFor="collection">{ui.collection}</Label>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Select id="collection" value={selected} disabled={!enabled || !queue || !!busy || refreshing}
                    className="min-w-0 flex-1 basis-36" onChange={event => setSelected(event.target.value as SearchCollection)}>
                    {collections.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </Select>
                  {enabled && queue && !busy && !refreshing ? (
                    <ConfirmDialog tone="primary" triggerVariant="secondary" action={submit} fields={{ task: 'reindex', collection: selected, confirm: 'yes' }}
                      labels={{ open: ui.rebuild, title: ui.rebuild + ' · ' + collectionLabel(selected), text: ui.warning, confirm: ui.confirm, cancel: ui.cancel, close: ui.close }} />
                  ) : <Button disabled variant="secondary">{ui.rebuild}</Button>}
                </div>
                {busy && <p className="text-secondary-foreground">{ui.busy}</p>}
              </div>
            </div>
          </div>
        </details>
      </Card>
      <nav className="flex flex-wrap items-center gap-1" aria-label={ui.sections}>
        {editors.map(editor => {
          const Icon = icons[editor.kind];
          return (
            <a key={editor.kind} href={'#' + editor.kind} className="inline-flex min-h-control items-center gap-2 rounded-control px-3 text-sm font-semibold text-link hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
              <Icon aria-hidden className="size-4" />{editor.title}
            </a>
          );
        })}
      </nav>
      {editors.map(editor => (
        <RuleEditor key={editor.kind} editor={editor} labels={labels} reauthHref={reauthHref} enabled={enabled}
          onSaved={() => { setUpdated(false); setFeedback(null); if (enabled) startRefresh(async () => { await reload(); }); }} />
      ))}
    </>
  );
}
