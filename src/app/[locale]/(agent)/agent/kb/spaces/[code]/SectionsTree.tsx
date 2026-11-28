import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import type { Locale } from '@/i18n/locales';
import { SECTION_DEPTH_MAX, SPACE_NAME_MAX } from '@/modules/hdk/api/constants';
import { Button } from '@/ui/components/button';
import { Card, CardContent } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { deleteSectionAction, moveSectionAction, saveSectionAction } from '../actions';
import { type Names, spaceName } from '../names';

// Дерево разделов пространства (веха K0, задача 5; KB-33): не глубже трёх уровней, порядок вручную кнопками "Выше" и
// "Ниже", перенос выбором родителя (перетаскивания нет, план K0). Глубину, пространство родителя и пустоту раздела при
// удалении проверяет база; экран не предлагает родителя, под которым раздел оказался бы глубже трёх уровней.

export type SectionItem = { sectionId: string; parentId: string | null; depth: number; names: Names };

/** Высота поддерева раздела: 1 у раздела без вложенных. */
function heightOf(sections: SectionItem[], sectionId: string): number {
  const children = sections.filter((s) => s.parentId === sectionId);
  return 1 + Math.max(0, ...children.map((child) => heightOf(sections, child.sectionId)));
}

/** Раздел и все вложенные в него: под них раздел перенести нельзя. */
function subtreeOf(sections: SectionItem[], sectionId: string): Set<string> {
  const out = new Set([sectionId]);
  for (const s of sections) if (s.parentId && out.has(s.parentId)) out.add(s.sectionId);
  // Разделы идут деревом (родитель раньше вложенных), поэтому одного прохода достаточно.
  return out;
}

