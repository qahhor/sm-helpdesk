'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { submitKept } from '@/ui/submit-kept';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { FormError, revealError } from '@/ui/components/FormError';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { Textarea } from '@/ui/components/textarea';
import { Link } from '@/i18n/navigation';
import { type EditIdeaState, editIdeaState } from '../../actions';

// Правка своей идеи на модерации (решение 5; HDI1, часть В): ошибка у формы, введённое не теряется; находки проверки
// текста предупреждают, как при подаче (решение 9), и кнопка становится "Сохранить всё равно". Правка текста снимает
// предупреждение: оно относится к отправленному тексту.

export type EditIdeaLabels = {
  title: string;
  body: string;
  bodyHint: string;
  module: string;
  moduleNone: string;
  showOrg: string;
  save: string;
  saveAnyway: string;
  cancel: string;
  findingsTitle: string;
  findings: Record<string, string>;
  errors: Record<string, string>;
};

type Props = {
  number: number;
  initial: { title: string; body: string; moduleId: string; showOrg: boolean };
  modules: { value: string; label: string }[];
  titleMax: number;
  bodyMax: number;
  labels: EditIdeaLabels;
};

export function EditIdeaForm({ number, initial, modules, titleMax, bodyMax, labels }: Props) {
  const [state, action, pending] = useActionState(editIdeaState, { error: null, findings: null, values: null } satisfies EditIdeaState);
  const start = state.values ?? initial;
  const [title, setTitle] = useState(start.title);
  const [body, setBody] = useState(start.body);
  const [warnedFor, setWarnedFor] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.error) revealError(errorRef.current);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- ответ действия приходит один раз, предупреждение привязывается к отправленному тексту
    if (state.findings) setWarnedFor(`${title}\n${body}`);
    // Текст в зависимостях не нужен: отметка ставится только на новый ответ действия.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  const warned = state.findings && warnedFor === `${title}\n${body}` ? state.findings : null;
  return (
    <form action={action} onSubmit={(event) => submitKept(event, action)} className="flex flex-col gap-5" noValidate data-testid="idea-edit-form">
      <input type="hidden" name="number" value={number} />
      {state.error && (
        <FormError ref={errorRef} testId="idea-edit-error">
          {labels.errors[state.error] ?? labels.errors.forbidden}
        </FormError>
      )}
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="idea-title">{labels.title}</Label>
          <span className="text-caption tabular-nums text-muted-foreground">{title.length} / {titleMax}</span>
        </div>
        <Input id="idea-title" name="title" required maxLength={titleMax} value={title} onChange={(event) => setTitle(event.target.value)} />
      </div>
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="idea-body">{labels.body}</Label>
          <span className="text-caption tabular-nums text-muted-foreground">{body.length} / {bodyMax}</span>
        </div>
        <Textarea id="idea-body" name="body" required rows={8} maxLength={bodyMax} value={body} onChange={(event) => setBody(event.target.value)} aria-describedby="idea-body-hint" />
        <p id="idea-body-hint" className="text-sm text-secondary-foreground">
          {labels.bodyHint}
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="idea-module">{labels.module}</Label>
        <Select id="idea-module" name="moduleId" defaultValue={start.moduleId}>
          <option value="">{labels.moduleNone}</option>
          {modules.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </div>
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" name="showOrg" defaultChecked={start.showOrg} className="size-5 accent-primary" />
        <span>{labels.showOrg}</span>
      </label>
      {warned && (
        <div data-testid="idea-findings">
          <Alert>
            <p className="font-semibold">{labels.findingsTitle}</p>
            <ul className="list-disc ps-5">
              {warned.map((kind) => (
                <li key={kind}>{labels.findings[kind] ?? labels.findings.internal}</li>
              ))}
            </ul>
          </Alert>
          <input type="hidden" name="confirm" value="1" />
        </div>
      )}
      <div className="flex flex-col gap-3 border-t border-border pt-4 tablet:flex-row">
        <Button type="submit" disabled={pending}>
          {warned ? labels.saveAnyway : labels.save}
        </Button>
        <Button asChild variant="secondary">
          <Link href={`/ideas/${number}`}>{labels.cancel}</Link>
        </Button>
      </div>
    </form>
  );
}
