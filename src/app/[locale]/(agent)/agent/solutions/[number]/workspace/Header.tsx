'use client';

import { ARTICLE_TYPE_RULES, ARTICLE_TYPES, type ArticleType, TITLE_MAX } from '@/modules/hdk/api/constants';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { Checkbox } from '@/ui/components/checkbox';
import type { SpaceChoice, WorkspaceLabels } from '../SolutionWorkspace';

// Шапка рабочей области решения (веха K1, задача 0): заголовок, модуль, флаг "только через сотрудника", вид,
// пространство и раздел с кнопкой переноса, итог переноса и отказ сохранения полей. Состояние и сохранение остаются в
// SolutionWorkspace: шапка только рисует поля и сообщает о выборе.

export type HeaderProps = {
  labels: WorkspaceLabels;
  canWrite: boolean;
  /** Поля статьи можно менять (meta.editable). */
  editable: boolean;
  modules: { moduleId: string; name: string }[];
  spaces: SpaceChoice[];
  title: string;
  moduleId: string;
  internal: boolean;
  type: ArticleType;
  spaceCode: string;
  /** Сохранённое пространство статьи; пустая строка, если сотруднику оно не видно. */
  savedSpaceCode: string;
  sectionId: string;
  /** Флаг "только через сотрудника" не снимается: регламент или пространство только для сотрудников. */
  internalLocked: boolean;
  /** Выбор пространства или раздела отличается от сохранённого: показать кнопку "Перенести". */
  placeChanged: boolean;
  moved: string | null;
  metaError: string | null;
  onTitle: (value: string) => void;
  onModule: (value: string) => void;
  onInternal: (value: boolean) => void;
  onType: (value: ArticleType) => void;
  onSpace: (value: string) => void;
  onSection: (value: string) => void;
  onApplyPlace: () => void;
  /** Вернуть выбор пространства и раздела к сохранённому месту статьи. */
  onCancelPlace: () => void;
};

export function Header(props: HeaderProps) {
  const { labels, canWrite, editable, modules, spaces, title, moduleId, internal, type, spaceCode, sectionId } = props;
  const currentSpace = spaces.find((space) => space.code === spaceCode);
  // Строка скрытого пространства стоит по сохранённому месту статьи, а не по текущему выбору (проверка W15, M7):
  // сотрудник, выбравший другое пространство, видит, где статья лежит сейчас, и возвращает выбор кнопкой отмены.
  const savedHidden = !spaces.some((space) => space.code === props.savedSpaceCode);
  return (
    <>
      <div className="grid gap-3 laptop:grid-cols-3">
        <div className="flex flex-col gap-1 laptop:col-span-3">
          <Label htmlFor="solution-title">{labels.title}</Label>
          <Input id="solution-title" value={title} maxLength={TITLE_MAX} readOnly={!canWrite} onChange={(event) => props.onTitle(event.target.value)} />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="solution-module">{labels.module}</Label>
          <Select id="solution-module" value={moduleId} disabled={!editable} onChange={(event) => props.onModule(event.target.value)}>
            <option value="">{labels.noModule}</option>
            {modules.map((m) => (
              <option key={m.moduleId} value={m.moduleId}>
                {m.name}
              </option>
            ))}
          </Select>
        </div>
        <label className="flex items-start gap-2 text-sm laptop:col-span-2 laptop:self-end">
          <Checkbox
            checked={internal}
            // Регламент только внутренний (KB-34): флаг у него не снимается. Новое пространство только для сотрудников
            // тоже не примет статью для клиентов; из "Внутреннего" база сама переносит решение в "Для клиентов".
            disabled={!editable || props.internalLocked}
            className="mt-0.5"
            onChange={(event) => props.onInternal(event.target.checked)}
          />
          <span>
            <span className="font-medium">{labels.internal}</span>
            <span className="block text-secondary-foreground">{type === 'regulation' ? labels.place.regulationHint : labels.internalHint}</span>
          </span>
        </label>
        <div className="flex flex-col gap-1">
          <Label htmlFor="solution-type">{labels.place.type}</Label>
          <Select id="solution-type" value={type} disabled={!editable} onChange={(event) => props.onType(event.target.value as ArticleType)}>
            {ARTICLE_TYPES.map((value) => (
              <option key={value} value={value} disabled={!(ARTICLE_TYPE_RULES[value].audiences as readonly string[]).includes(internal ? 'internal' : 'clients')}>
                {labels.place.types[value]}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="solution-space">{labels.place.space}</Label>
          {/* Выбор только меняет значение: просмотр списка стрелками не переносит статью. Перенос по кнопке (F2). */}
          <Select id="solution-space" value={spaceCode} disabled={!editable} aria-describedby="solution-space-hint" onChange={(event) => props.onSpace(event.target.value)}>
            {/* Пространство статьи сотруднику не видно (долг 0193, пункт 12): текущим стоит эта строка, а не первое
                пространство списка. Выбрать её нельзя, пространства ниже остаются для переноса. */}
            {(savedHidden || !currentSpace) && (
              <option value={savedHidden ? props.savedSpaceCode : spaceCode} disabled>
                {labels.place.spaceHidden}
              </option>
            )}
            {spaces.map((space) => (
              <option key={space.code} value={space.code}>
                {space.name}
              </option>
            ))}
          </Select>
          <span id="solution-space-hint" className="text-xs text-secondary-foreground">
            {labels.place.spaceHint}
          </span>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="solution-section">{labels.place.section}</Label>
          <Select id="solution-section" value={sectionId} disabled={!editable} onChange={(event) => props.onSection(event.target.value)}>
            <option value="">{labels.place.noSection}</option>
            {(currentSpace?.sections ?? []).map((section) => (
              <option key={section.sectionId} value={section.sectionId}>
                {section.path}
              </option>
            ))}
          </Select>
        </div>
        {props.placeChanged && (
          <div className="flex flex-wrap items-center gap-2 laptop:col-span-3">
            <Button variant="secondary" size="small" onClick={props.onApplyPlace}>
              {labels.place.apply}
            </Button>
            <Button variant="ghost" size="small" onClick={props.onCancelPlace}>
              {labels.place.cancel}
            </Button>
            <span className="text-xs text-secondary-foreground">{labels.place.pending}</span>
          </div>
        )}
      </div>
      {props.moved && (
        <p role="status" className="text-sm text-secondary-foreground" data-testid="solution-moved">
          {props.moved}
        </p>
      )}
      {props.metaError && <Alert tone="danger">{props.metaError}</Alert>}
    </>
  );
}
