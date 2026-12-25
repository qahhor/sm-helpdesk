'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert } from '@/ui/components/alert';

import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { uploadMedia } from './upload-media';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';
import { FileInput } from '@/ui/kb/FileInput';

// Загрузка изображения на странице медиатеки (веха K1, задача 4): пространство загрузки, файл, итог проверки.

export type MediaUploadLabels = { title: string; hint: string; space: string; file: string; submit: string; busy: string; reused: string; done: string; errors: Record<string, string> };

export function MediaUpload({ spaces, labels }: { spaces: { code: string; name: string }[]; labels: MediaUploadLabels }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger' | 'info'; text: string } | null>(null);

  const submit = async (form: FormData) => {
    const file = form.get('file');
    const spaceCode = String(form.get('spaceCode') ?? '');
    if (!(file instanceof File) || file.size === 0) return;
    setBusy(true);
    setNotice(null);
    const result = await uploadMedia(file, { spaceCode }, file.name).catch(() => ({ error: 'failed' }));
    setBusy(false);
    if ('error' in result) setNotice({ tone: 'danger', text: labels.errors[result.error] ?? labels.errors.failed! });
    else setNotice({ tone: result.reused ? 'info' : 'success', text: result.reused ? labels.reused : labels.done });
    router.refresh();
  };

  return (
    <section aria-labelledby="media-upload" className="flex flex-col gap-3">
      <SectionTitle id="media-upload">
        {labels.title}
      </SectionTitle>
      <p id="media-upload-hint" className="max-w-prose text-sm text-secondary-foreground">{labels.hint}</p>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      <form action={submit} className="flex max-w-prose flex-col gap-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor="media-space">{labels.space}</Label>
          <Select id="media-space" name="spaceCode" defaultValue={spaces.find((space) => space.code === 'clients')?.code ?? spaces[0]?.code}>
            {spaces.map((space) => (
              <option key={space.code} value={space.code}>
                {space.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="media-file">{labels.file}</Label>
          <FileInput id="media-file" name="file" required accept="image/png,image/jpeg,image/webp" aria-describedby="media-upload-hint" />
        </div>
        <SubmitButton className="self-start" disabled={busy}>
          {busy ? labels.busy : labels.submit}
        </SubmitButton>
      </form>
    </section>
  );
}
