'use client';

import { FocusNotice } from '@/ui/components/FocusNotice';
import { BASE, ruleQuery, type ruleFilters } from './directory';
import { PriorityBadge } from '@/ui/components/PriorityBadge';
import { SectionTitle } from '@/ui/components/typography';
import { ListChecks, Plus, X, FlaskConical } from 'lucide-react';
import { type ReactNode, useRef, useState, useTransition } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { ActionRows, type ActionRowsLabels, type ActionRowsOptions, fill, type Option, RowIssues } from './ActionRows';
import { type DryRunView, dryRunRuleAction, type RuleFormState, saveRuleAction, searchRuleOrgsAction } from './actions';
import { type ConditionDraft, FIELD_OPS, type Issue, type IssueCode, issuesAt, kindOf, otherIssues, payloadOf, type RuleDraft } from './rule-draft';
import { Link } from '@/i18n/navigation';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { useEditorDraft } from '@/ui/components/editor-draft';
import { EditorDraftNotice, type EditorDraftLabels } from '@/ui/components/editor-draft-notice';

// Редактор правила автоматизации (FR-AUTO-01, 08; экран "Правило автоматизации" раздела 8.12 ТЗ). Правило читается
// как предложение: КОГДА событие, ЕСЛИ условия, ТО действия. Правило хранится в состоянии компонента и уходит на
// сервер одной строкой JSON; проверяет его только сервер, отказ возвращается с путём до строки. Значения выбираются
// из списков, идентификаторы руками не вводятся. Тексты приходят свойствами: каталог сообщений в браузер не идёт.

export type { Option } from './ActionRows';

export type RuleEditorOptions = ActionRowsOptions & {
  events: Option[];
  fields: Option[];
  /** Значения условий по полю: списки и теги. У организаций здесь названия уже выбранных. */
  values: Record<string, Option[]>;
  workTime: Option[];
};

export type RuleEditorLabels = ActionRowsLabels & {
  maxActions: number;
  maxConditions: number;
  ui: Record<'preview' | 'trigger' | 'conditions' | 'actions' | 'quick' | 'up' | 'down' | 'limit' | 'noOptions' | 'conditionLimit'
    | 'reply' | 'internal' | 'stopHelp' | 'stops' | 'active' | 'dirty' | 'undo' | 'back' | 'log' | 'allEvents' | 'example'
    | 'hours' | 'missing' | 'testing' | 'newOff' | 'summary' | 'and' | 'or' | 'testHint' | 'silentHint' | 'lock' | 'priorityPreset' | 'independent' | 'pickHint', string>;
  name: string;
  nameHint: string;
  when: string;
  event: string;
  hours: string;
  hoursHint: string;
  if: string;
  match: string;
  matchAll: string;
  matchAny: string;
  noConditions: string;
  then: string;
  addCondition: string;
  /** Шаблоны с {n}: номер строки. */
  conditionRow: string;
  removeCondition: string;
  field: string;
  operator: string;
  addValue: string;
  add: string;
  /** Шаблон с {name}. */
  removeValue: string;
  words: string;
  hoursValue: string;
  rating: string;
  orgSearch: string;
  orgFind: string;
  orgEmpty: string;
  /** Шаблон с {name}. */
  orgAdd: string;
  stop: string;
  save: string;
  newDisabled: string;
  reauth: string;
  draft: EditorDraftLabels;
  ops: Record<string, string>;
  issues: Record<IssueCode | 'name' | 'actions' | 'conditions' | 'general', string>;
  /** open: подпись ссылки на обращение для чтения с экрана, шаблон с {ref}. */
  dry: { title: string; scopeHint: string; run: string; count: string; none: string; matches: string; would: string; safe: string; more: string; open: string };
};

type Props = {
  filters: ReturnType<typeof ruleFilters>;
  enabled?: boolean;
  initial: RuleDraft;
  options: RuleEditorOptions;
  labels: RuleEditorLabels;
  /** Вход заново с возвратом на эту страницу: для ошибки "вход не свежий". */
  reauthHref: string;
  /** Состояние правила рядом с названием: метка для существующего, пояснение для нового. */
  state: ReactNode;
  /** Предустановленное правило: событие не меняется, под полем это пояснение. */
  eventLock?: string | null;
  /** Ключ черновика несохранённой правки на устройстве (HDW1, У3). */
  draftKey: string;
};

