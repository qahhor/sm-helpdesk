'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { FileUp } from 'lucide-react';
import { Alert } from '@/ui/components/alert';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { controls, files, templates, type Labels } from './labels';

type Preview = {
  status: 'final' | 'preliminary';
  revision: number;
  digest: string;
  unchanged: boolean;
  restore?: number;
  rows: number;
  links: number;
  paidOpen: number;
  paidClose: number;
  unknown: number;
  linkedOpen: number;
  lost: number;
  renewal: { due: number; renewed: number; pending: number } | null;
  differences: string[];
};

export function MonthImport({ period, labels: t }: { period: string; labels: Labels }) {
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [hasRenewals, setHasRenewals] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const router = useRouter();
  function clear() {
    setPreview(undefined);
    setError('');
    setMessage('');
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const body = new FormData(form);
    const publish = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'publish';
    body.set('mode', publish ? 'publish' : 'preview');
    body.set('period', period);
    if (publish && preview) {
      body.set('digest', preview.digest);
      body.set('revision', String(preview.revision));
      if (preview.restore) body.set('restore', String(preview.restore));
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await fetch('/api/agent/care-month', { method: 'POST', body, cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        setPreview(undefined);
        setError(t[data.code as keyof Labels] || t.failed);
        return;
      }
      if (data.status === 'rejected') {
        setPreview(undefined);
        const { file, row, field } = data.error;
        setError(
          field === 'size'
            ? t.size
            : [t.rejected, file + '.csv', row ? t.row + ' ' + row : null, t.field + ' ' + field]
                .filter(Boolean)
                .join(' · '),
        );
        return;
      }
      if (publish) {
        setPreview(undefined);
        form.reset();
        setHasRenewals(false);
        setMessage(
          (data.restored ? t.restored : data.unchanged ? t.unchanged : t.published) +
            ' · ' +
            t.version +
            ' ' +
            data.revision,
        );
        router.replace('?period=' + period + (data.restored ? '&version=' + data.revision : ''), { scroll: false });
        router.refresh();
      } else setPreview(data);
    } catch {
      setError(t.failed);
      setPreview(undefined);
    } finally {
      setBusy(false);
    }
  }
  const actual = preview && {
    rows: preview.rows,
    linksCount: preview.links,
    paidOpen: preview.paidOpen,
    paidClose: preview.paidClose,
    lost: preview.lost,
    linkedOpen: preview.linkedOpen,
    unknown: preview.unknown,
    ...(preview.renewal
      ? { renewalCount: preview.renewal.due, renewed: preview.renewal.renewed, pending: preview.renewal.pending }
      : {}),
  };
  return (
    <details className="rounded-card border border-border bg-card px-4">
      <summary className="flex min-h-control cursor-pointer items-center gap-2 py-3 font-semibold text-link">
        <FileUp aria-hidden className="size-5" />
        {t.upload} · {period}
      </summary>
      <form onSubmit={submit} className="grid gap-4 pb-4" aria-busy={busy}>
        <fieldset disabled={busy} className="grid min-w-0 gap-3" onChange={clear}>
          <p className="text-sm text-secondary-foreground">{t.uploadHint}</p>
          <div className="grid gap-3 tablet:grid-cols-2">
            <Label className="grid gap-1">
              {t.source}
              <Input name="source" required maxLength={64} pattern="[a-zA-Z0-9_.\-]+" />
            </Label>
            <Label className="grid gap-1">
              {t.asOf}
              <Input name="asOf" type="date" required />
            </Label>
          </div>
          <p className="text-sm text-secondary-foreground">{t.sourceHint}</p>
          <div className="grid gap-4 laptop:grid-cols-3">
            {files.map((k) => (
              <div key={k} className="grid min-w-0 gap-1">
                <Label className="grid gap-1">
                  {t[k]}
                  <Input
                    name={k}
                    type="file"
                    className="py-2 text-sm"
                    accept=".csv,text/csv"
                    required={k !== 'renewals'}
                    onChange={k === 'renewals' ? (e) => setHasRenewals(!!e.currentTarget.files?.length) : undefined}
                  />
                </Label>
                <a
                  className="text-sm text-link underline"
                  download={k + '.csv'}
                  href={'data:text/csv;charset=utf-8,' + encodeURIComponent(templates[k] + '\r\n')}
                >
                  {t.template} · {k}.csv
                </a>
              </div>
            ))}
          </div>
          <details className="text-sm">
            <summary className="cursor-pointer font-medium text-link">{t.format}</summary>
            <p className="my-2">{t.formatHint}</p>
            <div className="grid gap-1 wrap-anywhere">
              {files.map((k) => (
                <code key={k}>
                  {k}.csv · {templates[k]}
                </code>
              ))}
              <code>paid_open, paid_close · 1 / 0 / unknown</code>
              <code>hub_scope · linked / outside / unresolved</code>
              <code>reason_code · product / service / onboarding / price / business / other / unknown</code>
              <code>due_on · YYYY-MM-DD · result · renewed / not_renewed / pending</code>
            </div>
          </details>
          <h3 className="font-semibold">{t.control}</h3>
          <div className="grid grid-cols-2 gap-3 laptop:grid-cols-5">
            {controls.map((k) => (
              <Label key={k} className="grid content-end gap-1">
                {t[k]}
                <Input type="number" name={k} min={0} max={50000} required={k !== 'renewalCount' || hasRenewals} />
              </Label>
            ))}
          </div>
        </fieldset>
        {error && <Alert tone="danger">{error}</Alert>}
        {message && <Alert tone="success">{message}</Alert>}
        {preview && actual && (
          <div className="grid gap-3" aria-live="polite">
            <Alert tone={preview.status === 'final' ? 'success' : 'info'}>
              {preview.restore
                ? t.restore + ' · ' + t.version + ' ' + preview.restore
                : preview.unchanged
                  ? t.unchanged
                  : preview.status === 'final'
                    ? t.ready
                    : t.preliminary}
            </Alert>
            <dl className="grid grid-cols-2 gap-2 text-sm tablet:grid-cols-4">
              {Object.entries(actual).map(([k, n]) => (
                <div key={k}>
                  <dt>{t[k as keyof Labels]}</dt>
                  <dd className="font-semibold">{n}</dd>
                </div>
              ))}
            </dl>
            {preview.differences.length > 0 && (
              <p>
                {t.difference} ·{' '}
                {preview.differences
                  .map((k) => t[k === 'links' ? 'linksCount' : k === 'renewals' ? 'renewalCount' : (k as keyof Labels)])
                  .join(', ')}
              </p>
            )}
            {preview.status === 'preliminary' && <p>{t.blocked}</p>}
            {preview.status === 'final' && !preview.restore && !preview.unchanged && preview.revision > 0 && (
              <Label className="grid gap-1">
                {t.reason} · {t.version} {preview.revision}
                <Input name="reason" maxLength={300} disabled={busy} required />
              </Label>
            )}
          </div>
        )}
        <div className="flex flex-wrap gap-3">
          <SubmitButton variant="secondary" value="preview" disabled={busy} formNoValidate={!!preview}>
            {busy ? t.busy : t.preview}
          </SubmitButton>
          {preview?.status === 'final' && (!preview.unchanged || preview.restore !== undefined) && (
            <SubmitButton value="publish" disabled={busy}>
              {preview.restore ? t.restore : preview.revision ? t.replace : t.publish}
            </SubmitButton>
          )}
        </div>
      </form>
    </details>
  );
}
