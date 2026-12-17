'use client';

import { useState } from 'react';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Checkbox } from '@/ui/components/checkbox';
import { createKbArticleAction } from './actions';

// Форма "Новая статья" (веха K1, задача 9; SK1, шаг 1). Разделы показываются только выбранного пространства, шаблоны
// только выбранного вида и языка; без скриптов форма работает так же, а неподходящий раздел или шаблон отклонит сервер.
// Веха K5, задача 11 (KB-11): "Создать с Claude", если настройка включена. Источник текста выбирается переключателем,
// поля номера статьи и номеров обращений видны всегда (форма работает и без скриптов), сервер берёт поле источника.

export type NewArticleSpace = { code: string; name: string; internalOnly: boolean; sections: { sectionId: string; path: string }[] };
export type NewArticleTemplate = { templateId: string; type: string; locale: string; name: string; isDefault: boolean };
export type NewArticleLabels = {
  title: string;
  locale: string;
  space: string;
  spaceHint: string;
  section: string;
  noSection: string;
  type: string;
  typeHint: string;
  template: string;
  templateHint: string;
  noTemplate: string;
  internal: string;
  internalHint: string;
  internalForced: string;
  /** План HDK2, У24: модуль Smartup (одна форма вместо "Нового решения"). */
  module: string;
  noModule: string;
  submit: string;
};
export type NewArticleAiLabels = {
  title: string;
  intro: string;
  source: string;
  sources: Record<'none' | 'article' | 'release_note' | 'tickets' | 'release', string>;
  releaseVersion: string;
  selectRelease: string;
  articleNumber: string;
  articleHint: string;
  releaseHint: string;
  tickets: string;
  ticketsHint: string;
  submit: string;
};

