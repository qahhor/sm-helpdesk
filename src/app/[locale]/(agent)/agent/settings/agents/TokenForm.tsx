'use client';

import { Eye, PenLine, RotateCcw, Search } from 'lucide-react';
import { useActionState, useEffect, useRef, useState } from 'react';
import { revealError } from '@/ui/components/FormError';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Checkbox } from '@/ui/components/checkbox';
import { FormField } from '@/ui/components/form-field';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { issueTokenAction, type TokenFormState, type TokenFormValues, updateTokenAction } from './actions';
import { matchesTool, type Selection } from './directory';
import { IssuedToken, type IssuedTokenLabels } from './IssuedToken';

export type ToolOption = { value: string; label: string };
export type TokenFormLabels = Record<
  'name' | 'nameHint' | 'readTools' | 'writeTools' | 'toolsHint' | 'allowedIps' | 'allowedIpsHint' |
  'expiresAt' | 'expiresAtHint' | 'dailyLimit' | 'dailyLimitHint' | 'submit' | 'reauth' | 'confirmMixed' |
  'permissions' | 'readHint' | 'writeHint' | 'toolSearch' | 'selected' | 'reset' | 'none' | 'noTools' | 'limits' | 'restore',
  string
> & { issued: IssuedTokenLabels };

type Props = {
  tokenId?: string;
  defaults: TokenFormValues;
  readTools: ToolOption[];
  writeTools: ToolOption[];
  labels: TokenFormLabels;
  reauthHref: string;
  tokenHref: string;
  minDate: string;
  maxDate: string;
  selection: Selection;
};
const START: TokenFormState = {};

export function TokenForm(props: Props) {
  const [revision, setRevision] = useState(0);
  return <Editor key={revision} {...props} restore={() => setRevision(value => value + 1)} />;
}

