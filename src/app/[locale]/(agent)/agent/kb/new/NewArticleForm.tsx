'use client';

import { FileText, LockKeyhole, Sparkles } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { cn } from '@/ui/cn';
import { useState } from 'react';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Checkbox } from '@/ui/components/checkbox';
import { createKbArticleAction } from './actions';
import { SectionTitle } from '@/ui/components/typography';

// Форма "Новая статья" (веха K1, задача 9; SK1, шаг 1). Разделы показываются только выбранного пространства, шаблоны
// только выбранного вида и языка; без скриптов форма работает так же, а неподходящий раздел или шаблон отклонит сервер.
// Веха K5, задача 11 (KB-11): "Создать с Claude", если настройка включена. Источник текста выбирается переключателем,
// CSS показывает поля выбранного источника и без скриптов, сервер проверяет этот выбор.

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
  desk,
  inSettings,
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
  inSettings?: boolean;
  desk?: Record<'setup' | 'access' | 'cancel' | 'example' | 'step' | 'draftHint' | 'audience', string>;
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
    <form action={createKbArticleAction} className="grid min-w-0 items-start gap-4 laptop:grid-cols-3" data-testid="kb-new">
      {initial.signatureId && <input type="hidden" name="signatureId" value={initial.signatureId} />}
      <div className="flex min-w-0 flex-col gap-4 laptop:col-span-2">
        <Card asChild className="flex min-w-0 flex-col gap-4 p-4 tablet:p-5">
          <section>
            {desk && <SectionTitle size="sub" className="flex items-center gap-2"><FileText className="size-5 text-link" aria-hidden />{desk.setup}</SectionTitle>}
            <div className="flex flex-col gap-1">
              <Label htmlFor="kb-new-title">{labels.title}</Label>
              <Input id="kb-new-title" name="title" placeholder={desk?.example} className="font-medium" maxLength={titleMax} autoComplete="off" defaultValue={initial.title ?? ''} />
            </div>
            <div className="grid min-w-0 gap-4 tablet:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-1.5">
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
              <div className="flex min-w-0 flex-col gap-1.5">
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
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="kb-new-type">{labels.type}</Label>
                <Select id="kb-new-type" name="type" value={type} onChange={(event) => setType(event.target.value)} aria-describedby="kb-new-type-hint">
                  {types.map((row) => (
                    <option key={row.value} value={row.value}>
                      {row.label}
                    </option>
                  ))}
                </Select>
                <span id="kb-new-type-hint" hidden={type !== 'regulation'} className="text-xs text-secondary-foreground">
                  {labels.typeHint}
                </span>
              </div>
              <div className="flex min-w-0 flex-col gap-1.5">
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
                <div className="flex min-w-0 flex-col gap-1.5">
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
              <div className="flex min-w-0 flex-col gap-1.5">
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
            </div>
          </section>
        </Card>
        {ai && (
          <Card asChild className="group flex min-w-0 flex-col gap-3 p-4">
            <fieldset data-testid="kb-new-ai">
              <legend className="px-1 font-semibold"><Sparkles className="me-1.5 inline size-4 text-label-purple-fg" aria-hidden />{ai.title}</legend>
              <p className="text-sm text-secondary-foreground">{ai.intro}</p>
              <div role="radiogroup" aria-label={ai.source} className="grid gap-2 tablet:grid-cols-2">
                {(['none', 'article', 'release', 'release_note', 'tickets'] as const).map((value) => (
                  <label key={value} className={cn('flex min-h-control cursor-pointer items-center gap-2 rounded-control border px-3 py-2 text-sm', aiSource === value ? 'border-primary bg-selected font-medium text-selected-foreground' : 'border-border hover:bg-card-soft')}>
                    <input type="radio" name="aiSource" value={value} checked={aiSource === value} onChange={() => setAiSource(value)} className="size-4 accent-primary" />
                    {ai.sources[value]}
                  </label>
                ))}
              </div>
              <div className="hidden flex-col gap-1 group-has-[input[value=release]:checked]:flex">
                <Label htmlFor="kb-new-ai-release">{ai.releaseVersion}</Label>
                <Select id="kb-new-ai-release" name="aiRelease" defaultValue={initial.aiRelease ?? ''}>
                  <option value="">{ai.selectRelease}</option>
                  {releases.filter((release) => !release.internal || space?.internalOnly).map(({ version }) => <option key={version} value={version}>{version}</option>)}
                </Select>
              </div>
              <div className="hidden flex-col gap-1 group-has-[input[value=article]:checked]:flex group-has-[input[value=release_note]:checked]:flex">
                <Label htmlFor="kb-new-ai-article">{ai.articleNumber}</Label>
                <Input id="kb-new-ai-article" name="aiArticle" inputMode="numeric" autoComplete="off" aria-describedby="kb-new-ai-article-hint" className="max-w-48" defaultValue={initial.aiArticle ?? ''} />
                <span id="kb-new-ai-article-hint" className="text-xs text-secondary-foreground">
                  {aiSource === 'release_note' ? ai.releaseHint : ai.articleHint}
                </span>
              </div>
              <div className="hidden flex-col gap-1 group-has-[input[value=tickets]:checked]:flex">
                <Label htmlFor="kb-new-ai-tickets">{ai.tickets}</Label>
                <Input id="kb-new-ai-tickets" name="aiTickets" autoComplete="off" aria-describedby="kb-new-ai-tickets-hint" defaultValue={initial.aiTickets ?? ''} />
                <span id="kb-new-ai-tickets-hint" className="text-xs text-secondary-foreground">
                  {ai.ticketsHint}
                </span>
              </div>
            </fieldset>
          </Card>
        )}
      </div>
      <Card asChild className="flex min-w-0 flex-col gap-4 p-4 tablet:p-5">
        <aside>
          {desk && <SectionTitle size="sub" className="flex items-center gap-2"><LockKeyhole aria-hidden className="size-4 text-link" />{desk.access}</SectionTitle>}
          <label className="flex items-start gap-2 rounded-control bg-card-soft p-3 text-sm">
            {/* Пространство только для сотрудников и регламент делают статью внутренней: отметку не снять, сервер ставит её сам. */}
            <Checkbox name="internal" className="mt-0.5" checked={forced || internal} disabled={forced} onChange={(event) => setInternal(event.target.checked)} />
            <span>
              <span className="font-medium">{labels.internal}</span>
              <span className="block text-secondary-foreground">{forced ? labels.internalForced : labels.internalHint}</span>
            </span>
          </label>
          {desk && !(forced || internal) && <p className="text-sm text-secondary-foreground">{desk.audience}</p>}
          {desk && (
            <div className="flex flex-col gap-1 border-t border-border pt-4">
              <SectionTitle as="h3" size="sub">{desk.step}</SectionTitle>
              <p className="text-sm text-secondary-foreground">{desk.draftHint}</p>
            </div>
          )}
          <div className="flex flex-col gap-2">
            <SubmitButton className="h-auto min-h-control whitespace-normal py-2">{ai && aiSource !== 'none' ? ai.submit : labels.submit}</SubmitButton>
            {desk && <Link href={inSettings ? '/agent/settings/knowledge' : '/agent/kb'} className={buttonVariants({ variant: 'ghost' })}>{desk.cancel}</Link>}
          </div>
        </aside>
      </Card>
    </form>
  );
}
