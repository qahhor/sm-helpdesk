'use client';

import { useState, useTransition, type ReactNode } from 'react';
import type { Checklist, Flow, ScriptScope } from '@/modules/hdr/api/contact-scripts';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Label } from '@/ui/components/label';
import { Card } from '@/ui/components/card';
import { Select } from '@/ui/components/select';
import { Textarea } from '@/ui/components/textarea';
import { Input } from '@/ui/components/input';
import { TextLink } from '@/ui/components/TextLink';
import { saveScript } from './script-actions';

type Lang = keyof Flow[number]['prompt'];
type Version = {
  id: string;
  revision: number;
  status: string;
  scope: ScriptScope;
  checklist: Checklist;
  steps: Flow;
  owner: string;
  mine: boolean;
  strictEvidence?:boolean;
  review?: string[][];
  created: string;
};
type Props = {
  title: string;
  goal: string;
  admin: boolean;
  template: Flow;
  evidenceLabel:string;
  formatLabel: string;
  formats: [NonNullable<Flow[number]['input']>, string][];
  commandId: string;
  locale: Lang;
  decisions: readonly string[];
  ends: readonly string[];
  versions: Version[];
  defaultChecklist: Checklist;
  opening: readonly (keyof Checklist)[];
  closing: readonly (keyof Checklist)[];
  requirements: readonly Checklist[keyof Checklist][];
  criteria: string[];
  texts: Record<string, string>;
  modules: [string, string][];
  links: [number, string][];
};
const languages = ['ru', 'uz', 'en'] as const;
const blank = { ru: '', uz: '', en: '' };
const filters = {
  channel: ['phone', 'chat'],
  direction: ['in', 'out'],
  line: ['agent_l1', 'agent_l2', 'sales', 'care', 'admin'],
  ticketType: ['bug', 'question', 'service_request'],
  category: ['A', 'B', 'C', 'D'],
  moduleId: [],
};
function ScriptForm({
  children,
  label,
  command,
  t,
  disabled = false,
}: {
  children?: ReactNode;
  label: string;
  command: (form: FormData) => unknown;
  t: Props['texts'];
  disabled?: boolean;
}) {
  const [problem, report] = useState<string[]>([]);
  const [busy, start] = useTransition();
  return (
    <form
      className="grid min-w-0 gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || disabled) return;
        const input = command(new FormData(event.currentTarget));
        report([]);
        start(async () => report(await saveScript(input)));
      }}
    >
      {children}
      {problem.length > 0 && (
        <Alert tone="danger">
          {problem[1]} {t[problem[0]]}
        </Alert>
      )}
      <SubmitButton className="max-w-full justify-self-start whitespace-normal" disabled={disabled || busy} aria-busy={busy}>
        {label}
      </SubmitButton>
    </form>
  );
}

