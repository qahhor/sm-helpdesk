'use client';

import { type ReactNode, useState } from 'react';

import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { Textarea } from '@/ui/components/textarea';
import { SubmitButton } from '@/ui/components/SubmitButton';

type Source = 'notion' | 'markdown' | 'docx' | 'openapi' | 'site';
const sources: Source[] = ['notion', 'markdown', 'docx', 'openapi', 'site'];
// DOC1-3 (решение 0490): спецификация OpenAPI в черновики API-справочника.
const accept = { notion: '.zip', markdown: '.md,.markdown', docx: '.docx', openapi: '.json,.yaml,.yml' };

export function ImportForm({ labels, locale, children }: {
  labels: { source: string; sources: Record<Source, string>; upload: string; urlLabel: string; urlHint: string; start: string; starting: string };
  locale: string;
  children: ReactNode;
}) {
  const [source, setSource] = useState<Source>('notion');
  const [pending, setPending] = useState(false);
  return (
    <form className="flex max-w-prose flex-col gap-4" method="post" action="/api/kb/imports" encType="multipart/form-data" onSubmit={() => setPending(true)}>
      <input type="hidden" name="returnLocale" value={locale} />
      {children}
      <div className="flex flex-col gap-1">
        <Label htmlFor="import-source">{labels.source}</Label>
        <Select id="import-source" name="source" value={source} onChange={(event) => setSource(event.target.value as Source)}>
          {sources.map((value) => <option key={value} value={value}>{labels.sources[value]}</option>)}
        </Select>
      </div>
      {source === 'site' ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor="import-urls">{labels.urlLabel}</Label>
          <Textarea id="import-urls" name="urls" rows={5} maxLength={40960} aria-describedby="import-url-hint" required />
          <p id="import-url-hint" className="text-sm text-muted-foreground">{labels.urlHint}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <Label htmlFor="import-upload">{labels.upload}</Label>
          <input key={source} id="import-upload" name="upload" type="file" accept={accept[source]} required />
        </div>
      )}
      <SubmitButton variant="primary" className="self-start" disabled={pending}>{pending ? labels.starting : labels.start}</SubmitButton>
    </form>
  );
}
