'use client';

import { CHANGE_NOTE_MAX, TITLE_MAX, PRODUCT_VERSION_MAX, PRODUCT_VERSION_PATTERN, SUMMARY_MAX, summaryIssue } from '@/modules/hdk/api/constants';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import type { VersionLabels } from '../version-labels';

// Поля версии (веха K1, задача 2; KB-61, KB-02): "коротко", версия Smartup и что изменилось. Сохраняются вместе с
// текстом автосохранением. Версия Smartup неверного вида не уходит на сервер, пока её не исправят.

export type VersionFieldValues = { summary: string; productVersion: string; changeNote: string };

export const productVersionValid = (value: string): boolean => value === '' || PRODUCT_VERSION_PATTERN.test(value);

type FieldsProps = { values: VersionFieldValues; readOnly: boolean; labels: VersionLabels['fields']; onChange: (next: Partial<VersionFieldValues>) => void };

export function ArticleIntro({ values, readOnly, labels, onChange, title, titleLabel, onTitle }: FieldsProps & {
  title: string;
  titleLabel: string;
  onTitle: (value: string) => void;
}) {
  const issue = summaryIssue(values.summary.trim());
  return (
    <>
      <div className="flex flex-col gap-1">
        <Label htmlFor="solution-title">{titleLabel}</Label>
        <Input id="solution-title" className="font-medium" value={title} maxLength={TITLE_MAX} readOnly={readOnly} onChange={(event) => onTitle(event.target.value)} />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="version-summary">{labels.summary}</Label>
        <Textarea
          id="version-summary"
          className="min-h-20"
          value={values.summary}
          maxLength={SUMMARY_MAX}
          readOnly={readOnly}
          aria-describedby="version-summary-hint version-summary-count"
          aria-invalid={issue !== null}
          onChange={(event) => onChange({ summary: event.target.value })}
        />
        <div className="flex flex-wrap justify-between gap-1">
          <span id="version-summary-hint" className="text-xs text-secondary-foreground">
            {issue === 'sentences' ? <span className="text-destructive-on-bg">{labels.summarySentences}</span> : labels.summaryHint}
          </span>
          <span id="version-summary-count" className="text-xs text-secondary-foreground tabular-nums">
            {labels.summaryCount.replace('{count}', String(values.summary.length)).replace('{max}', String(SUMMARY_MAX))}
          </span>
        </div>
      </div>
    </>
  );
}

export function VersionFields({ values, readOnly, labels, onChange }: FieldsProps) {
  const versionOk = productVersionValid(values.productVersion.trim());
  return (
    <div className="grid gap-3 laptop:grid-cols-3" data-testid="version-fields">
      <div className="flex flex-col gap-1">
        <Label htmlFor="version-product">{labels.productVersion}</Label>
        <Input
          id="version-product"
          value={values.productVersion}
          maxLength={PRODUCT_VERSION_MAX}
          readOnly={readOnly}
          inputMode="decimal"
          aria-describedby="version-product-hint"
          aria-invalid={!versionOk}
          onChange={(event) => onChange({ productVersion: event.target.value })}
        />
        <span id="version-product-hint" className="text-xs text-secondary-foreground">
          {versionOk ? labels.productVersionHint : <span className="text-destructive-on-bg">{labels.productVersionInvalid}</span>}
        </span>
      </div>
      <div className="flex flex-col gap-1 laptop:col-span-2">
        <Label htmlFor="version-note">{labels.changeNote}</Label>
        <Input
          id="version-note"
          value={values.changeNote}
          maxLength={CHANGE_NOTE_MAX}
          readOnly={readOnly}
          aria-describedby="version-note-hint"
          onChange={(event) => onChange({ changeNote: event.target.value })}
        />
        <span id="version-note-hint" className="text-xs text-secondary-foreground">
          {labels.changeNoteHint}
        </span>
      </div>
    </div>
  );
}