function Rehearsal({ version: v, props }: { version: Version; props: Props }) {
  const { texts: t, goal } = props;
  const [lang, setLang] = useState(props.locale);
  const [path, move] = useState<string[]>([]);
  const [completed, setCompleted] = useState<string[][]>(v.review ?? []);
  const covered = new Set<string>();
  function walk(choices: string[], mark = false) {
    let key = 'start';
    for (const c of choices) {
      if (mark) covered.add(key + '.' + c);
      key = v.steps.find((s) => s.key === key)!.routes[c];
    }
    return key;
  }
  for (const choices of completed) walk(choices, true);
  const id = walk(path);
  const step = v.steps.find((s) => s.key === id);
  const count = v.steps.reduce((sum, s) => sum + Object.keys(s.routes).length, 0);
  const missing = v.steps.flatMap((s) =>
    Object.keys(s.routes)
      .filter((choice) => !covered.has(s.key + '.' + choice))
      .map((choice) => s.key + ' · ' + t[choice]),
  );
  return (
    <div className="grid min-w-0 gap-2 rounded-control bg-card-soft p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{t.preview}</strong>
        <div className="flex gap-1">
          {languages.map((l) => (
            <Button size="small" key={l} variant={l === lang ? 'primary' : 'secondary'} onClick={() => setLang(l)}>
              {l.toUpperCase()}
            </Button>
          ))}
        </div>
      </div>
      <p>
        {t.coverage} {covered.size}/{count}
      </p>
      {missing.length > 0 && (
        <details>
          <summary className="cursor-pointer">{t.missingBranches}</summary>
          <ul>
            {missing.map((label) => (
              <li key={label}>{label}</li>
            ))}
          </ul>
        </details>
      )}
      <p className="break-words">{path.map((c) => t[c]).join(' / ')}</p>
      {step?.purpose && <p className="break-words">{step.purpose[lang]}</p>}
      <p aria-live="polite" className="break-words font-semibold">
        {step ? step.prompt[lang] : t[id]}
      </p>
      {step?.hint && (
        <p className="break-words">
          {t.hint} · {step.hint[lang]}
        </p>
      )}
      {step?.regulation && (
        <TextLink href={'/agent/solutions/' + step.regulation}>
          {props.links.find(([number]) => number === step.regulation)?.[1] ?? t.unpublished}
        </TextLink>
      )}
      <div className="flex flex-wrap gap-2">
        {step &&
          Object.entries(step.routes).map(([choice, to]) => (
            <Button
              key={choice}
              variant="secondary"
              onClick={() => {
                const next = [...path, choice];
                if (props.ends.includes(to)) {
                  const before = covered.size;
                  walk(next, true);
                  if (covered.size > before) setCompleted([...completed, next]);
                }
                move(next);
              }}
            >
              {t[choice]} {covered.has(step.key + '.' + choice) ? '✓' : ''}
            </Button>
          ))}
        {!!path.length && (
          <>
            <Button variant="ghost" onClick={() => move(path.slice(0, -1))}>
              {t.previous}
            </Button>
            <Button variant="ghost" onClick={() => move([])}>
              {t.restart}
            </Button>
          </>
        )}
      </div>
      {v.status === 'draft' && v.mine && !v.review && (
        <>
          <p>{t.readiness}</p>
          <ScriptForm
            t={t}
            disabled={covered.size !== count}
            label={t.submit}
            command={() => ({ kind: 'submit', goal, scriptId: v.id, paths: completed })}
          />
        </>
      )}
    </div>
  );
}

function ChecklistRules({ props, rules, editable }: { props: Props; rules: Checklist; editable?: boolean }) {
  const { texts: t, criteria, requirements } = props;
  return (
    <details>
      <summary className="cursor-pointer font-semibold">
        {t.checklistRules} · {t.qualityRules}
      </summary>
      <div className="grid min-w-0 gap-3 pt-2">
        <p>{t.conditionsHint}</p>
        {(['opening', 'closing'] as const).map((section) => (
          <fieldset key={section} className="grid min-w-0 gap-2 tablet:grid-cols-2">
            <legend className="font-semibold">{t[section]}</legend>
            {props[section].map((key) =>
              editable ? (
                <Label key={key} className="grid min-w-0 gap-1">
                  {t['check_' + key]}
                  <Select name={'check_' + key} defaultValue={rules[key]}>
                    {requirements
                      .filter((level) => key !== 'identity' || level === 'required')
                      .map((level) => (
                        <option key={level} value={level}>
                          {t[level]}
                        </option>
                      ))}
                  </Select>
                </Label>
              ) : (
                <p key={key}>
                  {t['check_' + key]} · {t[rules[key]]}
                </p>
              ),
            )}
          </fieldset>
        ))}
        <strong>{t.qualityRules}</strong>
        <p>{criteria.join(' · ')}</p>
      </div>
    </details>
  );
}

