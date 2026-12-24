'use client';

import { Plus, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Checkbox } from '@/ui/components/checkbox';
import { FindInView } from '@/ui/components/FindInView';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Label } from '@/ui/components/label';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { type EditorResult, saveSearchSettingAction } from './actions';
import type { Editor, Labels } from './SearchSettings';
import { changeCount, editorRange, insertSample } from './view';

type Props = { editor: Editor; labels: Labels; reauthHref: string; enabled: boolean; onSaved: () => void };

export function RuleEditor({ editor, labels, reauthHref, enabled, onSaved }: Props) {
  const { ui } = labels;
  const [saved, setSaved] = useState(editor.initial);
  const [text, setText] = useState(saved);
  const [clear, setClear] = useState(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<EditorResult | null>(null);
  const [revision, setRevision] = useState(0);
  const field = useRef<HTMLTextAreaElement>(null);
  const id = 'search-' + editor.kind;
  const count = changeCount(text);
  const dirty = text !== saved;
  const clearing = dirty && !count;
  const over = count > editor.limit;
  const line = result?.status === 'line' ? result.line : null;
  const checked = result?.status === 'checked';

  useEffect(() => {
    const node = field.current;
    if (!node || result?.status !== 'line') return;
    const range = editorRange(node.value, result.line);
    node.focus({ preventScroll: true });
    node.setSelectionRange(range.start, range.end);
    node.scrollIntoView({ block: 'center' });
  }, [result]);

  function edit(value: string) {
    setText(value);
    setClear(false);
    setResult(null);
  }

  function replace(value: string) {
    edit(value);
    setRevision(value => value + 1);
    field.current?.focus();
  }

  async function submit(data: FormData) {
    setPending(true);
    setResult(null);
    try {
      const response = await saveSearchSettingAction(data);
      if (response.status === 'saved') {
        setSaved(response.text);
        setText(response.text);
        setClear(false);
        setRevision(value => value + 1);
        onSaved();
      }
      setResult(response);
    } catch {
      setResult({ status: 'problem' });
    } finally {
      setPending(false);
    }
  }

  return (
    <Card id={editor.kind} className="@container min-w-0 scroll-mt-header p-4">
      <form action={submit} onReset={event => event.preventDefault()} aria-busy={pending} className="flex min-w-0 flex-col gap-3">
        <input type="hidden" name="kind" value={editor.kind} />
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold">{editor.title}</h2>
          {line || over ? <StatusLabel tone="danger">{over ? ui.tooMany : ui.invalid}</StatusLabel> :
            checked ? <StatusLabel tone="teal">{ui.valid}</StatusLabel> :
            dirty ? <StatusLabel tone="orange">{ui.draft}</StatusLabel> :
            <StatusLabel tone={count ? 'green' : 'gray'}>{count ? ui.saved : ui.empty}</StatusLabel>}
          <span className={'ms-auto text-xs font-medium tabular-nums ' + (over ? 'text-destructive-on-bg' : 'text-secondary-foreground')}>
            {ui.count} {count} / {editor.limit}
          </span>
        </div>
        <div className="grid min-w-0 gap-4 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2">
              <Label htmlFor={id}>{editor.label}</Label>
              <div className="min-w-0 max-w-full">
                <FindInView key={revision} editor={id} />
              </div>
            </div>
            {result?.status === 'line' && (
              <Alert tone="danger" className="mb-1">
                <span id={id + '-error'}>{labels.errors.line.replace('{section}', editor.title).replace('{line}', String(result.line))}</span>
              </Alert>
            )}
            <Textarea id={id} name="text" value={text} onChange={event => edit(event.target.value)} readOnly={pending}
              rows={5} maxLength={100000} spellCheck={false} autoComplete="off" ref={field}
              className="field-sizing-fixed max-h-chat-log scroll-mt-header font-mono text-sm leading-relaxed"
              aria-invalid={!!line || over} aria-describedby={id + '-hint ' + id + '-note' + (line ? ' ' + id + '-error' : '')} />
            <p id={id + '-note'} className="text-xs text-secondary-foreground">{ui.note}</p>
          </div>
          <div className="flex min-w-0 flex-col items-start gap-2 rounded-control bg-card-soft p-3 text-sm">
            <p id={id + '-hint'} className="text-secondary-foreground">{editor.intro}</p>
            <span className="text-xs font-semibold text-secondary-foreground">{ui.example}</span>
            <code className="w-full font-mono text-sm whitespace-pre-wrap wrap-anywhere">{editor.example}</code>
            <Button variant="secondary" size="small" disabled={pending || insertSample(text, editor.example).length > 100000}
              onClick={() => replace(insertSample(text, editor.example))}>
              <Plus aria-hidden className="size-4" />{ui.insert}
            </Button>
          </div>
        </div>
        {clearing && <label className="flex min-h-control items-center gap-2 text-sm font-medium text-destructive-on-bg">
          <Checkbox name="clear" checked={clear} disabled={pending} onChange={event => setClear(event.target.checked)} />{ui.clear}
        </label>}
        {result && result.status !== 'line' && (
          <FocusNotice trigger={result} className="scroll-mt-header">
            <Alert tone={checked || result.status === 'saved' ? 'success' : 'danger'}>
              {result.status === 'saved' ? <><span>{editor.saved}</span>{enabled && ' ' + ui.queued}</> :
                result.status === 'checked' ? ui.checked :
                result.status === 'clear' ? ui.clear :
                result.status === 'problem' ? ui.problem :
                labels.errors[result.status]}
              {result.status === 'stale_session' && <a className="ms-1 font-semibold underline" href={reauthHref}>{labels.reauth}</a>}
            </Alert>
          </FocusNotice>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
          {dirty && <Button variant="ghost" className="me-auto" disabled={pending} onClick={() => replace(saved)}>
            <RotateCcw aria-hidden className="size-4" />{ui.restore}
          </Button>}
          <SubmitButton variant="secondary" name="intent" value="check" className="grow @md:grow-0" disabled={pending || !count}>{ui.check}</SubmitButton>
          <SubmitButton name="intent" value="save" className="grow @md:grow-0" disabled={pending || !dirty || over || (clearing && !clear)}>{editor.save}</SubmitButton>
        </div>
      </form>
    </Card>
  );
}
