'use client';

import { type ReactNode, useState } from 'react';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { FileInput } from '@/ui/kb/FileInput';

/** Файл спецификации уходит обычной формой: предел тела серверного действия меньше предела файла. */
export function UploadForm({ code, locale, labels, children }: { code: string; locale: string; labels: { upload: string; hint: string; start: string; starting: string }; children: ReactNode }) {
  const [pending, setPending] = useState(false);
  return (
    <form className="flex max-w-prose flex-col gap-4" method="post" action="/api/kb/api-docs" encType="multipart/form-data" onSubmit={() => setPending(true)}>
      <input type="hidden" name="returnLocale" value={locale} />
      <input type="hidden" name="code" value={code} />
      <div className="flex flex-col gap-1">
        <Label htmlFor="api-upload">{labels.upload}</Label>
        <FileInput id="api-upload" name="upload" accept=".json,.yaml,.yml" aria-describedby="api-upload-hint" required />
        <p id="api-upload-hint" className="text-sm text-secondary-foreground">{labels.hint}</p>
      </div>
      {children}
      <SubmitButton variant="primary" className="self-start" disabled={pending}>{pending ? labels.starting : labels.start}</SubmitButton>
    </form>
  );
}
