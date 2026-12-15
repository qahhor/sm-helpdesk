'use client';

import { type FormEvent, useId, useRef, useState } from 'react';
import { CONTEXT_LINKS_MAX, CONTEXT_POSITION_MAX } from '@/modules/hdk/api/constants';
import type { ContextLink } from '@/modules/hdk/api/context-help';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { SectionTitle } from '@/ui/components/typography';

export type ContextBindingLabels = typeof import('../../../../../../../messages/ru.json').KbBindings;
export type BindingSaveResult = 'saved' | 'invalid' | 'forbidden' | 'failed' | 'conflict';
type Row = { id: number; moduleCode: string; screenCode: string; position: string };
type CatalogModule = { code: string; name: string; screens: { code: string; name: string }[] };

export function ContextBindingsForm({ links, modules, labels, saveAction }: {
  links: ContextLink[];
  modules: CatalogModule[];
  labels: ContextBindingLabels;
  saveAction: (links: ContextLink[], expectedLinks: ContextLink[]) => Promise<BindingSaveResult>;
}) {
  const [rows, setRows] = useState<Row[]>(() => links.map((link, id) => ({ ...link, id, screenCode: link.screenCode ?? '', position: String(link.position) })));
  const nextId = useRef(links.length);
  const savedLinks = useRef(links);
  const baseId = useId();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<BindingSaveResult | 'duplicate' | null>(null);

  function change(id: number, fields: Partial<Omit<Row, 'id'>>) {
    setMessage(null);
    setRows((current) => current.map((row) => row.id === id ? { ...row, ...fields } : row));
  }

  function add() {
    const id = nextId.current++;
    setMessage(null);
    setRows([...rows, { id, moduleCode: '', screenCode: '', position: '0' }]);
    requestAnimationFrame(() => document.getElementById(`${baseId}-module-${id}`)?.focus());
  }

  function remove(index: number) {
    const adjacent = rows[index + 1] ?? rows[index - 1];
    setMessage(null);
    setRows(rows.filter((_, i) => i !== index));
    requestAnimationFrame(() => document.getElementById(adjacent ? `${baseId}-module-${adjacent.id}` : `${baseId}-add`)?.focus());
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const entries = rows.map(({ moduleCode, screenCode, position }) => ({ moduleCode, screenCode: screenCode || null, position: Number(position) }));
    if (new Set(entries.map(({ moduleCode, screenCode }) => JSON.stringify([moduleCode, screenCode]))).size !== entries.length) {
      setMessage('duplicate');
      return;
    }
    setPending(true);
    setMessage(null);
    try {
      const result = await saveAction(entries, savedLinks.current);
      if (result === 'saved') savedLinks.current = entries;
      setMessage(result);
    } catch {
      setMessage('failed');
    } finally {
      setPending(false);
    }
  }

  return (
    <form aria-labelledby={`${baseId}-title`} onSubmit={submit} className="flex flex-col gap-3">
      <SectionTitle id={`${baseId}-title`}>{labels.title}</SectionTitle>
      <p className="text-sm text-secondary-foreground">{labels.hint}</p>
      {rows.length === 0 && <p className="text-sm text-secondary-foreground">{labels.empty}</p>}
      {rows.map((row, index) => {
        const selectedModule = modules.find((item) => item.code === row.moduleCode);
        return (
          <fieldset key={row.id} disabled={pending} className="min-w-0 rounded-control border border-border p-3">
            <legend className="px-1 text-sm font-medium">{labels.binding} {index + 1}</legend>
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex w-full flex-col gap-1 tablet:w-auto">
                <Label htmlFor={`${baseId}-module-${row.id}`}>{labels.module}</Label>
                <Select id={`${baseId}-module-${row.id}`} required value={row.moduleCode} onChange={(e) => change(row.id, { moduleCode: e.target.value, screenCode: '' })}>
                  <option value="" disabled>{labels.choose}</option>
                  {row.moduleCode && !selectedModule && <option value={row.moduleCode} disabled>{row.moduleCode}</option>}
                  {modules.map((item) => <option value={item.code} key={item.code}>{item.name}</option>)}
                </Select>
              </div>
              <div className="flex w-full flex-col gap-1 tablet:w-auto">
                <Label htmlFor={`${baseId}-screen-${row.id}`}>{labels.screen}</Label>
                <Select id={`${baseId}-screen-${row.id}`} disabled={!selectedModule} value={row.screenCode} onChange={(e) => change(row.id, { screenCode: e.target.value })}>
                  <option value="">{labels.whole}</option>
                  {row.screenCode && !selectedModule?.screens.some((screen) => screen.code === row.screenCode) && <option value={row.screenCode} disabled>{row.screenCode}</option>}
                  {selectedModule?.screens.map((screen) => <option value={screen.code} key={screen.code}>{screen.name}</option>)}
                </Select>
              </div>
              <div className="flex w-full flex-col gap-1 tablet:w-auto">
                <Label htmlFor={`${baseId}-position-${row.id}`}>{labels.position}</Label>
                <Input id={`${baseId}-position-${row.id}`} type="number" min={0} max={CONTEXT_POSITION_MAX} step={1} required value={row.position} onChange={(e) => change(row.id, { position: e.target.value })} />
              </div>
              <Button type="button" size="small" variant="secondary" onClick={() => remove(index)}>{labels.remove}</Button>
            </div>
          </fieldset>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Button id={`${baseId}-add`} type="button" variant="secondary" disabled={pending || !modules.length || rows.length >= CONTEXT_LINKS_MAX} onClick={add}>{labels.add}</Button>
        {/* submit-plain: форма с обработчиком onSubmit без действия сервера, повторную отправку держит её состояние */}
        <Button type="submit" disabled={pending}>{pending ? labels.saving : labels.save}</Button>
      </div>
      {message && <Alert tone={message === 'saved' ? 'success' : 'danger'}>{labels[message]}</Alert>}
    </form>
  );
}