export async function SectionsTree({ code, sections, locale }: { code: string; sections: SectionItem[]; locale: Locale }) {
  const k = await getTranslations('agent.kb.spaces');
  const nameOf = (section: SectionItem) => spaceName(section.names, locale, k('sections.untitled'));
  const hidden = (sectionId?: string) => (
    <>
      <input type="hidden" name="code" value={code} />
      {sectionId && <input type="hidden" name="sectionId" value={sectionId} />}
    </>
  );
  const parentsFor = (section: SectionItem | null) => {
    const height = section ? heightOf(sections, section.sectionId) : 1;
    const blocked = section ? subtreeOf(sections, section.sectionId) : new Set<string>();
    return sections.filter((s) => !blocked.has(s.sectionId) && s.depth + height <= SECTION_DEPTH_MAX);
  };

  const renderLevel = (parentId: string | null): ReactNode => {
    const level = sections.filter((s) => s.parentId === parentId);
    if (level.length === 0) return null;
    return (
      <ul className={parentId === null ? 'flex flex-col gap-2' : 'mt-2 flex flex-col gap-2 border-s border-border ps-4'}>
        {level.map((section, index) => {
          const name = nameOf(section);
          return (
            <li key={section.sectionId} data-section={section.sectionId} data-depth={section.depth}>
              <div className="flex flex-wrap items-center gap-2 rounded-card border border-border bg-card p-3">
                <span className="min-w-0 flex-1 break-words font-medium">{name}</span>
                <span className="text-xs text-secondary-foreground">{k('sections.depth', { depth: section.depth })}</span>
                <form action={moveSectionAction}>
                  {hidden(section.sectionId)}
                  <input type="hidden" name="direction" value="up" />
                  <Button type="submit" variant="secondary" size="small" disabled={index === 0} aria-label={k('sections.upOf', { name })}>
                    {k('sections.up')}
                  </Button>
                </form>
                <form action={moveSectionAction}>
                  {hidden(section.sectionId)}
                  <input type="hidden" name="direction" value="down" />
                  <Button type="submit" variant="secondary" size="small" disabled={index === level.length - 1} aria-label={k('sections.downOf', { name })}>
                    {k('sections.down')}
                  </Button>
                </form>
                <form action={deleteSectionAction}>
                  {hidden(section.sectionId)}
                  <Button type="submit" variant="secondary" size="small" aria-label={k('sections.deleteOf', { name })}>
                    {k('sections.delete')}
                  </Button>
                </form>
              </div>
              <details className="mt-1 ps-3">
                <summary className="cursor-pointer text-sm text-link">{k('sections.renameOf', { name })}</summary>
                <div className="mt-2 flex flex-col gap-3">
                  <form action={saveSectionAction} className="flex flex-wrap items-end gap-2">
                    {hidden(section.sectionId)}
                    <input type="hidden" name="parentId" value={section.parentId ?? ''} />
                    {(['ru', 'uz', 'en'] as const).map((lang) => (
                      <div key={lang} className="flex min-w-0 flex-col gap-1">
                        <Label htmlFor={`rename-${section.sectionId}-${lang}`}>{k('nameIn', { language: k(`languages.${lang}`) })}</Label>
                        <Input
                          id={`rename-${section.sectionId}-${lang}`}
                          name={`name_${lang}`}
                          defaultValue={section.names[lang] ?? ''}
                          required={lang === 'ru'}
                          maxLength={SPACE_NAME_MAX}
                          autoComplete="off"
                          lang={lang}
                        />
                      </div>
                    ))}
                    <Button type="submit" variant="secondary" size="small">
                      {k('sections.rename')}
                    </Button>
                  </form>
                  <form action={moveSectionAction} className="flex flex-wrap items-end gap-2">
                    {hidden(section.sectionId)}
                    <div className="flex min-w-0 flex-col gap-1">
                      <Label htmlFor={`parent-${section.sectionId}`}>{k('sections.parentOf', { name })}</Label>
                      <Select id={`parent-${section.sectionId}`} name="parentId" defaultValue={section.parentId ?? ''}>
                        <option value="">{k('sections.root')}</option>
                        {parentsFor(section).map((parent) => (
                          <option key={parent.sectionId} value={parent.sectionId}>
                            {nameOf(parent)}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <Button type="submit" variant="secondary" size="small">
                      {k('sections.move')}
                    </Button>
                  </form>
                </div>
              </details>
              {renderLevel(section.sectionId)}
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <section aria-labelledby="space-sections" className="flex flex-col gap-3">
      <h2 id="space-sections" className="text-lg font-semibold">
        {k('sections.title')}
      </h2>
      <p className="text-sm text-secondary-foreground">{k('sections.intro')}</p>
      <nav aria-label={k('sections.treeLabel')} data-testid="space-sections">
        {sections.length === 0 ? <p className="text-sm text-secondary-foreground">{k('sections.empty')}</p> : renderLevel(null)}
      </nav>
      <Card className="max-w-prose">
        <CardContent className="pt-6">
          <form action={saveSectionAction} className="flex flex-col gap-3" aria-labelledby="section-add-title">
            <h3 id="section-add-title" className="font-semibold">
              {k('sections.add')}
            </h3>
            {hidden()}
            {(['ru', 'uz', 'en'] as const).map((lang) => (
              <div key={lang} className="flex flex-col gap-1">
                <Label htmlFor={`section-name-${lang}`}>{k('nameIn', { language: k(`languages.${lang}`) })}</Label>
                <Input id={`section-name-${lang}`} name={`name_${lang}`} required={lang === 'ru'} maxLength={SPACE_NAME_MAX} autoComplete="off" lang={lang} />
              </div>
            ))}
            <div className="flex flex-col gap-1">
              <Label htmlFor="section-parent">{k('sections.parent')}</Label>
              <Select id="section-parent" name="parentId" defaultValue="">
                <option value="">{k('sections.root')}</option>
                {parentsFor(null).map((parent) => (
                  <option key={parent.sectionId} value={parent.sectionId}>
                    {nameOf(parent)}
                  </option>
                ))}
              </Select>
            </div>
            <Button type="submit" className="self-start">
              {k('sections.submitAdd')}
            </Button>
          </form>
        </CardContent>
      </Card>
    </section>
  );
}
