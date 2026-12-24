'use client';

import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useRef, useState } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { Textarea } from '@/ui/components/textarea';
import { bulkQueueAction, type BulkState } from './actions';
import { formatTicketRef } from '@/lib/ticket-ref';
import { bulkOutcome } from './bulk-labels';
import { Checkbox } from '@/ui/components/checkbox';

// Массовые действия в очереди (FR-AG-20, UX-A-10): назначить, передать на вторую линию с запиской, вернуть на
// первую с пояснением, закрыть как дубль, привязать к известной проблеме (веха M5c). Флажки строк принадлежат этой форме (атрибут form). Итог по каждому.
// План UX8, решение 4: "Выбрать все на странице" (флажок в шапке таблицы и кнопка в панели) с числом выбранных из
// строк страницы; "Закрыть как дубль" для выбранных только после подтверждения (ConfirmDialog).

export const BULK_FORM_ID = 'bulk-form';

const ROW_BOXES = `input[type="checkbox"][form="${BULK_FORM_ID}"]`;
const rowBoxes = () => [...document.querySelectorAll<HTMLInputElement>(ROW_BOXES)];

/** Отметить или снять все флажки строк страницы; событие change сообщает панели и флажку шапки новое число. */
function checkAllRows(checked: boolean) {
  for (const box of rowBoxes()) {
    if (box.checked === checked) continue;
    box.checked = checked;
    box.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

/** Сколько строк страницы отмечено и сколько их всего: следит за флажками по событию change. */
function useRowSelection(deps: unknown): { selected: number; total: number } {
  const [counts, setCounts] = useState({ selected: 0, total: 0 });
  useEffect(() => {
    const count = () => {
      const boxes = rowBoxes();
      setCounts({ selected: boxes.filter((box) => box.checked).length, total: boxes.length });
    };
    count();
    document.addEventListener('change', count);
    return () => document.removeEventListener('change', count);
  }, [deps]);
  return counts;
}

/** Флажок "Выбрать все на странице" в шапке колонки выбора: отмечен, когда выбраны все строки, частично, когда часть. */
export function SelectAllRows({ label }: { label: string }) {
  const { selected, total } = useRowSelection(null);
  const ref = useRef<HTMLInputElement>(null);
  const all = total > 0 && selected === total;
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = selected > 0 && !all;
  }, [selected, all]);
  return <Checkbox ref={ref} aria-label={label} checked={all} disabled={total === 0} onChange={(event) => checkAllRows(event.target.checked)} data-select-all="" />;
}

type Option = { value: string; label: string };

export type BulkLabels = {
  title: string;
  action: string;
  actions: Record<'assign' | 'unassign' | 'queue_l2' | 'queue_l1' | 'duplicate' | 'link_problem', string>;
  assignee: string;
  choose: string;
  unassignText: string;
  self: string;
  reason: string;
  reasonHint: string;
  checked: string;
  needed: string;
  explanation: string;
  into: string;
  problem: string;
  submit: string;
  /** "Выбрано обращений: {count} из {total}". */
  selected: string;
  selectAll: string;
  clear: string;
  /** Подтверждение "Закрыть как дубль" для выбранных; в text подставляется {count}. */
  confirm: { title: string; text: string; confirm: string; cancel: string; close: string };
  done: string;
  /** Ни одно обращение не изменено (план HDT1, И3). */
  noneDone: string;
  refused: string;
  errors: Record<string, string>;
};

const INITIAL: BulkState = { status: 'idle' };

type BulkProps = { selfId: string; staff: Option[]; reasons: Option[]; labels: BulkLabels };

export function BulkBar({ staff, reasons, labels, selfId }: BulkProps) {
  const router = useRouter();
  const [state, action, pending] = useActionState(bulkQueueAction, INITIAL);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.status === 'done' && state.done.length > 0) router.refresh();
  }, [state, router]);
  const errorText = (code: string) => labels.errors[code] ?? labels.errors.other ?? code;
  // Панель появляется после выбора первой строки (проверка интерфейса, U13): до этого она занимала место над таблицей
  // и предлагала действие, которое не к чему применить. Флажки строк принадлежат форме по атрибуту form, поэтому
  // сама форма остаётся в разметке и только скрывается. Итог прошлого действия виден и без выбранных строк.
  const { selected, total } = useRowSelection(state);
  const idle = selected === 0;

  return (
    <form
      ref={formRef}
      id={BULK_FORM_ID}
      action={action}
      className={idle && state.status === 'idle' ? 'hidden' : 'flex flex-col gap-3 rounded-card border border-primary bg-card p-3'}
      aria-label={labels.title}
      data-selected={selected}
    >
      <div className={idle ? 'hidden' : 'flex flex-wrap items-center gap-2'}>
        <p className="rounded-control bg-selected px-3 py-2 text-sm font-semibold text-selected-foreground" aria-live="polite">
          {labels.selected.replace('{count}', String(selected)).replace('{total}', String(total))}
        </p>
        {selected < total && (
          <Button variant="ghost" size="small" onClick={() => checkAllRows(true)}>
            {labels.selectAll}
          </Button>
        )}
        <Button variant="ghost" size="small" onClick={() => checkAllRows(false)}>
          {labels.clear}
        </Button>
      </div>
      {!idle && (
        <BulkControls
          staff={staff}
          selfId={selfId}
          reasons={reasons}
          labels={labels}
          selected={selected}
          pending={pending}
          submit={() => formRef.current?.requestSubmit()}
        />
      )}
      {state.status === 'error' && <Alert tone="danger">{errorText(state.code)}</Alert>}
      {state.status === 'done' && (
        <Alert tone={bulkOutcome(state).tone}>
          <p>{bulkOutcome(state).none ? labels.noneDone : labels.done.replace('{count}', String(state.done.length))}</p>
          {state.refused.length > 0 && (
            <ul className="list-disc ps-5">
              {state.refused.map((item) => (
                <li key={item.number}>{labels.refused.replace('{number}', formatTicketRef(item.number)).replace('{reason}', errorText(item.code))}</li>
              ))}
            </ul>
          )}
        </Alert>
      )}
    </form>
  );
}

