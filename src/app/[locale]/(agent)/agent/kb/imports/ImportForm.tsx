'use client';

import { type ReactNode, useState } from 'react';

import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { Textarea } from '@/ui/components/textarea';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { FileInput } from '@/ui/kb/FileInput';

// План HDK3, А7: файл или страницы сайта в выбранный раздел. Вид файла (Word, Markdown, Notion, OpenAPI) сервер узнаёт
// по имени.
type Source = 'file' | 'site';
const sources: Source[] = ['file', 'site'];
const ACCEPT = '.docx,.md,.markdown,.zip,.json,.yaml,.yml';

export type ImportSpace = { code: string; name: string; sections: { id: string; name: string; depth: number }[] };

export function ImportForm({ labels, locale, spaces, initial, children }: {
  labels: { space: string; section: string; noSection: string; source: string; sources: Record<Source, string>; upload: string; urlLabel: string; urlHint: string; start: string; starting: string };
  locale: string;
  spaces: ImportSpace[];
  /** Место из адреса: дерево чтения открывает форму уже с базой и разделом. */
  initial: { space: string; section: string };
  /** Выбор языка материалов. */
  children: ReactNode;
}) {
  const [source, setSource] = useState<Source>('file');
  const [code, setCode] = useState(initial.space);
  const [section, setSection] = useState(initial.section);
  const [pending, setPending] = useState(false);
  const sections = spaces.find((space) => space.code === code)?.sections ?? [];
  return (
    <form className="flex max-w-prose flex-col gap-4" method="post" action="/api/kb/imports" encType="multipart/form-data" onSubmit={() => setPending(true)}>
      <input type="hidden" name="returnLocale" value={locale} />
      <div className="flex flex-wrap gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="import-space">{labels.space}</Label>
          <Select id="import-space" name="spaceCode" value={code} onChange={(event) => { setCode(event.target.value); setSection(''); }} required>
            {spaces.map((space) => <option key={space.code} value={space.code}>{space.name}</option>)}
          </Select>
        </div>
        {sections.length > 0 && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="import-section">{labels.section}</Label>
            <Select id="import-section" name="sectionId" value={section} onChange={(event) => setSection(event.target.value)}>
              <option value="">{labels.noSection}</option>
              {sections.map((row) => <option key={row.id} value={row.id}>{`${'· '.repeat(row.depth - 1)}${row.name}`}</option>)}
            </Select>
          </div>
        )}
        {children}
      </div>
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
          <FileInput key={source} id="import-upload" name="upload" accept={ACCEPT} required />
        </div>
      )}
      <SubmitButton variant="primary" className="self-start" disabled={pending}>{pending ? labels.starting : labels.start}</SubmitButton>
    </form>
  );
}
