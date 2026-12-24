'use client';

import { useState, useTransition } from 'react';
import { Alert } from '@/ui/components/alert';
import { useEditorDraft } from '@/ui/components/editor-draft';
import { EditorDraftNotice, type EditorDraftLabels } from '@/ui/components/editor-draft-notice';

import { Eye, ListOrdered, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { Checkbox } from '@/ui/components/checkbox';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SectionTitle } from '@/ui/components/typography';
import { BASE, macroQuery, previewStep, type MacroFilters } from './directory';
import { Card } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { ActionRows, type ActionRowsLabels, type ActionRowsOptions, RowIssues } from '../rules/ActionRows';
import { type ActionDraft, actionsPayload, type IssueCode, issuesAt } from '../rules/rule-draft';
import { type MacroFormState, saveMacroAction } from './actions';
import { Button } from '@/ui/components/button';

// Редактор макроса (FR-AG-15, UX-A-16): название и действия из того же набора, что у правил автоматизации. Строки
// действий общие с редактором правила (ActionRows). Макрос уходит на сервер одной строкой JSON; проверяет его только
// сервер, отказ возвращается с путём до строки. Тексты приходят свойствами.

export type MacroDraft = { macroId?: string; name: string; isEnabled: boolean; actions: ActionDraft[] };

export type MacroEditorLabels = ActionRowsLabels & {
  ui: Record<'title' | 'settings' | 'name' | 'preview' | 'empty' | 'hint' | 'confirm' | 'close' | 'transfer' | 'reply' | 'internal' | 'off' | 'up' | 'down'
    | 'limit' | 'missing' | 'hours' | 'undo' | 'back' | 'copied' | 'dirty' | 'disabledTemplate' | 'noOptions' | 'quick' | 'summary', string>;
  on: string;
  off: string;
  disabledTemplates: string[];
  max: number;
  name: string;
  nameHint: string;
  actionsTitle: string;
  actionsHint: string;
  enabled: string;
  save: string;
  reauth: string;
  draft: EditorDraftLabels;
  issues: Record<IssueCode | 'name' | 'actions', string>;
};

