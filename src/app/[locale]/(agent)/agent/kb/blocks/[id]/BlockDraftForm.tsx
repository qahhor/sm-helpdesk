'use client';

import dynamic from 'next/dynamic';
import { useState, useTransition } from 'react';
import type { SolutionDoc } from '@/modules/hdk/api/doc';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { useUnsavedGuard } from '@/ui/components/unsaved-guard';
import type { SolutionEditorLabels } from '@/ui/doc/editor/SolutionEditor';
import { saveBlockDraftAction } from '../actions';
import { blockUnsaved, type BlockDraftStatus } from './block-draft-state';

// Черновик языка повторно используемого блока (веха K1, задача 6; решение 0206): тот же редактор документа, что у
// статьи, без автосохранения; кнопка "Сохранить черновик". Читатели черновика не видят до публикации блока. Изображений
// и другого блока в документе блока нет (их отклонит сервер).

const SolutionEditor = dynamic(() => import('@/ui/doc/editor/SolutionEditor').then((m) => m.SolutionEditor), {
  ssr: false,
  loading: () => <Card className="min-h-row" aria-busy="true" />,
});

export type BlockDraftLabels = {
  editor: SolutionEditorLabels;
  save: string;
  saving: string;
  saved: string;
  dirty: string;
  errors: Record<'forbidden' | 'invalid_input' | 'not_found' | 'conflict' | 'failed', string>;
};

type Status = BlockDraftStatus;
const noImage = async () => null;

export function BlockDraftForm({ blockId, locale, initial, labels }: { blockId: string; locale: string; initial: SolutionDoc; labels: BlockDraftLabels }) {
  const [doc, setDoc] = useState<SolutionDoc>(initial);
  const [status, setStatus] = useState<Status>('clean');
  const [pending, start] = useTransition();
  // Сохранение только кнопкой: закрытие вкладки с правкой спрашивает браузер (HDK1 У7).
  useUnsavedGuard(blockUnsaved(status));
  const save = () =>
    start(async () => {
      setStatus('saving');
      const result = await saveBlockDraftAction({ blockId, locale, doc });
      setStatus(result.ok ? 'saved' : result.code in labels.errors ? (result.code as Status) : 'failed');
    });
  const failed = !['clean', 'dirty', 'saving', 'saved'].includes(status);
  const message = status === 'saving' ? labels.saving : status === 'saved' ? labels.saved : status === 'dirty' ? labels.dirty : status === 'clean' ? '' : labels.errors[status as keyof BlockDraftLabels['errors']];
  return (
    <div className="flex flex-col gap-3" data-testid={`block-draft-${locale}`} lang={locale}>
      <SolutionEditor
        initial={initial}
        labels={labels.editor}
        editable
        imageSrc={() => ''}
        pickImage={noImage}
        onChange={(next) => {
          setDoc(JSON.parse(JSON.stringify(next)) as SolutionDoc);
          setStatus('dirty');
        }}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="secondary" onClick={save} disabled={pending} aria-busy={pending}>
          {labels.save}
        </Button>
        {failed ? (
          <Alert tone="danger">{message}</Alert>
        ) : (
          <p role="status" aria-live="polite" className="text-sm text-secondary-foreground">
            {message}
          </p>
        )}
      </div>
    </div>
  );
}
