'use client';

import { useEffect, useId, useState } from 'react';
import type { Locale } from '@/i18n/locales';
import { Button } from '@/ui/components/button';
import { Select } from '@/ui/components/select';

type Status = 'idle' | 'submitting' | 'queued' | 'running' | 'ready' | 'failed' | 'expired' | 'unavailable' | 'limited';
type Labels = Record<Exclude<Status, 'idle'> | 'format' | 'start' | 'download' | 'refresh', string>;

export function ExportControls({ target, number, locale, labels }: {
  target: 'article' | 'section'; number: number; locale: Locale; labels: Labels;
}) {
  const selectId = useId();
  const [format, setFormat] = useState('pdf');
  const [status, setStatus] = useState<Status>('idle');
  const [jobId, setJobId] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!jobId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let interval = 800;
    let failures = 0;
    const poll = async () => {
      try {
        const result = await fetch(`/api/kb/exports/${jobId}`, { signal: controller.signal, cache: 'no-store' });
        if (result.status === 401 || result.status === 404) {
          setStatus('expired');
          return;
        }
        if (!result.ok) throw new Error();
        const data = await result.json();
        if (controller.signal.aborted) return;
        if (!['ready', 'queued', 'running', 'failed', 'expired'].includes(data.status)) throw new Error();
        setStatus(data.status);
        if (data.status !== 'queued' && data.status !== 'running') return;
        failures = 0;
      } catch {
        if (controller.signal.aborted) return;
        if (++failures >= 3) {
          setStatus('unavailable');
          return;
        }
      }
      interval = Math.min(interval * 1.5, 4000);
      timer = setTimeout(poll, interval);
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [jobId, refresh]);

  const busy = status === 'queued' || status === 'submitting' || status === 'running';
  async function start() {
    if (busy) return;
    setJobId('');
    setStatus('submitting');
    try {
      const result = await fetch('/api/kb/exports', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target, number, locale, format }),
      });
      if (result.status === 429) {
        setStatus('limited');
        return;
      }
      if (!result.ok) throw new Error();
      const { exportId } = await result.json();
      if (typeof exportId !== 'string' || !/^[0-9a-f-]{36}$/i.test(exportId)) throw new Error();
      setStatus('queued');
      setJobId(exportId);
    } catch {
      setStatus('failed');
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={selectId} className="text-sm font-medium">{labels.format}</label>
      <Select id={selectId} value={format} disabled={busy} className="w-auto"
        onChange={(event) => { setFormat(event.target.value); setJobId(''); setStatus('idle'); }}>
        <option value="pdf">PDF</option>
        <option value="docx">DOCX</option>
        <option value="markdown">Markdown</option>
      </Select>
      {/* Кнопка не выключается: фокус остаётся на ней, пока файл готовится (HDK2, У23). */}
      <Button type="button" variant="secondary" aria-busy={busy} aria-disabled={busy || undefined} onClick={start}>{labels.start}</Button>
      <span role="status" className="text-sm">
        {status === 'ready' ? <>{labels.ready} <a href={`/api/kb/exports/${jobId}/download`} download className="inline-flex min-h-target items-center font-semibold text-link underline underline-offset-2">{labels.download}</a></>
          : status !== 'idle' && labels[status]}
      </span>
      {status === 'unavailable' && <Button type="button" variant="secondary" onClick={() => { setStatus('queued'); setRefresh((v) => v + 1); }}>{labels.refresh}</Button>}
    </div>
  );
}
