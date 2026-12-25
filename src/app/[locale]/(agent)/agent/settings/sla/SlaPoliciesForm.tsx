'use client';

import { useActionState, useCallback, useEffect, useRef, useState, useTransition } from 'react';
import type { Locale } from '@/i18n/locales';
import { formatDateTime, formatWeekday } from '@/i18n/format';
import type { SlaPreview } from '@/modules/hdt/api';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { SaveBar } from '@/ui/components/SaveBar';
import type { SaveBarLabels } from '@/ui/components/SaveBarState';
import { useUnsavedGuard } from '@/ui/components/unsaved-guard';
import type { SlaUi } from './editor';
import { PriorityBadge } from '@/ui/components/PriorityBadge';
import { Card } from '@/ui/components/card';
import { FormField } from '@/ui/components/form-field';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { type PoliciesFormState, type PolicyValues, previewSlaAction, saveSlaPoliciesAction, type TargetsValues } from './actions';
import { PRIORITIES, type PriorityKey } from './editor';
import { useFocusInvalid } from './focus-invalid';
import { HoursMinutes } from './HoursMinutes';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';

// Сроки четырёх приоритетов одной формой с предпросмотром (аудит удобства 06.12.2026, С7; план UX3, решение 0316):
// первый ответ часами и минутами, ошибка порядка сроков у поля приоритета, предпросмотр по несохранённым значениям,
// предупреждение при уходе со страницы с несохранёнными правками. Права и проверку значений держат серверные действия.

export type SlaPoliciesLabels = {
  form: string;
  firstResponse: string;
  hours: string;
  minutes: string;
  hoursOf: string;
  minutesOf: string;
  resolution: string;
  resolutionOf: string;
  resolutionKindOf: string;
  unitMinutes: string;
  unitDays: string;
  clock: string;
  clockBusiness: string;
  clock24x7: string;
  save: string;
  saved: string;
  reauth: string;
  previewTitle: string;
  createdAt: string;
  previewFirst: string;
  previewResolution: string;
  previewOrder: string;
  previewUnavailable: string;
  priorities: Record<PriorityKey, string>;
  targetsTitle: string;
  targetsText: string;
  targetFirst: string;
  targetResolution: string;
  previewCategory: string;
  previewCommon: string;
  categories: { value: string; label: string }[];
};

/** Задержка перед предпросмотром после правки, мс: не по запросу на каждую цифру. */
const PREVIEW_DELAY = 400;

function readValues(form: HTMLFormElement): Record<PriorityKey, PolicyValues> {
  const data = new FormData(form);
  const get = (name: string) => String(data.get(name) ?? '').trim();
  return Object.fromEntries(
    PRIORITIES.map((p) => [
      p,
      {
        hours: get(`${p}.hours`),
        minutes: get(`${p}.minutes`),
        resolution: get(`${p}.resolution`),
        kind: get(`${p}.kind`) === 'days' ? 'days' : 'minutes',
        clock: get(`${p}.clock`) === '24x7' ? '24x7' : 'business',
      },
    ]),
  ) as Record<PriorityKey, PolicyValues>;
}

