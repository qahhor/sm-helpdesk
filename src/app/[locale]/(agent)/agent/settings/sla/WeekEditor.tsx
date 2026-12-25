'use client';

import { Copy, RotateCcw } from 'lucide-react';
import { useActionState, useState } from 'react';
import { cn } from '@/ui/cn';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Checkbox } from '@/ui/components/checkbox';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { useUnsavedGuard } from '@/ui/components/unsaved-guard';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { type CalendarFormState, saveCalendarAction } from './actions';
import { copyWorkdays, duration, readWeek, type Shift, type SlaUi, type Week, weekSummary } from './editor';

type Props = {
  week: Week; timeZone: string; zones: string[]; ui: SlaUi; reauthHref: string;
  labels: { reauth: string; title: string; zone: string; save: string; hours: string; minutes: string; days: Record<number, { day: string; from: string; to: string }> };
};

export function WeekEditor({ week, timeZone, zones, ui, labels, reauthHref }: Props) {
  const [state, action] = useActionState<CalendarFormState, FormData>(saveCalendarAction, {});
  const [rows, setRows] = useState(() => readWeek(week));
  const [zone, setZone] = useState(timeZone);
  const dirty = zone !== timeZone || JSON.stringify(rows) !== JSON.stringify(readWeek(week));
  useUnsavedGuard(dirty);
  const update = (day: number, patch: Partial<Shift>) => setRows((current) => current.map((item) => item.day === day ? { ...item, ...patch } : item));
  const summary = weekSummary(rows);
  const format = (n: number) => Math.floor(n / 60) + ' ' + labels.hours + (n % 60 ? ' ' + n % 60 + ' ' + labels.minutes : '');
  return (
    <Card className="@container min-w-0 p-3 tablet:p-4">
      {/* Часы хранит состояние редактора: сброс формы после ответа сервера их не трогает. */}
      <form action={action} onReset={(event) => event.preventDefault()} data-week-editor="" className="space-y-3">
        {state.error && (
          <FocusNotice trigger={state}>
            <Alert tone="danger">
              {state.error}
              {state.reauth && <a href={reauthHref} className="ms-2 font-semibold underline">{labels.reauth}</a>}
            </Alert>
          </FocusNotice>
        )}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div className="flex min-w-0 max-w-sm flex-1 basis-56 flex-col gap-1">
            <Label htmlFor="field-timeZone">{labels.zone}</Label>
            <Select id="field-timeZone" name="timeZone" required value={zone} onChange={(e) => setZone(e.target.value)}>
              {zones.map((value) => <option key={value} value={value}>{value}</option>)}
            </Select>
          </div>
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-caption text-secondary-foreground" aria-live="polite">
            <div><dt>{ui.weekDays}</dt><dd className="text-base font-semibold text-foreground tabular-nums">{summary.count} / 7</dd></div>
            {!summary.invalid && <div><dt>{ui.weekHours}</dt><dd className="text-base font-semibold text-label-teal-fg tabular-nums">{format(summary.minutes)}</dd></div>}
          </dl>
        </div>
        <fieldset className="min-w-0 divide-y divide-border border-y border-border">
          <legend className="sr-only">{labels.title}</legend>
          <div aria-hidden className="hidden grid-cols-4 gap-2 py-2 text-caption text-secondary-foreground @2xl:grid">
            <span className="col-start-2">{ui.start}</span><span>{ui.end}</span>
          </div>
          {rows.map((row) => {
            const { day, from, to, on } = row;
            const time = duration(row);
            const invalid = on && !time;
            const hint = 'shift-error-' + day;
            return (
              <div key={day} className={cn('grid grid-cols-2 items-center gap-2 py-2 @2xl:grid-cols-12', !on && 'bg-card-soft')}>
                <label className="col-span-2 flex min-h-control-small cursor-pointer items-center gap-2 text-sm font-medium @2xl:col-span-3">
                  <Checkbox name={'on' + day} checked={on} onChange={(e) => update(day, { on: e.target.checked })} />
                  {labels.days[day]!.day}
                </label>
                {(['from', 'to'] as const).map((key) => (
                  <div key={key} className="min-w-0 @2xl:col-span-3">
                    <span className="mb-1 block text-caption text-secondary-foreground @2xl:hidden" aria-hidden>{key === 'from' ? ui.start : ui.end}</span>
                    <Input type="time" name={key + day} value={key === 'from' ? from : to} required={on} disabled={!on}
                      onChange={(e) => update(day, { [key]: e.target.value })} aria-label={labels.days[day]![key]}
                      aria-invalid={invalid || undefined} aria-describedby={invalid ? hint : undefined}
                      className="min-w-0 px-1 text-sm disabled:text-muted-foreground @md:px-3" />
                  </div>
                ))}
                <span className={cn('col-span-full text-caption font-medium @2xl:col-span-3 @2xl:text-end', on ? 'text-label-teal-fg' : 'text-secondary-foreground')}>
                  {invalid ? <span id={hint} role="alert" className="text-destructive-on-bg">{ui.hours}</span> : on ? format(time) : ui.off}
                </span>
              </div>
            );
          })}
        </fieldset>
        {!summary.count && <p role="alert" className="text-sm text-destructive-on-bg">{ui.zero}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="small" className="h-auto min-h-control-small max-w-full whitespace-normal" disabled={!rows[0]!.on || !duration(rows[0]!)}
            onClick={() => setRows(copyWorkdays)} aria-describedby="copy-week-hint"><Copy aria-hidden className="size-4 shrink-0" />{ui.copy}</Button>
          <p id="copy-week-hint" className="min-w-0 flex-1 basis-64 text-caption text-secondary-foreground">{ui.copyHint}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <SubmitButton disabled={summary.invalid} className="h-auto min-h-control max-w-full whitespace-normal">{labels.save}</SubmitButton>
          {dirty && <Button variant="ghost" className="h-auto min-h-control max-w-full whitespace-normal" onClick={() => { setRows(readWeek(week)); setZone(timeZone); }}>
            <RotateCcw className="size-4" aria-hidden />{ui.revert}
          </Button>}
        </div>
      </form>
    </Card>
  );
}