const RATINGS = ['1', '2', '3', '4', '5'];

/** Выбранные значения метками, у каждой кнопка "убрать". */
function Picked({ label, values, nameOf, onChange, labels }: { label: string; values: string[]; nameOf: (value: string) => string; onChange: (values: string[]) => void; labels: RuleEditorLabels }) {
  if (values.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1" aria-label={label}>
      {values.map((value) => (
        <li key={value} data-picked className="inline-flex max-w-full items-center gap-1 rounded-chip bg-selected ps-2.5 text-sm font-semibold text-selected-foreground">
          <span className="break-all">{nameOf(value)}</span>
          <button
            type="button"
            aria-label={fill(labels.removeValue, { name: nameOf(value) })}
            onClick={() => onChange(values.filter((item) => item !== value))}
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-chip outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-4" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Выбранные значения метками, список и кнопка "добавить": замена множественному выбору, удобная с клавиатуры. */
function MultiPick({
  label,
  options,
  values,
  onChange,
  labels,
  invalid,
  describedBy,
}: {
  label: string;
  options: Option[];
  values: string[];
  onChange: (values: string[]) => void;
  labels: RuleEditorLabels;
  invalid: boolean;
  describedBy: string | undefined;
}) {
  // Значение сначала выбирается в списке, затем добавляется кнопкой: стрелки в закрытом списке ничего не добавляют сами.
  const [pick, setPick] = useState('');
  const left = options.filter((option) => !values.includes(option.value));
  const nameOf = (value: string) => options.find((option) => option.value === value)?.label ?? labels.unknown;
  return (
    <div className="flex flex-col gap-2">
      <Picked label={label} values={values} nameOf={nameOf} onChange={onChange} labels={labels} />
      <div className="flex flex-wrap gap-2">
        <Select aria-label={label} aria-invalid={invalid || undefined} aria-describedby={describedBy} value={pick}
          ref={field => { field?.setCustomValidity(pick ? labels.ui.pickHint : ''); }} className="min-w-0 flex-1" onChange={(event) => setPick(event.target.value)}>
          <option value="">{options.length ? labels.pick : labels.ui.noOptions}</option>
          {left.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
        <Button
          variant="secondary"
          aria-label={`${label}: ${labels.addValue}`}
          disabled={!left.some((option) => option.value === pick)}
          onClick={() => {
            onChange([...values, pick]);
            setPick('');
          }}
        >
          <Plus className="size-4" aria-hidden />
          {labels.add}
        </Button>
      </div>
      {pick && <p className="text-caption text-label-orange-fg">{labels.ui.pickHint}</p>}
    </div>
  );
}

/** Организации условия: поиск по названию и ИНН на сервере, найденное добавляется кнопкой. */
function OrgPick({
  label,
  known,
  values,
  onChange,
  onKnown,
  labels,
  describedBy,
}: {
  label: string;
  known: Option[];
  values: string[];
  onChange: (values: string[]) => void;
  onKnown: (found: Option[]) => void;
  labels: RuleEditorLabels;
  describedBy: string | undefined;
}) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Option[] | null>(null);
  const [pending, start] = useTransition();
  const nameOf = (value: string) => known.find((option) => option.value === value)?.label ?? labels.unknown;
  const search = () =>
    start(async () => {
      const list = await searchRuleOrgsAction(query);
      onKnown(list);
      setFound(list);
    });
  return (
    <div className="flex flex-col gap-2">
      <Picked label={label} values={values} nameOf={nameOf} onChange={onChange} labels={labels} />
      <div className="flex flex-wrap gap-2">
        <Input
          type="search"
          aria-label={`${label}: ${labels.orgSearch}`}
          aria-describedby={describedBy}
          placeholder={labels.orgSearch}
          value={query}
          maxLength={100}
          className="min-w-0 flex-1"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            // Enter в поле поиска ищет, а не сохраняет правило.
            event.preventDefault();
            search();
          }}
        />
        <Button variant="secondary" disabled={pending} onClick={search}>
          {labels.orgFind}
        </Button>
      </div>
      <div role="status">
        {found !== null && found.length === 0 && <p className="text-sm text-muted-foreground">{labels.orgEmpty}</p>}
        {found !== null && found.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {found
              .filter((option) => !values.includes(option.value))
              .map((option) => (
                <li key={option.value}>
                  <Button variant="secondary" size="small" aria-label={fill(labels.orgAdd, { name: option.label })} onClick={() => onChange([...values, option.value])}>
                    <Plus className="size-4" aria-hidden />
                    {option.label}
                  </Button>
                </li>
              ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function RuleEditor({ filters, enabled, initial, options, labels, reauthHref, state, eventLock, draftKey }: Props) {
  const [draft, updateDraft] = useState<RuleDraft>(initial);
  const { ui } = labels;
  // Несохранённая правка: предупреждение при уходе и копия на устройстве, которую редактор предложит вернуть (HDW1, У3).
  const unsaved = useEditorDraft(draftKey, draft, initial);
  const [orgs, setOrgs] = useState<Option[]>(options.values.org ?? []);
  const [feedback, setFeedback] = useState<RuleFormState>({});
  const [dry, setDry] = useState<DryRunView | null>(null);
  const [saving, startSave] = useTransition();
  const [running, startDry] = useTransition();
  /** Ключи строк условий: следующий свободный номер. Только что добавленная строка получает фокус. */
  const nextKey = useRef(Math.max(0, ...initial.conditions.map((row) => row.key)) + 1);
  const [pickerVersion, resetPickers] = useState(0);
  const [added, setAdded] = useState<string | null>(null);

  const issues: readonly Issue[] = feedback.issues ?? [];
  const general = otherIssues(issues, draft.conditions.length, draft.actions.length);
  // Прогон и ошибки относятся только к проверенному снимку. Во время запроса поля заблокированы.
  const setDraft = (value: Parameters<typeof updateDraft>[0]) => {
    setDry(null);
    if (feedback.issues || (feedback.error && !feedback.reauth)) setFeedback({});
    updateDraft(value);
  };
  const patch = (change: Partial<RuleDraft>) => setDraft((current) => ({ ...current, ...change }));
  const patchCondition = (key: number, change: Partial<ConditionDraft>) =>
    setDraft((current) => ({ ...current, conditions: current.conditions.map((row) => (row.key === key ? { ...row, ...change } : row)) }));
  const valuesOf = (field: string): Option[] => (field === 'org' ? orgs : (options.values[field] ?? []));

  const addCondition = (field = 'priority', preset = false) => {
    const key = nextKey.current++;
    setAdded(`c${key}`);
    setDraft((current) => ({ ...current, conditions: [...current.conditions, { key, field, op: FIELD_OPS[kindOf(field)][0], values: preset && field === 'priority' ? ['p1'] : [], text: '' }] }));
  };
  const changeField = (key: number, field: string) => {
    const kind = kindOf(field);
    patchCondition(key, { field, op: FIELD_OPS[kind][0], values: [], text: kind === 'work' ? 'working' : kind === 'flag' ? (options.values[field]?.[0]?.value ?? '') : '' });
  };

  const save = () =>
    startSave(async () => {
      // Успех уводит на страницу правила; сюда возвращается только отказ, и тогда черновик на устройстве пишется снова:
      // после "Войти заново" редактор предложит вернуть правку.
      unsaved.clear();
      const result = await saveRuleAction(JSON.stringify(payloadOf(draft)), filters);
      if (result.error || result.issues) unsaved.keep();
      setFeedback(result);
    });
  const restore = () => {
    const value = unsaved.restore();
    if (!value) return;
    nextKey.current = Math.max(nextKey.current, ...value.conditions.map((row) => row.key + 1));
    resetPickers(current => current + 1);
    setDraft(value);
  };
  const dryRun = () =>
    startDry(async () => {
      const { result, ...rest } = await dryRunRuleAction(JSON.stringify(payloadOf(draft)));
      setFeedback(rest);
      setDry(result ?? null);
    });

  const nameIssues = issuesAt(issues, 'name');
  const hoursIssues = issuesAt(issues, 'hours');
  const eventIssues = issuesAt(issues, 'event');
  const atLimit = draft.conditions.length >= labels.maxConditions;
  const badge = 'inline-flex size-6 items-center justify-center rounded-control bg-selected text-sm font-semibold text-selected-foreground';
  const heading = 'flex items-center gap-2';
  const warning = 'rounded-control bg-label-orange-bg px-3 py-2 text-sm text-label-orange-fg';

  return (
    <form
      data-rule-editor=""
      className="@container flex min-w-0 flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!running && !saving) save();
      }}
    >
      {unsaved.pending && <EditorDraftNotice savedOn={unsaved.pending.savedOn} labels={labels.draft} onRestore={restore} onDiscard={unsaved.discard} />}
      {feedback.error && <FocusNotice trigger={feedback}>
        <Alert tone="danger">
          {feedback.error}
          {feedback.reauth && (
            <>
              {' '}
              <a href={reauthHref} className="font-semibold underline">
                {labels.reauth}
              </a>
            </>
          )}
          {general.length > 0 && (
            <>
              {' '}
              {[...new Set(general.map((issue) => (issue.path === 'actions' ? labels.issues.actions : issue.path === 'conditions.items' ? labels.issues.conditions : labels.issues.general)))].join(' ')}
            </>
          )}
        </Alert>
      </FocusNotice>}
      <fieldset disabled={saving || running} className="grid min-w-0 gap-3">
        <Card className="flex min-w-0 flex-wrap items-center justify-between gap-3 p-3 tablet:p-4">
          <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1">
            <Label htmlFor="rule-name">{labels.name}</Label>
            <Input
              id="rule-name"
              placeholder={ui.example}
              value={draft.name}
              maxLength={options.nameMax}
              aria-invalid={nameIssues.length > 0 || undefined}
              aria-describedby={nameIssues.length > 0 ? 'rule-name-hint rule-name-error' : 'rule-name-hint'}
              onChange={(event) => patch({ name: event.target.value })}
            />
            <p id="rule-name-hint" className="text-sm text-muted-foreground">
              {labels.nameHint}
            </p>
            <RowIssues id="rule-name-error" codes={nameIssues} labels={labels} fallback="name" />
          </div>

          <div className="grid min-w-0 gap-2 text-sm">
            {initial.ruleId ? <>
              <div className="flex flex-wrap items-center gap-3">
                <fieldset className="min-w-0" disabled={unsaved.dirty}>{state}</fieldset>
                <a className="text-link hover:underline" href="#rule-log">{ui.log}</a>
              </div>
              {unsaved.dirty && <p className="max-w-xs text-caption text-secondary-foreground">{ui.lock}</p>}
            </> : <p className="max-w-xs rounded-control bg-card-soft px-3 py-2 text-secondary-foreground">{ui.newOff}</p>}
          </div>
        </Card>
        <div className="grid min-w-0 items-start gap-3 @4xl:grid-cols-3">
          <div className="grid min-w-0 gap-3 @4xl:col-span-2">
            <Card className="min-w-0 p-3 tablet:p-4">
              <section aria-labelledby="rule-when" className="flex min-w-0 flex-col gap-3">
                <SectionTitle id="rule-when" className={heading}>
                  <span className={badge} aria-hidden>1</span>{ui.trigger}
                </SectionTitle>
                <div className="flex flex-wrap items-start gap-3">
                  <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
                    <Label htmlFor="rule-event">{labels.event}</Label>
                    <Select
                      id="rule-event"
                      value={draft.event}
                      disabled={Boolean(eventLock)}
                      aria-invalid={eventIssues.length > 0 || undefined}
                      aria-describedby={[eventLock ? 'rule-event-lock' : '', eventIssues.length > 0 ? 'rule-event-error' : ''].filter(Boolean).join(' ') || undefined}
                      onChange={(event) => patch({ event: event.target.value, isStop: event.target.value === 'no_activity' ? false : draft.isStop })}
                    >
                      {options.events.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                    {eventLock && (
                      <p id="rule-event-lock" className="text-sm text-muted-foreground">
                        {eventLock}
                      </p>
                    )}
                    <RowIssues id="rule-event-error" codes={eventIssues} labels={labels} />
                  </div>
                  {draft.event === 'no_activity' && (
                    <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
                      <Label htmlFor="rule-hours">{labels.hours}</Label>
                      <Input
                        id="rule-hours"
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={8760}
                        value={draft.hours}
                        aria-invalid={hoursIssues.length > 0 || undefined}
                        aria-describedby={hoursIssues.length > 0 ? 'rule-hours-hint rule-hours-error' : 'rule-hours-hint'}
                        onChange={(event) => patch({ hours: event.target.value })}
                      />
                      <p id="rule-hours-hint" className="text-sm text-muted-foreground">
                        {labels.hoursHint}
                      </p>
                      <RowIssues id="rule-hours-error" codes={hoursIssues} labels={labels} />
                    </div>
                  )}
                </div>
              </section>
            </Card>
            <Card className="@container/conditions min-w-0 p-3 tablet:p-4">
              <section aria-labelledby="rule-if" className="flex min-w-0 flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <SectionTitle id="rule-if" className={heading}>
                    <span className={badge} aria-hidden>2</span>{ui.conditions}
                    <span className="text-caption font-normal text-muted-foreground tabular-nums">{draft.conditions.length}/{labels.maxConditions}</span>
                  </SectionTitle>
                  <Select aria-label={labels.match} value={draft.match} className="w-auto max-w-full" onChange={(event) => patch({ match: event.target.value === 'any' ? 'any' : 'all' })}>
                    <option value="all">{labels.matchAll}</option>
                    <option value="any">{labels.matchAny}</option>
                  </Select>
                </div>
                {!draft.conditions.length && <p className={warning}>{ui.allEvents}</p>}
                <div role="group" aria-label={ui.quick} className="flex flex-wrap items-center gap-1">
                  <span className="me-1 text-caption text-secondary-foreground">{ui.quick}</span>
                  {['priority', 'status', 'text', 'org'].map(field =>
                    <Button key={field} variant="secondary" size="small" disabled={atLimit}
                      className="h-auto min-h-control-small max-w-full gap-1 px-2 whitespace-normal" onClick={() => addCondition(field, true)}>
                      <Plus className="size-3" aria-hidden />{field === 'priority' ? ui.priorityPreset : options.fields.find(item => item.value === field)?.label}
                    </Button>)}
                </div>
                <ol className="flex min-w-0 flex-col gap-2 empty:hidden">
                  {draft.conditions.map((row, index) => {
                    const rowName = fill(labels.conditionRow, { n: index + 1 });
                    const codes = issuesAt(issues, `conditions.items.${index}`);
                    const errorId = `rule-condition-${row.key}-error`;
                    const describedBy = codes.length > 0 ? errorId : undefined;
                    const kind = kindOf(row.field);
                    const valueLabel = `${rowName}: ${labels.value}`;
                    return (
                      <li key={row.key} data-condition={index + 1} className="flex min-w-0 flex-col gap-2 rounded-control border border-border bg-card-soft p-3">
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="rounded-control bg-selected px-2 py-1 text-caption font-semibold text-selected-foreground">
                            {index > 0 && (draft.match === 'all' ? ui.and : ui.or) + ' '}{rowName}
                          </span>
                          <Button variant="ghost" size="icon" aria-label={fill(labels.removeCondition, { n: index + 1 })} onClick={() => patch({ conditions: draft.conditions.filter((item) => item.key !== row.key) })}>
                            <X className="size-4" aria-hidden />
                          </Button>
                        </div>
                        <div className="grid min-w-0 gap-2 @md/conditions:grid-cols-2">
                          <div className="grid min-w-0 gap-1">
                          <span className="text-caption font-medium">{labels.field}</span>
                          <Select
                            aria-label={`${rowName}: ${labels.field}`}
                            value={row.field}
                            autoFocus={added === `c${row.key}`}
                            className="min-w-0"
                            onChange={(event) => changeField(row.key, event.target.value)}
                          >
                            {options.fields.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </Select>
                          </div>
                          <div className="grid min-w-0 gap-1">
                          <span className="text-caption font-medium">{labels.operator}</span>
                          <Select aria-label={`${rowName}: ${labels.operator}`} value={row.op} className="min-w-0" onChange={(event) => patchCondition(row.key, { op: event.target.value })}>
                            {FIELD_OPS[kind].map((op) => (
                              <option key={op} value={op}>
                                {labels.ops[op]}
                              </option>
                            ))}
                          </Select>
                          </div>
                        </div>
                        <span className="text-caption font-medium">{kind === 'words' ? labels.words : kind === 'hours' ? labels.hoursValue : kind === 'rating' ? labels.rating : labels.value}</span>
                        {row.field === 'org' ? (
                          <OrgPick
                            label={valueLabel}
                            known={orgs}
                            values={row.values}
                            labels={labels}
                            describedBy={describedBy}
                            onChange={(values) => patchCondition(row.key, { values })}
                            onKnown={(found) => setOrgs((current) => [...current, ...found.filter((option) => !current.some((item) => item.value === option.value))])}
                          />
                        ) : kind === 'list' || kind === 'tags' ? (
                          <MultiPick key={row.field + pickerVersion} label={valueLabel} options={valuesOf(row.field)} values={row.values} labels={labels} invalid={codes.length > 0} describedBy={describedBy} onChange={(values) => patchCondition(row.key, { values })} />
                        ) : kind === 'words' ? (
                          <Input
                            aria-label={`${rowName}: ${labels.words}`}
                            placeholder={labels.words}
                            value={row.text}
                            maxLength={600}
                            aria-invalid={codes.length > 0 || undefined}
                            aria-describedby={describedBy}
                            onChange={(event) => patchCondition(row.key, { text: event.target.value })}
                          />
                        ) : kind === 'hours' ? (
                          <Input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            max={8760}
                            step="any"
                            aria-label={`${rowName}: ${labels.hoursValue}`}
                            placeholder={labels.hoursValue}
                            value={row.text}
                            aria-invalid={codes.length > 0 || undefined}
                            aria-describedby={describedBy}
                            onChange={(event) => patchCondition(row.key, { text: event.target.value })}
                          />
                        ) : (
                          <Select
                            aria-label={kind === 'rating' ? `${rowName}: ${labels.rating}` : valueLabel}
                            value={row.text}
                            aria-invalid={codes.length > 0 || undefined}
                            aria-describedby={describedBy}
                            onChange={(event) => patchCondition(row.key, { text: event.target.value })}
                          >
                            {kind === 'rating' && <option value="">{labels.pick}</option>}
                            {(kind === 'rating' ? RATINGS.map((value) => ({ value, label: value })) : kind === 'flag' ? valuesOf(row.field) : options.workTime).map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </Select>
                        )}
                        <RowIssues id={errorId} codes={codes} labels={labels} />
                      </li>
                    );
                  })}
                </ol>
                <Button variant="secondary" size="small" className="self-start" disabled={atLimit} onClick={() => addCondition()}>
                  <Plus className="size-4" aria-hidden />
                  {atLimit ? ui.conditionLimit : labels.addCondition}
                </Button>
              </section>
            </Card>
            <Card className="@container/steps min-w-0 p-3 tablet:p-4">
              <section aria-labelledby="rule-then" className="flex min-w-0 flex-col gap-3">
                <SectionTitle id="rule-then" className={heading}>
                  <span className={badge} aria-hidden>3</span>{ui.actions}
                  <span className="text-caption font-normal text-muted-foreground tabular-nums">{draft.actions.length}/{labels.maxActions}</span>
                </SectionTitle>
                <ActionRows rows={draft.actions} options={options} labels={labels} issues={issues}
                  sequence={{ max: labels.maxActions, up: ui.up, down: ui.down, quick: ui.quick, noOptions: ui.noOptions, limit: ui.limit }}
                  onChange={(actions) => patch({ actions })} />
                {draft.event === 'no_activity' ? <p className="text-sm text-secondary-foreground">{ui.independent}</p> :
                  <div className="border-t border-border pt-2">
                    <label className="inline-flex min-h-control items-center gap-3 text-sm font-medium">
                      <input type="checkbox" checked={draft.isStop} aria-describedby="stop-hint" className="size-5 shrink-0 accent-primary" onChange={(event) => patch({ isStop: event.target.checked })} />
                      {labels.stop}
                    </label>
                    <p id="stop-hint" className="text-caption text-secondary-foreground">{ui.stopHelp}</p>
                  </div>}
              </section>
            </Card>
          </div>
          <div className="grid min-w-0 gap-3 @4xl:sticky @4xl:top-20">
            <Card className="grid min-w-0 gap-3 p-3 text-sm wrap-anywhere tablet:p-4" data-rule-preview="">
              <SectionTitle className={heading}><ListChecks className="size-5 text-link" aria-hidden />{ui.preview}</SectionTitle>
              <div className="grid min-w-0 gap-3">
                <div>
                  <p className="text-caption font-semibold text-secondary-foreground">{labels.when}</p>
                  <p className="font-medium">{options.events.find(item => item.value === draft.event)?.label}
                    {draft.event === 'no_activity' && ' · ' + (draft.hours ? draft.hours + ' ' + ui.hours : ui.missing)}
                  </p>
                </div>
                <div className="border-t border-border pt-2">
                  <p className="text-caption font-semibold text-secondary-foreground">{labels.if}{draft.conditions.length > 1 && ' · ' + (draft.match === 'all' ? labels.matchAll : labels.matchAny)}</p>
                  {!draft.conditions.length && <p className="text-label-orange-fg">{ui.allEvents}</p>}
                  <ul className="grid min-w-0 gap-1">
                    {draft.conditions.map(row => {
                      const kind = kindOf(row.field);
                      const value = kind === 'list' || kind === 'tags'
                        ? row.values.map(id => valuesOf(row.field).find(option => option.value === id)?.label ?? labels.unknown).join(', ')
                        : kind === 'flag' || kind === 'work'
                          ? (kind === 'work' ? options.workTime : valuesOf(row.field)).find(item => item.value === row.text)?.label
                          : row.text.trim();
                      return <li key={row.key}>
                        {options.fields.find(item => item.value === row.field)?.label} {row.op === 'is' ? '=' : labels.ops[row.op]}{' '}
                        {row.field === 'priority' && row.values.length ? row.values.map(id => <PriorityBadge className="me-1" key={id} priority={id} />)
                          : value ? <strong className="font-semibold">{value}{kind === 'hours' && ' ' + ui.hours}</strong> : <span className="text-label-orange-fg">{ui.missing}</span>}
                      </li>;
                    })}
                  </ul>
                </div>
                <div className="border-t border-border pt-2">
                  <p className="text-caption font-semibold text-secondary-foreground">{labels.then}</p>
                  {!draft.actions.length && <p className="text-secondary-foreground">{labels.noActions}</p>}
                  <ol className="grid min-w-0 gap-2" aria-label={ui.summary}>
                    {draft.actions.map((row, index) => {
                      const notify = options.notify;
                      const items = row.action === 'notify' && notify ? [notify.oncall, ...notify.roles, ...notify.staff] : options.actionValues[row.action];
                      const value = row.action === 'add_note' ? row.text.trim() : row.action === 'snooze' ? row.value && row.value + ' ' + ui.hours
                        : items?.find(item => item.value === row.value)?.label;
                      return <li key={row.key} className="flex min-w-0 gap-2">
                        <span className="shrink-0 font-semibold text-link tabular-nums">{index + 1}.</span>
                        <div className="min-w-0">
                          {options.actions.find(item => item.value === row.action)?.label ?? labels.unknown}
                          {labels.actionValues[row.action] && (value ? <p className="line-clamp-3 font-semibold">{value}</p> : <p className="text-label-orange-fg">{ui.missing}</p>)}
                        </div>
                      </li>;
                    })}
                  </ol>
                </div>
              </div>
              {draft.actions.some(row => row.action === 'reply_template') && <p data-rule-auto-reply="" className={warning}>{ui.reply}</p>}
              {draft.actions.some(row => row.action === 'add_note') && <p className="text-label-teal-fg">{ui.internal}</p>}
              {draft.isStop && draft.event !== 'no_activity' && <p className="rounded-control bg-selected p-2 text-selected-foreground">{ui.stops}</p>}
            </Card>
            <Card className="min-w-0 p-3 tablet:p-4">
              <section aria-labelledby="rule-dry" className="flex min-w-0 flex-col gap-3 wrap-anywhere">
                <SectionTitle id="rule-dry" className={heading}><FlaskConical className="size-5 text-link" aria-hidden />{labels.dry.title}</SectionTitle>
                <p className="text-sm text-secondary-foreground">{draft.event === 'no_activity' ? ui.silentHint : ui.testHint}</p>
                <Button variant="secondary" className="h-auto min-h-control whitespace-normal" disabled={running || saving} onClick={event => { if (event.currentTarget.form?.reportValidity()) dryRun(); }}>
                  {running ? ui.testing : labels.dry.run}
                </Button>
                <p className="text-caption text-secondary-foreground">{labels.dry.safe}</p>
                <div role="status" data-dry-result className="flex flex-col gap-3 empty:hidden">
                  {dry && (
                    <>
                      <p className="text-sm text-secondary-foreground" data-dry-basis>
                        {dry.basis}
                      </p>
                      <p className="font-semibold">{fill(labels.dry.count, { count: dry.count })}</p>
                      {dry.count === 0 ? (
                        <p className="text-sm text-secondary-foreground">{labels.dry.none}</p>
                      ) : (
                        <ul className="flex max-h-80 flex-col gap-3 overflow-y-auto pe-1" tabIndex={0} aria-label={labels.dry.matches}>
                          {dry.matches.map((match) => (
                            <li key={match.number} data-dry-match={match.number} className="flex flex-col gap-1 text-sm">
                              <span className="flex flex-wrap gap-x-3">
                                {/* Новая вкладка: несохранённое правило в редакторе остаётся на месте (HDW1, У5). */}
                                <Link href={ticketPath(match.number, 'agent')} target="_blank" rel="noopener" className="font-semibold text-link underline-offset-2 hover:underline" aria-label={fill(labels.dry.open, { ref: formatTicketRef(match.number) })}>
                                  {formatTicketRef(match.number)}
                                </Link>
                                <PriorityBadge priority={match.priority.toLowerCase()} />
                                <span className="break-all">{match.orgName}</span>
                              </span>
                              <span className="text-secondary-foreground">
                                {labels.dry.would}: {match.actions.join('; ')}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {dry.count > dry.matches.length && <p className="text-sm text-muted-foreground">{fill(labels.dry.more, { shown: dry.matches.length, count: dry.count })}</p>}
                    </>
                  )}
                </div>
              </section>
            </Card>
          </div>
        </div>
        <Card className="flex min-w-0 flex-wrap items-center gap-2 p-3">
          {enabled && unsaved.dirty && <p className="w-full text-sm text-label-orange-fg">{ui.active}</p>}
          {/* submit-plain: переход блокирует повторное сохранение */}
          <Button type="submit" disabled={saving || running}>{labels.save}</Button>
          {unsaved.dirty && <>
            <Button variant="ghost" className="h-auto min-h-control max-w-full whitespace-normal" onClick={() => {
              unsaved.discard();
              resetPickers(current => current + 1);
              setDraft(initial);
              setFeedback({});
            }}>{ui.undo}</Button>
            <span className="text-caption text-secondary-foreground">{ui.dirty}</span>
          </>}
          <Link href={BASE + ruleQuery(filters)} className="ms-auto inline-flex min-h-control items-center px-2 text-sm text-link hover:underline">{ui.back}</Link>
        </Card>
      </fieldset>
    </form>
  );
}