function Editor({ tokenId, defaults, labels, readTools, writeTools, reauthHref, tokenHref, minDate, maxDate, selection, restore }: Props & { restore: () => void }) {
  const [state, action, pending] = useActionState(tokenId ? updateTokenAction : issueTokenAction, START);
  const values = state.values ?? defaults;
  const [tools, setTools] = useState(values.tools);
  const [query, setQuery] = useState('');
  const [onlySelected, setOnlySelected] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.error) revealError(errorRef.current);
  }, [state]);
  if (state.issued) return <IssuedToken value={state.issued.value} href={tokenHref + '/' + state.issued.tokenId} labels={labels.issued} />;

  const groups = [
    { title: labels.readTools, hint: labels.readHint, options: readTools, icon: Eye, tone: 'blue' },
    { title: labels.writeTools, hint: labels.writeHint, options: writeTools, icon: PenLine, tone: 'purple' },
  ] as const;
  const selected = (item: ToolOption) => tools.includes(item.value);
  const visible = (item: ToolOption) => (!onlySelected || selected(item)) && matchesTool(item, query);
  const resetFilter = () => { setQuery(''); setOnlySelected(false); };
  // После смены набора прав прежнее подтверждение больше не применимо. Решение принимает сервер.
  const confirm = state.confirm && values.tools.length === tools.length && values.tools.every(tool => tools.includes(tool));

  return (
    // React сбрасывает DOM и при возврате ошибки серверного действия. Сбрасываем форму только по явной отмене.
    <form action={action} onReset={event => event.preventDefault()} className="flex min-w-0 flex-col gap-5 [&_input]:scroll-mb-action-bar [&_textarea]:scroll-mb-action-bar">
      {tokenId && <input type="hidden" name="tokenId" value={tokenId} />}
      <input type="hidden" name="find" value={selection.find} />
      <input type="hidden" name="view" value={selection.view} />
      {state.error && (!state.confirm || confirm) && (
        <div ref={errorRef} tabIndex={-1} data-testid="token-form-error" className="scroll-mt-header rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Alert tone={confirm ? 'info' : 'danger'}>
            {state.error}
            {state.reauth && <a href={reauthHref} className="ms-1 font-semibold underline">{labels.reauth}</a>}
            {confirm && (
              <label className="mt-2 flex min-h-control items-start gap-3 text-sm">
                <Checkbox name="confirmMixed" required className="mt-0.5" />
                <span>{labels.confirmMixed}</span>
              </label>
            )}
          </Alert>
        </div>
      )}
      {!tokenId && <FormField name="name" label={labels.name} hint={labels.nameHint} defaultValue={values.name} maxLength={80} autoComplete="off" required />}
      <section aria-labelledby="permissions-heading" className="flex min-w-0 flex-col gap-3">
        <div>
          <h3 id="permissions-heading" className="text-base font-semibold">{labels.permissions}</h3>
          <p className="mt-1 text-sm text-secondary-foreground">{labels.toolsHint}</p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <div className="relative min-w-0 flex-1 basis-60">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-meta-icon -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input type="search" data-tool-search="" className="ps-10" aria-label={labels.toolSearch} placeholder={labels.toolSearch}
              value={query} maxLength={100} autoComplete="off" onChange={event => setQuery(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />
          </div>
          <label className="flex min-h-control items-center gap-2 text-sm">
            <Checkbox checked={onlySelected} onChange={event => setOnlySelected(event.target.checked)} />
            {labels.selected} ({tools.length})
          </label>
          {(query || onlySelected) && <Button variant="ghost" onClick={resetFilter}>{labels.reset}</Button>}
        </div>
        {!groups.some(group => group.options.some(visible)) && <p className="text-sm text-secondary-foreground" role="status">{labels.noTools}</p>}
        <div className="grid min-w-0 items-start gap-4 @2xl:grid-cols-2">
          {groups.map(({ title, hint, options, icon: Icon, tone }) => (
            <fieldset key={tone} className={options.some(visible) ? 'min-w-0' : 'hidden'}>
              <legend className="mb-1">
                <StatusLabel tone={tone}><Icon className="me-1.5 size-meta-icon" aria-hidden />{title} · {options.filter(selected).length} / {options.length}</StatusLabel>
              </legend>
              <p className="mb-2 text-sm text-secondary-foreground">{hint}</p>
              <div className="flex flex-col gap-1">
                {/* Скрытые флажки остаются в форме, чтобы поиск не снимал права. */}
                {options.map(item => (
                  <label key={item.value} className={visible(item)
                    ? 'flex min-h-control cursor-pointer items-start gap-2 rounded-control px-2 py-1.5 text-sm hover:bg-accent has-checked:bg-selected has-checked:text-selected-foreground'
                    : 'hidden'}>
                    <Checkbox name="tools" value={item.value} checked={selected(item)} className="mt-0.5"
                      onChange={event => setTools(event.target.checked ? [...tools, item.value] : tools.filter(value => value !== item.value))} />
                    <span className="flex min-w-0 flex-col wrap-anywhere">
                      <span className="font-medium">{item.label}</span>
                      <code className="font-mono text-xs text-secondary-foreground">{item.value}</code>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
      </section>
      <section aria-labelledby="limits-heading" className="flex min-w-0 flex-col gap-3 border-t border-border pt-4">
        <h3 id="limits-heading" className="text-base font-semibold">{labels.limits}</h3>
        <div className="grid min-w-0 gap-4 @2xl:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor="agent-ips">{labels.allowedIps}</Label>
            <Textarea id="agent-ips" name="allowedIps" defaultValue={values.allowedIps} aria-describedby="agent-ips-hint"
              className="font-mono" spellCheck={false} autoComplete="off" maxLength={4000} required />
            <p id="agent-ips-hint" className="text-sm text-muted-foreground">{labels.allowedIpsHint}</p>
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <FormField name="expiresAt" type="date" min={minDate} max={maxDate} label={labels.expiresAt} hint={labels.expiresAtHint} defaultValue={values.expiresAt} required />
            <FormField name="dailyLimit" type="number" inputMode="numeric" min={1} max={10000} step={1} label={labels.dailyLimit} hint={labels.dailyLimitHint} defaultValue={values.dailyLimit} required />
          </div>
        </div>
      </section>
      <div className="sticky bottom-0 z-sticky -mb-4 flex flex-wrap items-center gap-2 border-t border-border bg-card py-2">
        <div className="me-auto flex basis-full flex-wrap gap-2 text-xs @sm:text-sm @xl:basis-auto" aria-live="polite" data-tool-summary="">
          {tools.length ? groups.map(group => <StatusLabel key={group.tone} tone={group.tone}>{group.title} · {group.options.filter(selected).length}</StatusLabel>) : labels.none}
        </div>
        <Button variant="ghost" disabled={pending} onClick={restore} title={labels.restore} aria-label={labels.restore} className="px-3">
          <RotateCcw aria-hidden className="size-meta-icon" /><span className="hidden @md:inline">{labels.restore}</span>
        </Button>
        <SubmitButton className="grow @md:grow-0" disabled={pending || !tools.length}>{labels.submit}</SubmitButton>
      </div>
    </form>
  );
}
