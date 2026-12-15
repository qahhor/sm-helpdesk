'use client';

import dynamic from 'next/dynamic';
import { useState, useTransition } from 'react';
import type { SolutionDoc } from '@/modules/hdk/api/doc';
import { useUnsavedGuard } from '@/ui/components/unsaved-guard';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import type { SolutionEditorLabels } from '@/ui/doc/editor/SolutionEditor';
import { saveTemplateAction } from '../actions';
import { blockUnsaved } from '../../blocks/[id]/block-draft-state';

// Правка шаблона статьи (веха K1, задача 5; решение 0205): название, порядок и документ в том же редакторе, что у
// статьи, без автосохранения версий: шаблон хранит один документ, его сохраняет кнопка. Изображений в шаблоне нет
// (шаблон общий для всех пространств): кнопка изображения ничего не вставляет, сервер такой документ отклонит.

const SolutionEditor = dynamic(() => import('@/ui/doc/editor/SolutionEditor').then((m) => m.SolutionEditor), {
  ssr: false,
  loading: () => <Card className="min-h-row" aria-busy="true" />,
});

export type TemplateFormLabels = {
  name: string;
  position: string;
  positionHint: string;
  doc: string;
  save: string;
  saving: string;
  saved: string;
  dirty: string;
  errors: Record<'forbidden' | 'invalid_input' | 'not_found' | 'conflict' | 'failed', string>;
  editor: SolutionEditorLabels;
};

type Status = 'clean' | 'dirty' | 'saving' | 'saved' | keyof TemplateFormLabels['errors'];

const noImage = async () => null;

export function TemplateForm({ templateId, initial, maxName, maxPosition, labels }: { templateId: string; initial: { name: string; position: number; doc: SolutionDoc }; maxName: number; maxPosition: number; labels: TemplateFormLabels }) {
  const [name, setName] = useState(initial.name);
  const [position, setPosition] = useState(String(initial.position));
  const [doc, setDoc] = useState<SolutionDoc>(initial.doc);
  const [status, setStatus] = useState<Status>('clean');
  const [pending, start] = useTransition();
  // Сохранение только кнопкой: закрытие вкладки с правкой спрашивает браузер (HDK1 У7).
  useUnsavedGuard(blockUnsaved(status));

  const save = () =>
    start(async () => {
      setStatus('saving');
      const result = await saveTemplateAction({ templateId, name: name.trim(), doc, position: Number(position) || 0 });
      if (result.ok) setStatus('saved');
      else setStatus(result.code in labels.errors ? (result.code as Status) : 'failed');
    });

  const message =
    status === 'saving' ? labels.saving : status === 'saved' ? labels.saved : status === 'dirty' ? labels.dirty : status === 'clean' ? '' : labels.errors[status];
  const failed = status !== 'clean' && status !== 'dirty' && status !== 'saving' && status !== 'saved';

  return (
    <div className="flex flex-col gap-4" data-testid="template-form">
      <div className="flex flex-col gap-1">
        <Label htmlFor="template-name">{labels.name}</Label>
        <Input
          id="template-name"
          value={name}
          maxLength={maxName}
          autoComplete="off"
          required
          onChange={(event) => {
            setName(event.target.value);
            setStatus('dirty');
          }}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="template-position">{labels.position}</Label>
        <Input
          id="template-position"
          type="number"
          inputMode="numeric"
          min={0}
          max={maxPosition}
          value={position}
          aria-describedby="template-position-hint"
          className="max-w-xs"
          onChange={(event) => {
            setPosition(event.target.value);
            setStatus('dirty');
          }}
        />
        <p id="template-position-hint" className="text-sm text-secondary-foreground">
          {labels.positionHint}
        </p>
      </div>
      <section aria-label={labels.doc} className="flex flex-col gap-1">
        <SolutionEditor
          initial={initial.doc}
          labels={labels.editor}
          editable
          imageSrc={() => ''}
          pickImage={noImage}
          // Узлы ProseMirror несут атрибуты не простыми объектами: серверное действие получает копию через JSON.
          onChange={(next) => {
            setDoc(JSON.parse(JSON.stringify(next)) as SolutionDoc);
            setStatus('dirty');
          }}
        />
      </section>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={save} disabled={pending || name.trim() === ''} aria-busy={pending}>
          {labels.save}
        </Button>
        {failed ? (
          <Alert tone="danger">{message}</Alert>
        ) : (
          <p role="status" aria-live="polite" className="text-sm text-secondary-foreground" data-testid="template-status">
            {message}
          </p>
        )}
      </div>
    </div>
  );
}
