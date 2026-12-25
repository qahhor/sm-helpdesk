import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { SPACE_NAME_MAX } from '@/modules/hdk/api/constants';
import { Card, CardContent } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { EmptyState } from '@/ui/components/EmptyState';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { KeptForm } from '../../_flow/KeptForm';
import { deleteSectionAction, moveSectionAction, saveSectionAction } from '../actions';
import { type Names, sectionPaths, spaceName } from '../names';
import { SectionEditPanel, SectionTreeProvider, type TreeOption } from './SectionEditPanel';
import { SectionExportPanel } from './SectionExportPanel';
import { parentsFor } from './section-tree';
import { SectionTitle } from '@/ui/components/typography';

// Дерево разделов пространства (веха K0, задача 5; KB-33): не глубже трёх уровней, порядок вручную кнопками "Выше" и
// "Ниже", перенос выбором родителя (перетаскивания нет, план K0). Глубину, пространство родителя и пустоту раздела при
// удалении проверяет база; экран не предлагает родителя, под которым раздел оказался бы глубже трёх уровней. Порядок
// статей раздела задаётся на отдельной странице раздела (KB-33, решение 0315): ссылка "Порядок статей" у раздела.

export type SectionItem = { sectionId: string; number: number; parentId: string | null; depth: number; names: Names; descriptions: Names; articleCount: number };