function Editor({ props, base }: { props: Props; base?: Version }) {
  const { texts: t, template, goal, commandId, links, modules, decisions, ends, locale } = props;
  const [steps, setSteps] = useState(base?.steps ?? template);
  const scope = base?.scope;
  function patch(key: string, fields: Partial<Flow[number]>) {
    setSteps(steps.map((s) => (s.key === key ? { ...s, ...fields } : s)));
  }
  function remove(key: string) {
    setSteps(
      steps
        .filter((s) => s.key !== key)
        .map((s) => ({ ...s, routes: Object.fromEntries(Object.entries(s.routes).filter(([, to]) => to !== key)) })),
    );
  }
  function add() {
    let n = 1;
    while (steps.some((s) => s.key === 'step_' + n)) n++;
    setSteps([...steps, { key: 'step_' + n, prompt: blank, routes: {} }]);
  }
  return (
    <Card className="grid min-w-0 gap-3 p-4">
      <h2 className="font-semibold">
        {t.editor} · {props.title} · {t.version} {base?.revision ?? 0}
      </h2>
      <ScriptForm
        label={t.newDraft}
        t={t}
        command={(form) => ({
          kind: 'draft',
          goal,
          commandId,
          steps,
          strictEvidence:form.has('strictEvidence'),
          checklist: Object.fromEntries([...props.opening, ...props.closing].map((key) => [key, form.get('check_' + key)])),
          scope: {
            ...Object.fromEntries(
              [...Object.keys(filters), 'from', 'until'].filter((k) => form.get(k)).map((k) => [k, form.get(k)]),
            ),
            priority: Number(form.get('priority')),
          },
        })}
      >
        <details>
          <summary className="cursor-pointer font-semibold">{t.scope}</summary>
          <div className="grid min-w-0 gap-2 tablet:grid-cols-2">
            {Object.entries(filters).map(([k, values]) => (
              <Label key={k} className="grid min-w-0 gap-1">
                {t[k]}
                <Select name={k} defaultValue={scope?.[k as keyof typeof filters] ?? ''}>
                  <option value="">{t.all}</option>
                  {k === 'moduleId'
                    ? modules.map(([id, title]) => (
                        <option key={id} value={id}>
                          {title}
                        </option>
                      ))
                    : values.map((v) => (
                        <option key={v} value={v}>
                          {k === 'ticketType' ? t['type_' + v] : (t[v] ?? v)}
                        </option>
                      ))}
                </Select>
              </Label>
            ))}
            {(['from', 'until'] as const).map((k) => (
              <Label className="grid min-w-0 gap-1" key={k}>
                {t[k]}
                <Input type="date" name={k} defaultValue={scope?.[k]} />
              </Label>
            ))}
            <Label className="grid min-w-0 gap-1">
              {t.priority}
              <Input required type="number" name="priority" min={0} max={999} defaultValue={scope?.priority ?? 0} />
            </Label>
          </div>
        </details>
        <Label><input name="strictEvidence" type="checkbox" defaultChecked={base?.strictEvidence}/>{props.evidenceLabel}</Label>
        <ChecklistRules props={props} rules={base?.checklist ?? props.defaultChecklist} editable />
        {steps.map((s, i) => (
          <fieldset className="grid min-w-0 gap-2 border-t pt-3" key={s.key}>
            <legend className="font-semibold">
              {t.step} {i + 1} · {s.key}
            </legend>
            <Label>{props.formatLabel}
              <Select value={s.input ?? 'text'} onChange={e=>patch(s.key,{input:e.target.value as Flow[number]['input']})}>
                {props.formats.map(([id,label])=><option key={id} value={id}>{label}</option>)}
              </Select>
            </Label>
            {languages.map((l) => (
              <Label className="grid min-w-0 gap-1" key={l}>
                {t.prompt} · {l.toUpperCase()}
                <Textarea
                  name={s.key + '.' + l}
                  required
                  rows={2}
                  maxLength={600}
                  value={s.prompt[l]}
                  onChange={(e) => patch(s.key, { prompt: { ...s.prompt, [l]: e.target.value } })}
                />
              </Label>
            ))}
            <details open={!(base?.steps ?? template).some((step) => step.key === s.key && step.purpose && step.hint)}>
              <summary className="cursor-pointer">
                {t.title} · {t.hint}
              </summary>
              {(['purpose', 'hint'] as const).map((field) =>
                languages.map((l) => (
                  <Label className="grid min-w-0 gap-1" key={field + l}>
                    {field === 'purpose' ? t.title : t.hint} · {l.toUpperCase()}
                    <Textarea
                      required
                      name={s.key + '.' + field + '.' + l}
                      rows={2}
                      maxLength={600}
                      value={s[field]?.[l] ?? ''}
                      onChange={(e) => {
                        const next = { ...blank, ...s[field], [l]: e.target.value };
                        patch(s.key, { [field]: Object.values(next).some(Boolean) ? next : undefined });
                      }}
                    />
                  </Label>
                )),
              )}
            </details>
            <Label className="grid min-w-0 gap-1">
              {t.regulation}
              <Select
                value={s.regulation ?? ''}
                onChange={(e) => patch(s.key, { regulation: Number(e.target.value) || undefined })}
              >
                <option value="">{t.none}</option>
                {links.map(([id, title]) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </Select>
            </Label>
            <div className="grid min-w-0 gap-2 tablet:grid-cols-2">
              {decisions.map((c) => (
                <Label className="grid min-w-0 gap-1" key={c}>
                  {t[c]}
                  <Select
                    name={s.key + '.' + c}
                    value={s.routes[c] ?? ''}
                    onChange={(e) => {
                      const routes = { ...s.routes };
                      if (e.target.value) routes[c] = e.target.value;
                      else delete routes[c];
                      patch(s.key, { routes });
                    }}
                  >
                    <option value="">{t.noRoute}</option>
                    {steps
                      .filter((d) => d.key !== s.key && d.key !== 'start')
                      .map((d) => (
                        <option value={d.key} key={d.key}>
                          {d.key} · {d.prompt[locale].slice(0, 48)}
                        </option>
                      ))}
                    {ends.map((id) => (
                      <option key={id} value={id}>
                        {t[id]}
                      </option>
                    ))}
                  </Select>
                </Label>
              ))}
            </div>
            {s.key !== 'start' && (
              <Button variant="ghost" onClick={() => remove(s.key)}>
                {t.remove}
              </Button>
            )}
          </fieldset>
        ))}
        <Button variant="secondary" disabled={steps.length >= 30} onClick={add}>
          {t.add}
        </Button>
      </ScriptForm>
    </Card>
  );
}

export function ScriptEditor(props: Props) {
  const { versions, texts: t, admin, goal, locale, modules, links } = props;
  const [base, select] = useState(versions.find((v) => v.status === 'published'));
  return (
    <div className="grid min-w-0 items-start gap-4 desktop:grid-cols-2">
      <Editor key={base?.id ?? goal} props={props} base={base} />
      <section className="grid min-w-0 gap-3">
        <h2 className="font-semibold">{t.history}</h2>
        {base && (
          <Button variant="secondary" onClick={() => select(undefined)}>
            {t.copy} · {t.version} 0
          </Button>
        )}
        {versions.map((v) => (
          <Card key={v.id} className="grid min-w-0 gap-3 p-4">
            <strong>
              {t.version} {v.revision} · {v.status === 'draft' && v.review ? t.review : t[v.status]}
            </strong>
            <p>
              {t.owner} · {v.owner} · {v.created}
            </p>
            <p className="break-words">
              {Object.entries(v.scope)
                .map(([k, value]) => {
                  const name =
                    k === 'moduleId'
                      ? modules.find(([id]) => id === value)?.[1]
                      : k === 'ticketType'
                        ? t['type_' + value]
                        : t[value];
                  return t[k] + ' ' + (name ?? value);
                })
                .join(' · ')}
            </p>
            <ChecklistRules props={props} rules={v.checklist} />
            {v.steps.map((s) => (
              <details key={s.key}>
                <summary className="cursor-pointer break-words">
                  {s.key} · {s.prompt[locale]}
                </summary>
                {languages.map((l) => (
                  <div key={l} className="break-words">
                    <strong>{l.toUpperCase()}</strong>
                    {s.purpose && (
                      <p>
                        {t.title} · {s.purpose[l]}
                      </p>
                    )}
                    <p>{s.prompt[l]}</p>
                    {s.hint && (
                      <p>
                        {t.hint} · {s.hint[l]}
                      </p>
                    )}
                  </div>
                ))}
                {s.regulation && (
                  <TextLink href={'/agent/solutions/' + s.regulation}>
                    {links.find(([id]) => id === s.regulation)?.[1] ?? t.unpublished}
                  </TextLink>
                )}
                {Object.entries(s.routes).map(([c, to]) => (
                  <p key={c}>
                    {t[c]} · {props.ends.includes(to) ? t[to] : to}
                  </p>
                ))}
              </details>
            ))}
            <Button variant="secondary" disabled={base?.id === v.id} onClick={() => select(v)}>
              {t.copy}
            </Button>
            {v.status !== 'revoked' && <Rehearsal version={v} props={props} />}
            {admin && v.status === 'draft' && v.review && !v.mine && (
              <ScriptForm t={t} label={t.publish} command={() => ({ kind: 'publish', goal, scriptId: v.id })}>
                <Label className="flex items-start gap-2">
                  <input type="checkbox" required />
                  {t.approval}
                </Label>
              </ScriptForm>
            )}
            {admin && v.status !== 'revoked' && (
              <ScriptForm t={t} label={t.revoke} command={() => ({ kind: 'revoke', goal, scriptId: v.id })} />
            )}
          </Card>
        ))}
      </section>
    </div>
  );
}
