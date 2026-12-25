'use client';

import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useState } from 'react';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Checkbox } from '@/ui/components/checkbox';
import { submitKept } from '@/ui/submit-kept';
import { bulkAction, type BulkState } from './bulk-actions';
import { SectionTitle } from '@/ui/components/typography';

// Панель массовых действий списка статей (веха K2, задача 8; KB-55; ТЗ 18.9 строка 4531 "Выбрано: 0 [Перенести]
// [Сменить владельца] [Тег]"; решение 0215). Флажки строк списка принадлежат форме панели атрибутом form={formId}
// (name="numbers"): список сам рисует строки, панель считает выбранные и отправляет их одним действием. Итог
// перечисляет отказы по номерам; после действия список перечитывается. Встраивает в список поток Д.

export type BulkBarLabels = {
  title: string;
  /** Шаблоны с подстановками {count}, {done}, {refused}, {number}, {reason}: сырые строки agent.kb.bulk (t.raw). */
  selected: string;
  action: string;
  actions: { move: string; owner: string; tag: string; verify: string };
  verifyHint: string;
  space: string;
  section: string;
  noSection: string;
  owner: string;
  chooseOwner: string;
  tag: string;
  chooseTag: string;
  apply: string;
  /** Уже с подставленным числом. */
  max: string;
  result: string;
  refusedTitle: string;
  refusedItem: string;
  reasons: Record<'not_found' | 'forbidden' | 'conflict' | 'owner_level', string>;
  errors: Record<'invalid_input' | 'not_found' | 'forbidden', string>;
};

export type BulkSpace = { code: string; name: string; sections: { sectionId: string; name: string }[] };

const START: BulkState = { status: 'idle' };

/** Подстановка {name} в шаблон без разбора ICU: в шаблонах панели нет форм множественного числа. */
const fill = (template: string, values: Record<string, string | number>) => template.replace(/\{(\w+)\}/g, (all, key: string) => (key in values ? String(values[key]) : all));

export function BulkBar({
  formId,
  labels,
  spaces,
  staff,
  tags,
}: {
  formId: string;
  labels: BulkBarLabels;
  spaces: BulkSpace[];
  staff: { userId: string; name: string }[];
  tags: { tagId: string; name: string }[];
}) {
  const [state, formAction] = useActionState(bulkAction, START);
  const [count, setCount] = useState(0);
  const [action, setAction] = useState<'move' | 'owner' | 'tag' | 'verify'>('move');
  const [spaceCode, setSpaceCode] = useState(spaces[0]?.code ?? '');
  const router = useRouter();

  // Флажки строк вне панели: число выбранных по событию change и после перечитывания списка.
  useEffect(() => {
    const recount = () => setCount(document.querySelectorAll(`input[name="numbers"][form="${formId}"]:checked`).length);
    recount();
    document.addEventListener('change', recount);
    return () => document.removeEventListener('change', recount);
  }, [formId, state]);
  // Отказ целиком оставляет отметки и выбранное место; после итога отмеченными остаются только статьи с отказом
  // (план HDK3, Ж3; HDK2 У19).
  useEffect(() => {
    if (state.status !== 'done') return;
    const refused = new Set(state.refused.map((item) => String(item.number)));
    const boxes = document.querySelectorAll<HTMLInputElement>(`input[name="numbers"][form="${formId}"]:checked`);
    boxes.forEach((box) => { box.checked = refused.has(box.value); });
    document.dispatchEvent(new Event('change'));
    router.refresh();
  }, [state, router, formId]);

  const sections = spaces.find((space) => space.code === spaceCode)?.sections ?? [];
  return (
    <Card className={count || state.status !== 'idle' ? 'flex flex-col gap-3 px-4 py-3' : 'hidden'} data-testid="kb-bulk-bar">
      <form id={formId} action={formAction} onSubmit={(event) => submitKept(event, formAction)} aria-labelledby={`${formId}-title`} className="flex flex-wrap items-end gap-3">
        <div className="flex min-h-control flex-wrap items-center gap-2 me-auto">
          <SectionTitle size="sub" id={`${formId}-title`}>
            {labels.title}
          </SectionTitle>
          <span role="status" className="text-sm text-secondary-foreground" data-testid="kb-bulk-count">
            {fill(labels.selected, { count })}
          </span>
        </div>
        {/* Поля действия появляются, когда отмечена хотя бы одна статья: без выбора панель занимает одну строку (U1-5). */}
        {count > 0 && (
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${formId}-action`}>{labels.action}</Label>
            <Select id={`${formId}-action`} name="action" value={action} onChange={(event) => setAction(event.target.value as typeof action)}>
              {(['move', 'owner', 'tag', 'verify'] as const).map((key) => (
                <option key={key} value={key}>
                  {labels.actions[key]}
                </option>
              ))}
            </Select>
          </div>
          {action === 'move' && (
            <>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${formId}-space`}>{labels.space}</Label>
                <Select id={`${formId}-space`} name="spaceCode" value={spaceCode} onChange={(event) => setSpaceCode(event.target.value)}>
                  {spaces.map((space) => (
                    <option key={space.code} value={space.code}>
                      {space.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${formId}-section`}>{labels.section}</Label>
                <Select id={`${formId}-section`} name="sectionId" defaultValue="" key={spaceCode}>
                  <option value="">{labels.noSection}</option>
                  {sections.map((section) => (
                    <option key={section.sectionId} value={section.sectionId}>
                      {section.name}
                    </option>
                  ))}
                </Select>
              </div>
            </>
          )}
          {action === 'owner' && (
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${formId}-owner`}>{labels.owner}</Label>
              <Select id={`${formId}-owner`} name="ownerId" required defaultValue="">
                <option value="" disabled>
                  {labels.chooseOwner}
                </option>
                {staff.map((member) => (
                  <option key={member.userId} value={member.userId}>
                    {member.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {action === 'tag' && (
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${formId}-tag`}>{labels.tag}</Label>
              <Select id={`${formId}-tag`} name="tagId" required defaultValue="">
                <option value="" disabled>
                  {labels.chooseTag}
                </option>
                {tags.map((tag) => (
                  <option key={tag.tagId} value={tag.tagId}>
                    {tag.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          {action === 'verify' && <p className="max-w-prose self-end text-sm text-secondary-foreground">{labels.verifyHint}</p>}
        </div>
        )}
        <SubmitButton disabled={count === 0}>{labels.apply}</SubmitButton>
        {count > 0 && <span className="basis-full text-sm text-secondary-foreground">{labels.max}</span>}
      </form>
      {state.status === 'error' && <Alert tone="danger">{labels.errors[state.code]}</Alert>}
      {state.status === 'done' && (
        <Alert tone={state.refused.length === 0 ? 'success' : 'info'}>
          <p>{fill(labels.result, { done: state.done.length, refused: state.refused.length })}</p>
          {state.refused.length > 0 && (
            <>
              <p className="font-semibold">{labels.refusedTitle}</p>
              <ul className="list-disc ps-5" data-testid="kb-bulk-refused">
                {state.refused.map((item) => (
                  <li key={item.number}>{fill(labels.refusedItem, { number: item.number, reason: labels.reasons[item.reason] })}</li>
                ))}
              </ul>
            </>
          )}
        </Alert>
      )}
    </Card>
  );
}

/** Флажок строки списка для панели: принадлежит её форме атрибутом form, подпись с номером статьи. */
export function BulkCheckbox({ formId, number, label }: { formId: string; number: number; label: string }) {
  return <Checkbox name="numbers" value={number} form={formId} aria-label={label} />;
}
