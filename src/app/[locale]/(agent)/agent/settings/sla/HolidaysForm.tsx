'use client';

import { CalendarPlus, X } from 'lucide-react';
import { useActionState, useId, useRef, useState } from 'react';
import { formatDate, formatWeekday } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { DAY_NAME_MAX } from '@/lib/sla-holidays';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { useUnsavedGuard } from '@/ui/components/unsaved-guard';
import { type HolidaysFormState, saveHolidaysAction } from './actions';
import { addException, type DayError, exceptions, removeException, type SlaUi } from './editor';

const blank = { date: '', name: '', special: false, from: '09:00', to: '17:00' };

export function HolidaysForm({ year, defaultText, labels, reauthHref, ui, locale }: {
  year: number; defaultText: string; ui: SlaUi; locale: Locale;
  labels: { field: string; hint: string; submit: string; reauth: string };
  reauthHref: string;
}) {
  const [state, action, pending] = useActionState<HolidaysFormState, FormData>(saveHolidaysAction, {});
  const [text, setText] = useState(state.text ?? defaultText);
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(blank);
  const [error, setError] = useState<DayError | null>(null);
  const id = 'holidays-' + year;
  const editor = useId();
  const entries = exceptions(text, year);
  const changed = text !== defaultText;
  useUnsavedGuard(changed);
  const box = useRef<HTMLDivElement>(null);
  const serverError = state.text === text ? state.error : undefined;
  const edit = (next: Partial<typeof blank>) => {
    setDay((current) => ({ ...current, ...next }));
    setError(null);
  };
  const close = () => { edit(blank); setOpen(false); };
  const add = () => {
    const next = addException(text, year, day);
    if ('error' in next) return setError(next.error);
    setText(next.text);
    close();
  };

  // Кнопка исчезает вместе с днём: фокус на следующий день списка, а если дней нет, на "Добавить дату".
  const remove = (date: string, index: number) => {
    setText(removeException(text, year, date));
    setError(null);
    requestAnimationFrame(() => {
      const rest = box.current?.querySelectorAll<HTMLElement>('[data-remove-day]') ?? [];
      (rest[Math.min(index, rest.length - 1)] ?? box.current?.querySelector<HTMLElement>('[data-add-day]'))?.focus();
    });
  };

  return (
    <div ref={box} data-year-editor={year} className="@container min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={id} className="font-semibold">{labels.field}</Label>
        <Button size="small" variant="secondary" disabled={pending} data-add-day="" aria-expanded={open} aria-controls={editor}
          onClick={() => open ? close() : setOpen(true)}><CalendarPlus aria-hidden className="size-4" />{open ? ui.cancel : ui.add}</Button>
      </div>
      <div id={editor} hidden={!open}>
        {open && <div className="grid min-w-0 grid-cols-1 gap-3 rounded-control bg-card-soft p-3 @md:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={id + '-day'}>{ui.day}</Label>
            <Input id={id + '-day'} type="date" min={year + '-01-01'} max={year + '-12-31'} value={day.date} onChange={(e) => edit({ date: e.target.value })} />
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={id + '-kind'}>{ui.kind}</Label>
            <Select id={id + '-kind'} value={day.special ? 'special' : 'holiday'} onChange={(e) => edit({ special: e.target.value === 'special' })}>
              <option value="holiday">{ui.holiday}</option><option value="special">{ui.special}</option>
            </Select>
          </div>
          {day.special && (['from', 'to'] as const).map((key) => (
            <div key={key} className="flex min-w-0 flex-col gap-1">
              <Label htmlFor={id + key}>{key === 'from' ? ui.start : ui.end}</Label>
              <Input type="time" id={id + key} value={day[key]} onChange={(e) => edit({ [key]: e.target.value })} />
            </div>
          ))}
          <div className="col-span-full flex min-w-0 flex-col gap-1">
            <Label htmlFor={id + '-name'}>{ui.name}</Label>
            <Input id={id + '-name'} maxLength={DAY_NAME_MAX} value={day.name} placeholder={ui.optional}
              onChange={(e) => edit({ name: e.target.value })} />
          </div>
          {error && <p role="alert" className="col-span-full text-sm text-destructive-on-bg">{ui.errors[error]}</p>}
          <Button onClick={add} className="col-span-full h-auto min-h-control max-w-full justify-self-start whitespace-normal">{ui.append}</Button>
        </div>}
      </div>
      {entries && entries.length > 0 && <ul className="max-h-56 divide-y divide-border overflow-y-auto text-sm">
        {entries.map(({ date, name, hours }, index) => (
          <li key={date} className="flex flex-wrap items-center gap-2 py-2">
            <time dateTime={date} className="flex min-w-0 flex-1 basis-24 flex-col font-medium tabular-nums">
              {formatDate(new Date(date), locale, 'UTC')}
              <span className="text-caption text-secondary-foreground">{formatWeekday(new Date(date), locale, 'UTC')}</span>
            </time>
            {name && <span className="min-w-0 flex-1 basis-24 wrap-anywhere">{name}</span>}
            <StatusLabel tone={hours ? 'blue' : 'orange'}>{hours ?? ui.holiday}</StatusLabel>
            <Button variant="ghost" size="icon" data-remove-day="" aria-label={ui.remove + ' ' + formatDate(new Date(date), locale, 'UTC')} title={ui.remove} disabled={pending}
              onClick={() => remove(date, index)}><X className="size-4" aria-hidden /></Button>
          </li>
        ))}
      </ul>}
      <form action={action} className="flex min-w-0 flex-col gap-2">
        <input type="hidden" name="year" value={year} />
        {serverError && <Alert tone="danger">
          <span id={id + '-error'}>{serverError}</span>
          {state.reauth && <a href={reauthHref} className="ms-2 font-semibold underline">{labels.reauth}</a>}
        </Alert>}
        <Textarea id={id} name="dates" data-year={year} rows={3} value={text} readOnly={pending}
          onChange={(e) => { setText(e.target.value); setError(null); }}
          aria-invalid={serverError ? true : undefined} aria-describedby={serverError ? id + '-error ' + id + '-hint' : id + '-hint'} />
        <p id={id + '-hint'} className="text-caption text-secondary-foreground">{ui.listHint}</p>
        <details className="text-sm">
          <summary className="w-fit cursor-pointer font-medium text-link">{ui.format}</summary>
          <p className="mt-1 text-secondary-foreground">{labels.hint}</p>
        </details>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <SubmitButton variant={changed ? 'primary' : 'secondary'} disabled={open} className="h-auto min-h-control max-w-full whitespace-normal">{labels.submit}</SubmitButton>
          {changed && <Button variant="ghost" disabled={pending} onClick={() => { setText(defaultText); close(); }} className="h-auto min-h-control max-w-full whitespace-normal">{ui.revert}</Button>}
        </div>
      </form>
    </div>
  );
}
