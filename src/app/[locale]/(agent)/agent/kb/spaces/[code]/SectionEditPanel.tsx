'use client';

import { createContext, type ReactNode, useContext, useMemo, useState } from 'react';
import { SECTION_DESCRIPTION_MAX, SPACE_NAME_MAX } from '@/modules/hdk/api/constants';
import { DisclosureSummary } from '@/ui/components/DisclosureSummary';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { Textarea } from '@/ui/components/textarea';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { KeptForm } from '../../_flow/KeptForm';
import { moveSectionAction, saveSectionAction } from '../actions';
import type { Names } from '../names';
import { parentsFor, type TreeItem } from './section-tree';

// Форма "Переименовать" открытого раздела (решение 0244, часть 4). Раньше у каждого раздела на странице стоял выбор
// родителя со всеми разделами: при сотне разделов это 10 000 вариантов, страница весила 4 МБ, и итог действия раздела
// приходил через несколько секунд. Теперь список разделов приходит странице один раз, а поля и выбор родителя
// появляются, только когда раздел открыт. Права, глубину и пространство родителя проверяют модуль hdk и база.

const LANGS = ['ru', 'uz', 'en'] as const;

export type TreeOption = TreeItem & { path: string };
export type SectionTreeLabels = {
  /** Отказы формы названия по кодам. */
  errors: Record<string, string>;
  root: string;
  rename: string;
  move: string;
  place: string;
  nameIn: Record<(typeof LANGS)[number], string>;
  /** Описание раздела по языкам (план IMP2, решение 10): под названием в открытой справке и в описании для поисковиков. */
  descriptionIn: Record<(typeof LANGS)[number], string>;
  descriptionHint: string;
};

const SectionTreeContext = createContext<{ code: string; items: TreeOption[]; labels: SectionTreeLabels } | null>(null);

/** Разделы пространства с путём от корня и общие подписи форм: один раз на страницу. */
export function SectionTreeProvider({ code, items, labels, children }: { code: string; items: TreeOption[]; labels: SectionTreeLabels; children: ReactNode }) {
  const value = useMemo(() => ({ code, items, labels }), [code, items, labels]);
  return <SectionTreeContext value={value}>{children}</SectionTreeContext>;
}

export function SectionEditPanel({
  sectionId,
  parentId,
  names,
  descriptions,
  summary,
  parentLabel,
  place,
}: {
  sectionId: string;
  parentId: string | null;
  names: Names;
  descriptions: Names;
  summary: string;
  parentLabel: string;
  /** Место среди соседей: сразу на нужное, без десятка нажатий "Выше" (HDK2, У21). */
  place: { index: number; count: number; label: string; set: string };
}) {
  const tree = useContext(SectionTreeContext);
  const [open, setOpen] = useState(false);
  if (!tree) return null;
  const { code, items, labels } = tree;
  const hidden = (
    <>
      <input type="hidden" name="code" value={code} />
      <input type="hidden" name="sectionId" value={sectionId} />
    </>
  );
  return (
    <details className="mt-1 ps-3" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <DisclosureSummary className="text-sm text-link">{summary}</DisclosureSummary>
      {open && (
        <div className="mt-2 flex flex-col gap-3">
          <KeptForm action={saveSectionAction} errors={labels.errors} className="flex flex-wrap items-end gap-2">
            {hidden}
            <input type="hidden" name="parentId" value={parentId ?? ''} />
            {LANGS.map((lang) => (
              <div key={lang} className="flex min-w-0 flex-col gap-1">
                <Label htmlFor={`rename-${sectionId}-${lang}`}>{labels.nameIn[lang]}</Label>
                <Input
                  id={`rename-${sectionId}-${lang}`}
                  name={`name_${lang}`}
                  defaultValue={names[lang] ?? ''}
                  required={lang === 'ru'}
                  maxLength={SPACE_NAME_MAX}
                  autoComplete="off"
                  lang={lang}
                />
              </div>
            ))}
            {/* Описание раздела (план IMP2, решение 10): пустое поле снимает описание языка. */}
            <p id={`description-hint-${sectionId}`} className="basis-full text-sm text-secondary-foreground">
              {labels.descriptionHint}
            </p>
            {LANGS.map((lang) => (
              <div key={`description-${lang}`} className="flex min-w-0 basis-full flex-col gap-1">
                <Label htmlFor={`description-${sectionId}-${lang}`}>{labels.descriptionIn[lang]}</Label>
                <Textarea
                  id={`description-${sectionId}-${lang}`}
                  name={`description_${lang}`}
                  defaultValue={descriptions[lang] ?? ''}
                  maxLength={SECTION_DESCRIPTION_MAX}
                  rows={2}
                  lang={lang}
                  aria-describedby={`description-hint-${sectionId}`}
                />
              </div>
            ))}
            <SubmitButton variant="secondary" size="small">
              {labels.rename}
            </SubmitButton>
          </KeptForm>
          <form action={moveSectionAction} className="flex flex-wrap items-end gap-2">
            {hidden}
            <div className="flex min-w-0 flex-col gap-1">
              <Label htmlFor={`parent-${sectionId}`}>{parentLabel}</Label>
              <Select id={`parent-${sectionId}`} name="parentId" defaultValue={parentId ?? ''}>
                <option value="">{labels.root}</option>
                {parentsFor(items, sectionId).map((parent) => (
                  <option key={parent.sectionId} value={parent.sectionId}>
                    {parent.path}
                  </option>
                ))}
              </Select>
            </div>
            <SubmitButton variant="secondary" size="small">
              {labels.move}
            </SubmitButton>
          </form>
          {place.count > 2 && (
            <form action={moveSectionAction} className="flex flex-wrap items-end gap-2">
              {hidden}
              <div className="flex flex-col gap-1">
                <Label htmlFor={`place-${sectionId}`}>{place.label}</Label>
                <Input id={`place-${sectionId}`} type="number" name="position" required min={1} max={place.count} key={place.index} defaultValue={place.index + 1} className="w-20 tabular-nums" />
              </div>
              <SubmitButton variant="secondary" size="small" data-move={`${sectionId}:place`} aria-label={place.set}>
                {labels.place}
              </SubmitButton>
            </form>
          )}
        </div>
      )}
    </details>
  );
}
