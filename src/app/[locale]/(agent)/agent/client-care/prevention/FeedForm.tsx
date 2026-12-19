'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { FileUp } from 'lucide-react';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';

type Labels = Record<'upload'|'kind'|'usage'|'schedule'|'amounts'|'guide'|'source'|'count'|'date'|'file'|'reason'|
  'checkFile'|'confirmFile'|'version'|'partial'|'fileError'|'published'|'unchanged'|'stale'|'changed'|'invalid'|'checking', string>;
type Result = { digest: string; revision: number; count: number; partial: number; unchanged: boolean };

export function FeedForm({ labels: t, heads }: { labels: Labels; heads: Record<'usage'|'schedule'|'amounts', string> }) {
  const router = useRouter();
  const [kind, setKind] = useState<keyof typeof heads>('usage');
  const [preview, setPreview] = useState<Result>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    form.set('mode', preview ? 'publish' : 'preview');
    if (preview) {
      form.set('digest', preview.digest);
      form.set('revision', String(preview.revision));
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/agent/care-feed', { method: 'POST', body: form });
      const result = await response.json();
      if (!response.ok) {
        setPreview(undefined);
        setError(result.code === 'bad_file' ? [t.fileError, result.line || '', result.field].join(' ') :
          result.code === 'stale_session' ? t.stale : result.code === 'changed' ? t.changed : t.invalid);
      } else if (preview || result.unchanged) {
        setPreview(undefined);
        setNotice(result.unchanged ? t.unchanged : t.published);
        router.refresh();
      } else setPreview(result);
    } catch { setError(t.invalid); }
    finally { setBusy(false); }
  }
  return (
    <details data-feed="" className="min-w-0 rounded-control border border-border bg-card px-4">
      <summary className="cursor-pointer py-3 font-semibold text-link"><FileUp aria-hidden className="me-2 inline size-4"/>{t.upload}</summary>
      <form onSubmit={send} onChange={(e) => {
        if (!(e.target instanceof HTMLInputElement && e.target.name === 'reason')) { setPreview(undefined); setNotice(''); setError(''); }
      }}>
        <fieldset disabled={busy} className="grid min-w-0 gap-4 pb-4">
          <p className="text-sm text-secondary-foreground">{t.guide}</p>
          <div className="grid min-w-0 gap-3 tablet:grid-cols-2">
            <Label className="grid gap-2">{t.kind}
              <Select name="kind" value={kind} onChange={(e) => setKind(e.target.value as keyof typeof heads)}>
                {(['usage','schedule','amounts'] as const).map((k) => <option key={k} value={k}>{t[k]}</option>)}
              </Select>
            </Label>
            <Label className="grid gap-2">{t.date}<Input type="date" name="date" required /></Label>
            <Label className="grid gap-2">{t.source}<Input name="source" maxLength={64} required /></Label>
            <Label className="grid gap-2">{t.count}<Input type="number" min="1" max="50000" name="count" required /></Label>
          </div>
          <code className="wrap-anywhere text-xs">{heads[kind]}</code>
          <Label className="grid min-w-0 gap-2">{t.file}<Input type="file" name="file" accept=".csv" required /></Label>
          {preview && <div className="grid gap-3 rounded-control bg-card-soft p-3" role="status">
            <p>{t.count} · {preview.count} / {t.partial} · {preview.partial} / {t.version} · {preview.revision + 1}</p>
            {preview.revision > 0 && <Label className="grid gap-2">{t.reason}<Input name="reason" required maxLength={300} /></Label>}
          </div>}
          {error && <p role="alert" className="text-destructive-on-bg">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          <SubmitButton key={preview ? 'publish' : error ? 'retry' : 'check'} className="justify-self-start" aria-busy={busy}>{busy ? t.checking : preview ? t.confirmFile : t.checkFile}</SubmitButton>
        </fieldset>
      </form>
    </details>
  );
}