export async function SectionsTree({ code, sections, locale, moved, notice }: { code: string; sections: SectionItem[]; locale: Locale; moved?: string; notice?: ReactNode }) {
  const k = await getTranslations('agent.kb.spaces');
  const exports = await getTranslations('kbReader.export');
  // Подписи формы выгрузки один раз на страницу: сама форма монтируется у раскрытого раздела.
  const exportLabels = {
    format: exports('format'), start: exports('start'), submitting: exports('submitting'), queued: exports('queued'), running: exports('running'), ready: exports('ready'),
    failed: exports('failed'), expired: exports('expired'), unavailable: exports('unavailable'), limited: exports('limited'), download: exports('download'), refresh: exports('refresh'),
  };
  const nameOf = (section: SectionItem) => spaceName(section.names, locale, k('sections.untitled'));
  const byId = new Map(sections.map((section) => [section.sectionId, section]));
  const paths = sectionPaths(sections, (sectionId) => nameOf(byId.get(sectionId)!));
  const hidden = (sectionId?: string) => (
    <>
      <input type="hidden" name="code" value={code} />
      {sectionId && <input type="hidden" name="sectionId" value={sectionId} />}
    </>
  );
  // Разделы с путём от корня приходят странице один раз: варианты родителя строит форма открытого раздела.
  const items: TreeOption[] = sections.map((section) => ({ sectionId: section.sectionId, parentId: section.parentId, depth: section.depth, path: paths.get(section.sectionId)! }));
  const errors = { duplicate_section: k('errors.duplicate_section'), invalid_section: k('errors.invalid_section') };
  const treeLabels = {
    errors,
    root: k('sections.root'),
    rename: k('sections.rename'),
    move: k('sections.move'),
    place: k('order.place'),
    nameIn: { ru: k('nameIn', { language: k('languages.ru') }), uz: k('nameIn', { language: k('languages.uz') }), en: k('nameIn', { language: k('languages.en') }) },
    descriptionIn: {
      ru: k('sections.descriptionIn', { language: k('languages.ru') }),
      uz: k('sections.descriptionIn', { language: k('languages.uz') }),
      en: k('sections.descriptionIn', { language: k('languages.en') }),
    },
    descriptionHint: k('sections.descriptionHint'),
  };

  const renderLevel = (parentId: string | null): ReactNode => {
    const level = sections.filter((s) => s.parentId === parentId);
    if (level.length === 0) return null;
    return (
      <ul className={parentId === null ? 'flex flex-col gap-2' : 'mt-2 flex flex-col gap-2 border-s border-border ps-4'}>
        {level.map((section, index) => {
          const name = nameOf(section);
          const described = section.sectionId === moved ? 'move-result' : undefined;
          return (
            <li key={section.sectionId} data-section={section.sectionId} data-depth={section.depth}>
              {/* На узком экране название занимает строку, кнопки идут ниже одной группой (проверка K0, F10). */}
              <Card className="flex flex-wrap items-center gap-2 p-3">
                <span className="min-w-0 flex-1 break-words font-medium max-tablet:basis-full">{name}</span>
                <span className="text-xs text-secondary-foreground">{k('sections.depth', { depth: section.depth })}</span>
                <Link
                  href={`/agent/kb/spaces/${code}/sections/${section.number}`}
                  className="inline-flex min-h-target items-center text-sm font-semibold text-link underline-offset-2 hover:underline"
                  aria-label={k('sections.articlesOf', { count: section.articleCount, name })}
                >
                  {k('sections.articles', { count: section.articleCount })}
                </Link>
                <form action={moveSectionAction}>
                  {hidden(section.sectionId)}
                  <input type="hidden" name="direction" value="up" />
                  <SubmitButton variant="secondary" size="small" disabled={index === 0} data-move={`${section.sectionId}:up`} aria-describedby={described} aria-label={k('sections.upOf', { name })}>
                    {k('sections.up')}
                  </SubmitButton>
                </form>
                <form action={moveSectionAction}>
                  {hidden(section.sectionId)}
                  <input type="hidden" name="direction" value="down" />
                  <SubmitButton variant="secondary" size="small" disabled={index === level.length - 1} data-move={`${section.sectionId}:down`} aria-describedby={described} aria-label={k('sections.downOf', { name })}>
                    {k('sections.down')}
                  </SubmitButton>
                </form>
                <form action={deleteSectionAction}>
                  {hidden(section.sectionId)}
                  <ConfirmSubmit size="small" label={k('sections.delete')} ariaLabel={k('sections.deleteOf', { name })} question={k('sections.deleteQuestion', { name })} confirm={k('sections.deleteConfirm')} cancel={k('sections.cancel')} />
                </form>
              </Card>
              <SectionEditPanel
                sectionId={section.sectionId}
                parentId={section.parentId}
                names={section.names}
                descriptions={section.descriptions}
                summary={k('sections.renameOf', { name })}
                parentLabel={k('sections.parentOf', { name })}
                place={{ index, count: level.length, label: k('order.placeOf', { name }), set: k('order.placeSet', { name }) }}
              />
              <SectionExportPanel number={section.number} locale={locale} summary={exports('sectionAction', { name })} labels={exportLabels} />
              {renderLevel(section.sectionId)}
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <section aria-labelledby="space-sections" className="flex scroll-mt-header flex-col gap-3">
      <SectionTitle id="space-sections">
        {k('sections.title')}
      </SectionTitle>
      {notice}
      <p className="text-sm text-secondary-foreground">{k('sections.intro')}</p>
      {/* Набор форм, а не навигация: группа с подписью (проверка K0, F11). */}
      <div role="group" aria-label={k('sections.treeLabel')} data-testid="space-sections">
        {sections.length === 0 ? (
          <EmptyState size="compact" text={k('sections.empty')} />
        ) : (
          <SectionTreeProvider code={code} items={items} labels={treeLabels}>
            {renderLevel(null)}
          </SectionTreeProvider>
        )}
      </div>
      <Card className="max-w-prose">
        <CardContent className="pt-6">
          <KeptForm action={saveSectionAction} errors={errors} className="flex flex-col gap-3" aria-labelledby="section-add-title">
            <SectionTitle as="h3" size="sub" id="section-add-title">
              {k('sections.add')}
            </SectionTitle>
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
                {parentsFor(sections, null).map((parent) => (
                  <option key={parent.sectionId} value={parent.sectionId}>
                    {paths.get(parent.sectionId)}
                  </option>
                ))}
              </Select>
            </div>
            <SubmitButton className="self-start">
              {k('sections.submitAdd')}
            </SubmitButton>
          </KeptForm>
        </CardContent>
      </Card>
    </section>
  );
}
