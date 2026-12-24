'use client';

import { useRef, useState, useTransition } from 'react';
import { Link } from '@/i18n/navigation';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { RadioGroup } from '@/ui/components/radio-group';
import { SectionTitle } from '@/ui/components/typography';
import { applyModulesAction, type ImportView, previewModulesAction } from '../actions';

type Labels = Record<'intro' | 'file' | 'fileHint' | 'mode' | 'merge' | 'mergeHint' | 'replace' | 'replaceHint' | 'check' | 'checking' | 'apply' | 'result' | 'problems' | 'tooBig' | 'unreadable' | 'back' | 'reauth', string>;

/** Смена файла или режима убирает прежний предпросмотр: загрузить можно только то, что показано. */
export function ImportForm({ maxBytes, backHref, reauthHref, labels }: { maxBytes: number; backHref: string; reauthHref: string; labels: Labels }) {
  const [mode, setMode] = useState('merge');
  const [checked, setChecked] = useState<{ text: string; mode: string; view: ImportView } | null>(null);
  const [pending, start] = useTransition();
  const file = useRef<HTMLInputElement>(null);
  const view = checked?.view;
  const show = (text: string, next: ImportView) => setChecked({ text, mode, view: next });

  const check = () => {
    const chosen = file.current?.files?.[0];
    if (!chosen) return;
    if (chosen.size > maxBytes) return show('', { error: labels.tooBig });
    start(async () => {
      let text: string;
      try {
        text = await chosen.text();
      } catch {
        return show('', { error: labels.unreadable });
      }
      show(text, await previewModulesAction({ text, mode }));
    });
  };
  const apply = () => {
    if (!checked?.view.digest) return;
    const { text, mode: checkedMode, view: { digest } } = checked;
    start(async () => show(text, await applyModulesAction({ text, mode: checkedMode, digest: digest! })));
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Card className="p-3 tablet:p-4">
        <form className="flex min-w-0 flex-col gap-4" onSubmit={(event) => { event.preventDefault(); check(); }}>
          <p className="max-w-prose text-sm text-secondary-foreground">{labels.intro}</p>
          <div className="flex flex-col gap-1">
            <Label htmlFor="modules-file">{labels.file}</Label>
            <Input ref={file} id="modules-file" type="file" accept=".json,application/json" required aria-describedby="modules-file-hint" onChange={() => setChecked(null)}
              className="cursor-pointer overflow-hidden px-2 py-1.5 text-sm text-ellipsis file:me-3 file:cursor-pointer file:rounded-control file:bg-selected file:px-3 file:py-1.5 file:font-medium file:text-selected-foreground" />
            <p id="modules-file-hint" className="text-sm text-secondary-foreground">{labels.fileHint}</p>
          </div>
          <RadioGroup name="mode" legend={labels.mode} value={mode} onChange={(value) => { setMode(value); setChecked(null); }}
            options={[{ value: 'merge', label: labels.merge, hint: labels.mergeHint }, { value: 'replace', label: labels.replace, hint: labels.replaceHint }]} />
          <div className="flex flex-wrap items-center gap-2">
            {/* submit-plain: проверка ничего не сохраняет, повтор закрыт состоянием перехода */}
            <Button type="submit" variant={view?.digest ? 'secondary' : 'primary'} disabled={pending}>{pending ? labels.checking : labels.check}</Button>
            <Link href={backHref} className="inline-flex min-h-control items-center px-2 text-sm text-link hover:underline">{labels.back}</Link>
          </div>
        </form>
      </Card>
      {view && (
        <FocusNotice trigger={view}>
          {view.error ? (
            <Alert tone="danger">
              {view.error}
              {view.reauth && <a href={reauthHref} className="ms-2 font-semibold underline">{labels.reauth}</a>}
            </Alert>
          ) : view.problems ? (
            <Alert tone="danger">
              <p>{labels.problems}</p>
              <ul className="mt-2 list-disc ps-5 text-sm wrap-anywhere">{view.problems.map((line, index) => <li key={index}>{line}</li>)}</ul>
            </Alert>
          ) : (
            <Card data-import-preview="" className="flex min-w-0 flex-col gap-3 p-3 tablet:p-4">
              <SectionTitle>{labels.result}</SectionTitle>
              {view.groups?.map((group) => (
                <div key={group.key} data-import-group={group.key} className="min-w-0">
                  <p className="font-semibold">{group.title}</p>
                  <ul className="mt-1 max-h-72 list-disc overflow-y-auto ps-5 text-sm wrap-anywhere">{group.items.map((line, index) => <li key={index}>{line}</li>)}</ul>
                </div>
              ))}
              {view.notes?.map((note) => <p key={note} className="text-sm text-secondary-foreground">{note}</p>)}
              {view.digest && <Button className="self-start" disabled={pending} onClick={apply}>{labels.apply}</Button>}
            </Card>
          )}
        </FocusNotice>
      )}
    </div>
  );
}