export function NewArticleForm({
  modules = [],
  spaces,
  templates,
  types,
  locales,
  initial,
  titleMax,
  labels,
  ai,
  releases = [],
}: {
  spaces: NewArticleSpace[];
  templates: NewArticleTemplate[];
  types: { value: string; label: string }[];
  locales: { value: string; label: string }[];
  /** Выбор автора; после отказа "Создать с Claude" и раздел, источник и номера (решение 0244, U-I10). */
  /** Модули Smartup для выбора (план HDK2, У24). */
  modules?: { value: string; label: string }[];
  initial: { spaceCode: string; type: string; locale: string; sectionId?: string | null; title?: string; moduleId?: string; templateId?: string; internal?: boolean; signatureId?: string; aiSource?: 'article' | 'release_note' | 'tickets' | 'release' | null; aiArticle?: string; aiTickets?: string; aiRelease?: string };
  titleMax: number;
  labels: NewArticleLabels;
  /** Создание с Claude включено настройкой kb.ai_authoring_enabled; null: раздела нет. */
  ai: NewArticleAiLabels | null;
  releases?: { version: string; internal: boolean }[];
}) {
  const [spaceCode, setSpaceCode] = useState(initial.spaceCode);
  const [type, setType] = useState(initial.type);
  const [locale, setLocale] = useState(initial.locale);
  const [internal, setInternal] = useState(initial.internal ?? false);
  const [aiSource, setAiSource] = useState<keyof NewArticleAiLabels['sources']>(initial.aiSource ?? 'none');
  const space = spaces.find((row) => row.code === spaceCode);
  const choices = templates.filter((row) => row.type === type && row.locale === locale);
  const forced = Boolean(space?.internalOnly) || type === 'regulation';

  return (
    <form action={createKbArticleAction} className="flex flex-col gap-4" data-testid="kb-new">
      {/* "Создать решение" из списка частых ошибок без решения (FR-MET-05): сигнатура привяжется после создания. */}
      {initial.signatureId && <input type="hidden" name="signatureId" value={initial.signatureId} />}
      <div className="flex flex-col gap-1">
        <Label htmlFor="kb-new-title">{labels.title}</Label>
        <Input id="kb-new-title" name="title" maxLength={titleMax} autoComplete="off" defaultValue={initial.title ?? ''} />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="kb-new-space">{labels.space}</Label>
        <Select id="kb-new-space" name="spaceCode" value={spaceCode} onChange={(event) => setSpaceCode(event.target.value)} aria-describedby="kb-new-space-hint" required>
          {spaces.map((row) => (
            <option key={row.code} value={row.code}>
              {row.name}
            </option>
          ))}
        </Select>
        <span id="kb-new-space-hint" className="text-xs text-secondary-foreground">
          {labels.spaceHint}
        </span>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="kb-new-section">{labels.section}</Label>
        <Select id="kb-new-section" name="sectionId" defaultValue={spaceCode === initial.spaceCode ? (initial.sectionId ?? '') : ''} key={spaceCode}>
          <option value="">{labels.noSection}</option>
          {(space?.sections ?? []).map((section) => (
            <option key={section.sectionId} value={section.sectionId}>
              {section.path}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="kb-new-type">{labels.type}</Label>
        <Select id="kb-new-type" name="type" value={type} onChange={(event) => setType(event.target.value)} aria-describedby="kb-new-type-hint">
          {types.map((row) => (
            <option key={row.value} value={row.value}>
              {row.label}
            </option>
          ))}
        </Select>
        <span id="kb-new-type-hint" className="text-xs text-secondary-foreground">
          {labels.typeHint}
        </span>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="kb-new-locale">{labels.locale}</Label>
        <Select id="kb-new-locale" name="locale" value={locale} onChange={(event) => setLocale(event.target.value)}>
          {locales.map((row) => (
            <option key={row.value} value={row.value}>
              {row.label}
            </option>
          ))}
        </Select>
      </div>
      {modules.length > 0 && (
        <div className="flex flex-col gap-1">
          <Label htmlFor="kb-new-module">{labels.module}</Label>
          <Select id="kb-new-module" name="moduleId" defaultValue={initial.moduleId ?? ''}>
            <option value="">{labels.noModule}</option>
            {modules.map((row) => (
              <option key={row.value} value={row.value}>
                {row.label}
              </option>
            ))}
          </Select>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <Label htmlFor="kb-new-template">{labels.template}</Label>
        <Select
          id="kb-new-template"
          name="templateId"
          key={`${type}:${locale}`}
          defaultValue={choices.find((row) => row.templateId === initial.templateId)?.templateId ?? choices.find((row) => row.isDefault)?.templateId ?? ''}
          aria-describedby="kb-new-template-hint"
        >
          {choices.length === 0 && <option value="">{labels.noTemplate}</option>}
          {choices.map((row) => (
            <option key={row.templateId} value={row.templateId}>
              {row.name}
            </option>
          ))}
        </Select>
        <span id="kb-new-template-hint" className="text-xs text-secondary-foreground">
          {labels.templateHint}
        </span>
      </div>
      <label className="flex items-start gap-2 text-sm">
        {/* Пространство только для сотрудников и регламент делают статью внутренней: отметку не снять, сервер ставит её сам. */}
        <Checkbox name="internal" className="mt-0.5" checked={forced || internal} disabled={forced} onChange={(event) => setInternal(event.target.checked)} />
        <span>
          <span className="font-medium">{labels.internal}</span>
          <span className="block text-secondary-foreground">{forced ? labels.internalForced : labels.internalHint}</span>
        </span>
      </label>
      {ai && (
        <fieldset className="flex flex-col gap-3 rounded-control border border-border p-3" data-testid="kb-new-ai">
          <legend className="px-1 font-semibold">{ai.title}</legend>
          <p className="text-sm text-secondary-foreground">{ai.intro}</p>
          <div role="radiogroup" aria-label={ai.source} className="flex flex-col gap-1">
            {(['none', 'article', 'release', 'release_note', 'tickets'] as const).map((value) => (
              <label key={value} className="flex items-center gap-2 text-sm">
                <input type="radio" name="aiSource" value={value} checked={aiSource === value} onChange={() => setAiSource(value)} className="size-4 accent-primary" />
                {ai.sources[value]}
              </label>
            ))}
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="kb-new-ai-release">{ai.releaseVersion}</Label>
            <Select id="kb-new-ai-release" name="aiRelease" defaultValue={initial.aiRelease ?? ''}>
              <option value="">{ai.selectRelease}</option>
              {releases.filter((release) => !release.internal || space?.internalOnly).map(({ version }) => <option key={version} value={version}>{version}</option>)}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="kb-new-ai-article">{ai.articleNumber}</Label>
            <Input id="kb-new-ai-article" name="aiArticle" inputMode="numeric" autoComplete="off" aria-describedby="kb-new-ai-article-hint" className="max-w-48" defaultValue={initial.aiArticle ?? ''} />
            <span id="kb-new-ai-article-hint" className="text-xs text-secondary-foreground">
              {aiSource === 'release_note' ? ai.releaseHint : ai.articleHint}
            </span>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="kb-new-ai-tickets">{ai.tickets}</Label>
            <Input id="kb-new-ai-tickets" name="aiTickets" autoComplete="off" aria-describedby="kb-new-ai-tickets-hint" defaultValue={initial.aiTickets ?? ''} />
            <span id="kb-new-ai-tickets-hint" className="text-xs text-secondary-foreground">
              {ai.ticketsHint}
            </span>
          </div>
        </fieldset>
      )}
      <SubmitButton className="self-start">{ai && aiSource !== 'none' ? ai.submit : labels.submit}</SubmitButton>
    </form>
  );
}