export function MacroEditor({ initial, options, labels, reauthHref, draftKey, filters, copying }: { filters: MacroFilters; copying?: boolean; initial: MacroDraft; options: ActionRowsOptions; labels: MacroEditorLabels; reauthHref: string; draftKey: string }) {
  const [draft, setDraft] = useState<MacroDraft>(initial);
  // Несохранённая правка: предупреждение при уходе и копия на устройстве (HDW1, У3).
  const unsaved = useEditorDraft(draftKey, draft, initial);
  const [feedback, setFeedback] = useState<MacroFormState>({});
  const [saving, startSave] = useTransition();
  const issues = feedback.issues ?? [];
  const nameIssues = issuesAt(issues, 'name');
  // Отказ списка действий целиком: ни одного действия или больше десяти.
  const listIssue = issues.some((issue) => issue.path === 'actions');
  const save = () =>
    startSave(async () => {
      // Успех уводит на страницу макроса; сюда возвращается только отказ, и тогда черновик на устройстве пишется снова.
      unsaved.clear();
      const result = await saveMacroAction(JSON.stringify({ ...(draft.macroId ? { macroId: draft.macroId } : {}), name: draft.name, isEnabled: draft.isEnabled, actions: actionsPayload(draft.actions) }), filters);
      if (result.error || result.issues) unsaved.keep();
      setFeedback(result);
    });
  const { ui, max } = labels;
  const steps = draft.actions.map(row => ({ ...row, ...previewStep(row, options) }));
  const transfers = draft.actions.some(row => row.action === 'set_queue');
  const closes = draft.actions.some(row => row.action === 'set_status' && row.value === 'closed');
  const templates = draft.actions.filter(row => row.action === 'reply_template');
  const change = (patch: Partial<MacroDraft>) => {
    setDraft(current => ({ ...current, ...patch }));
    if (feedback.issues) setFeedback({});
  };

  return (
    <form data-macro-editor="" className="@container flex min-w-0 flex-col gap-3"
      onSubmit={event => {
        event.preventDefault();
        if (!saving) save();
      }}>
      {unsaved.pending && (
        <EditorDraftNotice savedOn={unsaved.pending.savedOn} labels={labels.draft}
          onRestore={() => {
            const value = unsaved.restore();
            if (value) setDraft(value);
            setFeedback({});
          }}
          onDiscard={unsaved.discard} />
      )}
      {copying && !draft.isEnabled && <Alert tone="info">{ui.copied}</Alert>}
      {feedback.error && <FocusNotice trigger={feedback}>
        <Alert tone="danger">
          {feedback.error}
          {feedback.reauth && <a href={reauthHref} className="ms-2 font-semibold underline">{labels.reauth}</a>}
          {listIssue && <> {labels.issues.actions}</>}
        </Alert>
      </FocusNotice>}
      <fieldset disabled={saving} className="grid min-w-0 gap-3">
        <Card className="grid min-w-0 gap-2 p-3 tablet:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionTitle className="flex items-center gap-2">
              <SlidersHorizontal className="size-4 text-link" aria-hidden />{ui.settings}
            </SectionTitle>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex min-h-control-small cursor-pointer items-center gap-2 text-sm">
                <Checkbox checked={draft.isEnabled} onChange={event => change({ isEnabled: event.target.checked })} />{labels.enabled}
              </label>
              <StatusLabel tone={draft.isEnabled ? 'green' : 'gray'}>{draft.isEnabled ? labels.on : labels.off}</StatusLabel>
            </div>
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <Label htmlFor="macro-name" data-required="">{labels.name}</Label>
              <span className="text-caption text-secondary-foreground tabular-nums">{draft.name.length} / {options.nameMax}</span>
            </div>
            <Input id="macro-name" value={draft.name} maxLength={options.nameMax} placeholder={ui.name} aria-required
              aria-invalid={nameIssues.length > 0 || undefined}
              aria-describedby={nameIssues.length > 0 ? 'macro-name-hint macro-name-error' : 'macro-name-hint'}
              onChange={event => change({ name: event.target.value })} />
            <p id="macro-name-hint" className="text-caption text-secondary-foreground">{labels.nameHint}</p>
            <RowIssues id="macro-name-error" codes={nameIssues} labels={labels} fallback="name" />
          </div>
        </Card>
        <div className="grid min-w-0 items-start gap-3 @4xl:grid-cols-3">
          <Card className="@container/steps min-w-0 p-3 tablet:p-4 @4xl:col-span-2">
            <section aria-labelledby="macro-actions" className="flex min-w-0 flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <SectionTitle id="macro-actions" className="flex items-center gap-2">
                  <ListOrdered className="size-5 text-link" aria-hidden />{labels.actionsTitle}
                </SectionTitle>
                <span className="text-sm font-semibold text-link tabular-nums">{steps.length} / {max}</span>
              </div>
              <ActionRows rows={draft.actions} options={options} labels={labels} issues={issues}
                sequence={{ up: ui.up, down: ui.down, quick: ui.quick, noOptions: ui.noOptions, limit: ui.limit, max }}
                onChange={actions => change({ actions })} />
            </section>
          </Card>
          <Card className="grid min-w-0 gap-3 p-3 tablet:p-4 @4xl:sticky @4xl:top-20">
            <SectionTitle className="flex items-center gap-2"><Eye aria-hidden className="size-5 text-link" />{ui.preview}</SectionTitle>
            <div className="min-w-0 space-y-2 rounded-control bg-card-soft p-3 text-sm wrap-anywhere" data-macro-preview="">
              <p className="font-semibold">{draft.name.trim() || ui.title}</p>
              {steps.length === 0 ? <p className="text-secondary-foreground">{ui.empty}</p> : (
                <ol className="grid min-w-0 gap-2" aria-label={ui.summary}>
                  {steps.map((step, index) => (
                    <li key={step.key} className="flex min-w-0 items-start gap-2">
                      <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-chip bg-selected text-caption font-semibold text-selected-foreground">{index + 1}</span>
                      <div className="min-w-0">
                        <p className="text-caption text-secondary-foreground">{step.title || labels.unknown}</p>
                        {step.ready ? <p className="line-clamp-2 font-medium">{step.value}{step.action === 'snooze' && ' ' + ui.hours}</p>
                          : <p className="text-label-orange-fg">{step.value || ui.missing}</p>}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
            {!draft.isEnabled && <p className="text-sm text-secondary-foreground">{ui.off}</p>}
            {(transfers || closes) && <p data-macro-warning="" className="rounded-control bg-label-orange-bg p-2 text-sm text-label-orange-fg">{transfers && closes ? ui.confirm : transfers ? ui.transfer : ui.close}</p>}
            {templates.some(row => labels.disabledTemplates.includes(row.value)) &&
              <p className="text-sm font-semibold text-destructive-on-bg">{ui.disabledTemplate}</p>}
            {templates.length > 0 && <p className="rounded-control bg-selected p-2 text-sm text-selected-foreground">{ui.reply}</p>}
            {draft.actions.some(row => row.action === 'add_note') && <p className="text-sm text-label-teal-fg">{ui.internal}</p>}
            <p className="text-caption text-secondary-foreground">{ui.hint}</p>
          </Card>
        </div>
        <Card className="flex flex-wrap items-center gap-2 p-3">
          {/* submit-plain: состояние перехода защищает от повторного сохранения */}
          <Button type="submit" disabled={saving}>{labels.save}</Button>
          {unsaved.dirty && <>
            <Button variant="ghost" className="h-auto min-h-control max-w-full whitespace-normal" onClick={() => {
              unsaved.discard();
              setDraft(initial);
              setFeedback({});
            }}><RotateCcw className="size-4" aria-hidden />{ui.undo}</Button>
            <span className="text-caption text-secondary-foreground">{ui.dirty}</span>
          </>}
          <Link href={BASE + macroQuery(filters)} className="ms-auto inline-flex min-h-control items-center px-2 text-sm text-link hover:underline">{ui.back}</Link>
        </Card>
      </fieldset>
    </form>
  );
}
