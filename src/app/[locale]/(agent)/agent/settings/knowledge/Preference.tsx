'use client';

import { Globe, Link2, RotateCcw, Camera, Gauge, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { LOCALES } from '@/i18n/locales';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Checkbox } from '@/ui/components/checkbox';
import { FindInView } from '@/ui/components/FindInView';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { type KnowledgeUpdate, type SaveResult, saveKnowledgeAction } from './actions';
import { phraseStats } from './view';

type Labels = typeof import('../../../../../../../messages/ru.json').agent.settings.knowledge;
type Props = {
  initial: KnowledgeUpdate;
  labels: Labels;
  reauth: string;
  max: { count: number; length: number };
};

const icons = { links: Link2, limit: Gauge, authoring: Sparkles, version: Camera, phrases: Globe };

export function Preference({ initial, labels: k, max, reauth }: Props) {
  const [saved, setSaved] = useState(initial);
  const [value, setValue] = useState(initial);
  const [result, setResult] = useState<SaveResult | null>(null);
  const [busy, setBusy] = useState(false);
  const ui = k.desk;
  const Icon = icons[initial.kind];
  const texts = {
    links: { title: ui.links, save: k.save, saved: k.saved, invalid: k.errors.invalid_input },
    version: k.productVersion, limit: k.aiLimit, authoring: k.aiAuthoring, phrases: k.popularQueries,
  }[initial.kind];
  const dirty = JSON.stringify(value) !== JSON.stringify(saved);
  const failed = result && !result.ok ? result : null;
  const invalid = failed?.reason === 'domain' || failed?.reason === 'invalid_input';
  const error = failed?.reason === 'domain' ? k.errors.domain.replace('{value}', () => failed.invalid ?? '')
    : failed?.reason === 'invalid_input' ? ('invalid' in texts ? texts.invalid : ui.problem)
    : failed?.reason === 'stale_session' ? k.errors.stale_session : failed?.reason === 'forbidden' ? k.errors.forbidden : ui.problem;

  function edit(next: KnowledgeUpdate) {
    setValue(next);
    setResult(null);
  }

  async function submit() {
    setBusy(true);
    setResult(null);
    try {
      const response = await saveKnowledgeAction(value);
      if (response.ok) {
        setSaved(response.value);
        setValue(response.value);
      }
      setResult(response);
    } catch {
      setResult({ ok: false, reason: 'problem' });
    } finally {
      setBusy(false);
    }
  }

  const field = saved.kind;
  const notice = 'result-' + field;
  const description = 'hint-' + field;
  const described = description + (invalid ? ' ' + notice : '');
  const stats = value.kind === 'phrases' ? LOCALES.map(lang => phraseStats(value[lang], max.count, max.length)) : [];
  return (
    <Card id={field} className="flex min-w-0 scroll-mt-header flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Icon className="size-5 text-link" aria-hidden />
        <h3 className="text-base font-semibold">{texts.title}</h3>
        {dirty ? <StatusLabel tone="orange">{ui.dirty}</StatusLabel> :
          saved.kind === 'links' ? <StatusLabel tone={saved.domains ? 'teal' : 'gray'}>{saved.domains ? ui.domains + ' ' + saved.domains.split('\n').length : ui.local}</StatusLabel> :
          saved.kind === 'authoring' ? <StatusLabel tone={saved.enabled ? 'green' : 'gray'}>{saved.enabled ? ui.enabled : ui.disabled}</StatusLabel> :
          saved.kind === 'version' ? <StatusLabel tone={saved.version ? 'blue' : 'gray'}>{saved.version || ui.none}</StatusLabel> :
          saved.kind === 'limit' && <StatusLabel tone={Number(saved.limit) ? 'blue' : 'gray'}>{ui.daily} {saved.limit}</StatusLabel>}
      </div>
      <form action={submit} onReset={event => event.preventDefault()} aria-busy={busy}
        className="flex min-w-0 flex-1 flex-col gap-3 text-sm" data-testid={field === 'phrases' ? 'popular-queries-form' : undefined}>
        {value.kind === 'links' && <>
          <p className="text-secondary-foreground">{k.intro}</p>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2">
            <Label htmlFor="allowed-domains">{k.label}</Label>
            <div className="min-w-0 max-w-full"><FindInView key={saved.kind === 'links' ? saved.domains : ''} editor="allowed-domains" /></div>
          </div>
          <Textarea id="allowed-domains" name="domains" rows={3} maxLength={10000} spellCheck={false} readOnly={busy}
            value={value.domains} onChange={e => edit({ ...value, domains: e.target.value })} className="field-sizing-fixed font-mono text-sm"
            aria-invalid={invalid} aria-describedby={described} />
          <p id={description} className="text-xs text-secondary-foreground">{k.hint}</p>
          {!value.domains.trim() && <p className="text-sm text-label-orange-fg">{k.empty}</p>}
        </>}
        {value.kind === 'limit' && <>
          <p id={description} className="text-secondary-foreground">{k.aiLimit.intro}</p>
          <Label htmlFor="ai-limit">{k.aiLimit.label}</Label>
          <Input id="ai-limit" name="limit" type="number" required min={0} max={10000} step={1} readOnly={busy}
            value={value.limit} onChange={e => edit({ ...value, limit: e.target.value })} aria-invalid={invalid} aria-describedby={described} />
        </>}
        {value.kind === 'version' && <>
          <p id={description} className="text-secondary-foreground">{k.productVersion.intro}</p>
          <Label htmlFor="product-version">{k.productVersion.label}</Label>
          <Input id="product-version" name="version" maxLength={12} inputMode="decimal" autoComplete="off" readOnly={busy}
            value={value.version} onChange={e => edit({ ...value, version: e.target.value })}
            aria-invalid={invalid} aria-describedby={described + ' product-version-hint'} />
          <p id="product-version-hint" className="text-xs text-secondary-foreground">{k.productVersion.hint}</p>
        </>}
        {value.kind === 'authoring' && <>
          <p id={description} className="text-secondary-foreground">{k.aiAuthoring.intro}</p>
          <label className="flex min-h-control items-start gap-2 rounded-control bg-card-soft p-3 font-medium">
            <Checkbox name="enabled" checked={value.enabled} disabled={busy} onChange={e => edit({ ...value, enabled: e.target.checked })} aria-describedby={description} />
            {k.aiAuthoring.label}
          </label>
        </>}
        {value.kind === 'phrases' && <>
          <p id={description} className="text-secondary-foreground">{k.popularQueries.intro}</p>
          <div className="grid min-w-0 gap-3 laptop:grid-cols-3">
            {LOCALES.map((lang, index) => {
              const id = 'popular-queries-' + lang;
              const { count, error: line } = stats[index]!;
              return <div key={lang} className="flex min-w-0 flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <Label htmlFor={id}>{k.popularQueries.locales[lang]}</Label>
                  <span className="text-xs tabular-nums text-secondary-foreground">{count} / {max.count}</span>
                </div>
                <Textarea id={id} name={lang} lang={lang} rows={max.count} readOnly={busy} value={value[lang]}
                  onChange={e => edit({ ...value, [lang]: e.target.value })} aria-invalid={!!line}
                  className="field-sizing-fixed" aria-describedby={described + (line ? ' ' + id + '-line' : '')} />
                {!!line && <span id={id + '-line'} className="text-xs text-destructive-on-bg">{ui.line.replace('{line}', String(line))}</span>}
              </div>;
            })}
          </div>
        </>}
        {result && <FocusNotice trigger={result} className="scroll-mt-header">
          <Alert tone={result.ok ? 'success' : 'danger'} className="wrap-anywhere">
            <span id={notice}>{result.ok ? texts.saved : error}</span>
            {failed?.reason === 'stale_session' && <a className="ms-1 font-semibold underline" href={reauth}>{k.reauth}</a>}
          </Alert>
        </FocusNotice>}
        <div className="mt-auto flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
          {dirty && <Button variant="ghost" disabled={busy} className="me-auto" onClick={() => edit(saved)}>
            <RotateCcw aria-hidden className="size-4" />{ui.undo}
          </Button>}
          <SubmitButton className="max-tablet:grow" disabled={!dirty || busy || stats.some(stat => stat.error)}>{texts.save}</SubmitButton>
        </div>
      </form>
    </Card>
  );
}