export function SlaPoliciesForm({
  ui,
  timeZone,
  defaults,
  targets,
  targetMin,
  defaultCreatedAt,
  locale,
  labels,
  bar,
  reauthHref,
}: {
  ui: SlaUi;
  timeZone: string;
  defaults: Record<PriorityKey, PolicyValues>;
  /** Цели "в срок", процентов. */
  targets: TargetsValues;
  targetMin: number;
  /** Местные дата и время обращения для предпросмотра по умолчанию, 'YYYY-MM-DDTHH:mm'. */
  defaultCreatedAt: string;
  locale: Locale;
  labels: SlaPoliciesLabels;
  bar: SaveBarLabels;
  reauthHref: string;
}) {
  const [state, action, pending] = useActionState<PoliciesFormState, FormData>(saveSlaPoliciesAction, {});
  const values = state.values ?? defaults;
  const formRef = useRef<HTMLFormElement>(null);
  useFocusInvalid(formRef, state);
  const [createdAt, setCreatedAt] = useState(defaultCreatedAt);
  const [category, setCategory] = useState('');
  const [preview, setPreview] = useState<SlaPreview | null | undefined>(undefined);
  // Несохранённые правки: число правок и число правок на момент последней отправки. После удачного сохранения
  // правками считается только то, что введено после отправки; после ошибки все правки остаются несохранёнными.
  const [edits, setEdits] = useState(0);
  const [submitted, setSubmitted] = useState(0);
  const dirty = state.saved ? edits > submitted : edits > 0;
  const request = useRef(0);
  const [calculating, startPreview] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const refresh = useCallback(
    (at: string, forCategory: string) => {
      clearTimeout(timer.current);
      const version = ++request.current;
      timer.current = setTimeout(() => {
        const form = formRef.current;
        if (!form) return;
        const input = { createdAt: at, values: readValues(form), category: forCategory };
        startPreview(async () => {
          const result = await previewSlaAction(input);
          if (version === request.current) setPreview(result);
        });
      }, PREVIEW_DELAY);
    },
    [],
  );

  // Первый предпросмотр по сохранённым значениям и после каждого сохранения.
  useEffect(() => {
    refresh(createdAt, category);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- только при открытии и после ответа сервера
  }, [state]);
  useEffect(() => () => clearTimeout(timer.current), []);

  useUnsavedGuard(dirty);

  // День недели, дата и время в поясе календаря поддержки: "пятница, 27.11.2026, 19:00".
  const format = useCallback(
    (iso: string) => {
      const zone = preview?.timeZone;
      const at = new Date(iso);
      return `${formatWeekday(at, locale, zone)}, ${formatDateTime(at, locale, zone)}`;
    },
    [locale, preview?.timeZone],
  );

  return (
    <div className="flex flex-col gap-3">
      {/* Ключ по ответу сервера: после ошибки поля показывают введённые значения, после сохранения сохранённые. */}
      <form
        key={state.saved ?? JSON.stringify(state)}
        ref={formRef}
        action={(data) => {
          setSubmitted(edits);
          action(data);
        }}
        aria-label={labels.form}
        className="flex flex-col gap-3"
        onChange={() => {
          setEdits((count) => count + 1);
          refresh(createdAt, category);
        }}
        onReset={() => {
          setEdits(0);
          setSubmitted(0);
          refresh(createdAt, category);
        }}
      >
        {state.saved && !dirty && <FocusNotice trigger={state}><Alert tone="success">{labels.saved}</Alert></FocusNotice>}
        {state.error && (
          <Alert tone="danger">
            {state.error}
            {state.reauth && (
              <>
                {' '}
                <a href={reauthHref} className="font-semibold underline">
                  {labels.reauth}
                </a>
              </>
            )}
          </Alert>
        )}
        <Card className="min-w-0 divide-y divide-border">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <SectionTitle as="h3" size="sub">{ui.edit}</SectionTitle>
            <a className="inline-flex min-h-control-small items-center text-sm font-medium text-link hover:underline" href="#sla-preview">{labels.previewTitle}</a>
          </div>
          {PRIORITIES.map((p) => {
            const v = values[p];
            const error = state.fieldErrors?.[p];
            const resolutionError = state.resolutionErrors?.[p];
            const name = labels.priorities[p];
            return (
              <div key={p} className="grid min-w-0 items-start gap-3 p-3 @2xl:grid-cols-2 @4xl:grid-cols-12">
                <div className="@2xl:col-span-2 @4xl:col-span-1 @4xl:pt-8"><PriorityBadge priority={p} /></div>
                <fieldset className="flex min-w-0 flex-col gap-1 @4xl:col-span-4">
                  <legend className="mb-1 text-sm font-medium">{labels.firstResponse}</legend>
                  <HoursMinutes id={{ hours: `fr-${p}`, minutes: `frm-${p}` }} name={p} hours={v.hours} minutes={v.minutes} error={error}
                    labels={{ hours: labels.hours, minutes: labels.minutes, hoursOf: labels.hoursOf.replace('{priority}', name), minutesOf: labels.minutesOf.replace('{priority}', name) }} />
                </fieldset>
                <div className="flex min-w-0 flex-col gap-1 @4xl:col-span-4">
                  <Label htmlFor={`res-${p}`}>{labels.resolution}</Label>
                  <div className="flex flex-wrap gap-2">
                    <Input
                      id={`res-${p}`}
                      name={`${p}.resolution`}
                      type="number"
                      min={1}
                      required
                      defaultValue={v.resolution}
                      className="min-w-28 flex-1 px-2"
                      aria-label={labels.resolutionOf.replace('{priority}', name)}
                      aria-invalid={resolutionError ? true : undefined}
                      aria-describedby={resolutionError ? `res-${p}-error` : undefined}
                    />
                    {/* Список единицы занимает ширину своей самой длинной подписи, остальное место у числа. */}
                    <Select name={`${p}.kind`} defaultValue={v.kind} aria-label={labels.resolutionKindOf.replace('{priority}', name)} className="w-auto shrink-0">
                      <option value="minutes">{labels.unitMinutes}</option>
                      <option value="days">{labels.unitDays}</option>
                    </Select>
                  </div>
                  {resolutionError && <p id={`res-${p}-error`} className="text-sm text-destructive-on-bg">{resolutionError}</p>}
                </div>
                <div className="flex min-w-0 flex-col gap-1 @2xl:col-span-2 @4xl:col-span-3">
                  <Label htmlFor={`clock-${p}`}>{labels.clock}</Label>
                  <Select id={`clock-${p}`} name={`${p}.clock`} defaultValue={v.clock}>
                    <option value="business">{labels.clockBusiness}</option>
                    <option value="24x7">{labels.clock24x7}</option>
                  </Select>
                </div>
              </div>
          );
          })}
        </Card>
        <Card className="flex min-w-0 flex-col gap-3 p-3" data-sla-targets="">
          <SectionTitle as="h3" size="sub">{labels.targetsTitle}</SectionTitle>
          <p className="max-w-prose text-sm text-secondary-foreground">{labels.targetsText}</p>
          <div className="grid min-w-0 items-start gap-3 @2xl:grid-cols-2">
            {(['firstResponse', 'resolution'] as const).map((key) => (
              <FormField key={key} name={`targets.${key}`} label={key === 'firstResponse' ? labels.targetFirst : labels.targetResolution} type="number" min={targetMin} max={100} required
                inputClassName="max-w-32 tabular-nums" defaultValue={state.targets?.[key] ?? targets[key]} error={state.targetErrors?.[key]} />
            ))}
          </div>
        </Card>
        <SaveBar labels={bar}>
          <SubmitButton disabled={pending}>{labels.save}</SubmitButton>
        </SaveBar>
      </form>

      <section aria-labelledby="sla-preview" className="flex flex-col gap-2 rounded-card border border-border bg-card p-4">
        <SectionTitle as="h3" size="sub" id="sla-preview" className="scroll-mt-20">
          {labels.previewTitle}
        </SectionTitle>
        <p className="text-sm text-secondary-foreground">{ui.previewHint} <strong className="font-medium text-foreground">{timeZone}</strong></p>
        <div className="flex max-w-xs flex-col gap-1">
          <Label htmlFor="sla-preview-created">{labels.createdAt}</Label>
          <Input
            id="sla-preview-created"
            type="datetime-local"
            value={createdAt}
            onChange={(event) => {
              setCreatedAt(event.target.value);
              refresh(event.target.value, category);
            }}
          />
          <Label htmlFor="sla-preview-category" className="mt-2">{labels.previewCategory}</Label>
          <Select id="sla-preview-category" value={category} onChange={(event) => {
            setCategory(event.target.value);
            refresh(createdAt, event.target.value);
          }}>
            <option value="">{labels.previewCommon}</option>
            {labels.categories.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </Select>
        </div>
        <span role="status" className="text-sm text-secondary-foreground empty:hidden">{calculating && ui.checking}</span>
        {preview === null && <p className="text-sm text-secondary-foreground">{labels.previewUnavailable}</p>}
        {preview && (
          <ul className="divide-y divide-border text-sm tabular-nums" aria-busy={calculating}>
            {PRIORITIES.map((p) => {
              const row = preview.priorities[p];
              return (
                <li key={p} data-preview={p} className="flex items-start gap-3 py-2">
                  <PriorityBadge priority={p} />
                  <dl className="grid min-w-0 flex-1 gap-2 @md:grid-cols-2">
                    <div>
                      <dt className="text-caption text-secondary-foreground">{labels.previewFirst}</dt>
                      <dd data-due="first">
                        {format(row.firstResponse)}
                        {row.firstAfterResolution && <span className="ms-2 text-destructive-on-bg">{labels.previewOrder}</span>}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-caption text-secondary-foreground">{labels.previewResolution}</dt>
                      <dd data-due="resolution">{format(row.resolution)}</dd>
                    </div>
                  </dl>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