// Когда снят последний флажок, вместе с полями сбрасываются действие и черновик для прежней группы.
function BulkControls({ staff, selfId, reasons, labels, selected, pending, submit }: BulkProps & {
  selected: number;
  pending: boolean;
  submit: () => void;
}) {
  const [kind, setKind] = useState<keyof BulkLabels['actions']>('assign');
  const assignee = useRef<HTMLSelectElement>(null);
  const [assigneeId, setAssigneeId] = useState('');
  // Номер основного обращения для "Закрыть как дубль": пока он пуст, кнопка обычная и браузер просит заполнить поле;
  // заполнен, кнопка открывает подтверждение. confirmKey пересоздаёт окно подтверждения закрытым после "Закрыть".
  const [into, setInto] = useState('');
  const [confirmKey, setConfirmKey] = useState(0);
  const confirmBulk = () => {
    setConfirmKey((key) => key + 1);
    setTimeout(submit, 0);
  };
  const confirmation = kind === 'unassign'
    ? { title: labels.actions.unassign, text: labels.unassignText, confirm: labels.actions.unassign }
    : kind === 'duplicate' && into.trim() ? labels.confirm : null;
  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-36 max-w-80 flex-col gap-1">
          <Label htmlFor="bulk-action">{labels.action}</Label>
          <Select id="bulk-action" className="field-sizing-content w-auto truncate" name="action" value={kind} onChange={(event) => {
            setKind(event.target.value as keyof BulkLabels['actions']);
            setAssigneeId('');
            setInto('');
          }}>
            {(Object.keys(labels.actions) as (keyof BulkLabels['actions'])[]).map((key) => (
              <option key={key} value={key}>
                {labels.actions[key]}
              </option>
            ))}
          </Select>
        </div>
        {kind === 'assign' && (
          <div className="flex min-w-44 max-w-80 flex-1 flex-col gap-1">
            <Label htmlFor="bulk-assignee">{labels.assignee}</Label>
            <Select ref={assignee} id="bulk-assignee" name="assigneeId" required value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)}>
              <option value="" disabled>{labels.choose}</option>
              {staff.map((person) => (
                <option key={person.value} value={person.value}>
                  {person.label}
                </option>
              ))}
            </Select>
          </div>
        )}
        {kind === 'assign' && staff.some((item) => item.value === selfId) && (
          <Button type="button" className="h-field max-wide:px-2 max-wide:text-xs" variant="secondary" disabled={pending} onClick={() => {
            setAssigneeId(selfId);
            assignee.current?.focus();
          }}>
            {labels.self}
          </Button>
        )}
        {kind === 'queue_l2' && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="bulk-reason">{labels.reason}</Label>
            <Select id="bulk-reason" name="reason" required defaultValue="">
              <option value="">{labels.reasonHint}</option>
              {reasons.map((reason) => (
                <option key={reason.value} value={reason.value}>
                  {reason.label}
                </option>
              ))}
            </Select>
          </div>
        )}
        {kind === 'duplicate' && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="bulk-into">{labels.into}</Label>
            {/* Enter в поле не отправляет форму в обход подтверждения: кнопки отправки у формы в этот момент нет, и браузер
                отправил бы её неявно. */}
            <Input
              id="bulk-into"
              name="into"
              required
              maxLength={20}
              placeholder="SUP-1042"
              value={into}
              onChange={(event) => setInto(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.preventDefault();
              }}
            />
          </div>
        )}
        {kind === 'link_problem' && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="bulk-problem">{labels.problem}</Label>
            <Input id="bulk-problem" name="problem" required maxLength={20} placeholder="KP-12" />
          </div>
        )}
        {confirmation ? (
          <ConfirmDialog
            key={confirmKey}
            action={confirmBulk}
            fields={{}}
            tone="danger"
            triggerVariant="primary"
            labels={{ open: labels.submit, title: confirmation.title, text: confirmation.text.replace('{count}', String(selected)), confirm: confirmation.confirm, cancel: labels.confirm.cancel, close: labels.confirm.close }}
          />
        ) : (
          <SubmitButton className="h-field max-wide:px-2 max-wide:text-xs" disabled={pending || (kind === 'assign' && !assigneeId)}>{labels.submit}</SubmitButton>
        )}
      </div>
      {kind === 'queue_l2' && (
        <div className="grid gap-3 tablet:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="bulk-checked">{labels.checked}</Label>
            <Textarea id="bulk-checked" name="checked" required maxLength={2000} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="bulk-needed">{labels.needed}</Label>
            <Textarea id="bulk-needed" name="needed" required maxLength={2000} />
          </div>
        </div>
      )}
      {kind === 'queue_l1' && (
        <div className="flex flex-col gap-1">
          <Label htmlFor="bulk-explanation">{labels.explanation}</Label>
          <Textarea id="bulk-explanation" name="explanation" required maxLength={2000} />
        </div>
      )}
    </>
  );
}
