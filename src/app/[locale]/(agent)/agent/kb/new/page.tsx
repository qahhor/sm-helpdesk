import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { isLocale, type Locale, LOCALES } from '@/i18n/locales';
import { ARTICLE_TYPES, KB_LEVELS, TITLE_MAX } from '@/modules/hdk/api/constants';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { listTemplates } from '@/modules/hdk/api/templates';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { PageHeader } from '@/ui/components/PageHeader';
import { sectionPaths, spaceName } from '../spaces/names';
import { NewArticleForm } from './NewArticleForm';

// "Новая статья" (веха K1, задача 9; SK1, шаг 1 "Автор нажимает "Новая статья", выбирает пространство, раздел и
// шаблон"; решение 18 плана K1). В выборе только пространства, где сотрудник автор и выше; шаблоны вида и языка из
// hdk_templates (задача 5), без строки шаблона статья начнётся с заготовки вида. Аудитории public нет до K2.

const ERRORS = new Set(['forbidden', 'invalid_input', 'not_found', 'conflict']);

export default async function KbNewArticlePage({ searchParams }: { searchParams: Promise<{ error?: string; space?: string; type?: string }> }) {
  const staff = await requireStaffActor();
  const spaces = (await visibleSections(staff)).filter((space) => space.level >= KB_LEVELS.author);
  if (spaces.length === 0) notFound();
  const templates = await listTemplates(staff);
  const t = await getTranslations('agent');
  const k = await getTranslations('agent.kb');
  const l = await getTranslations('agent.kb.list');
  const s = await getTranslations('agent.solutions');
  const page = await getLocale();
  const place: Locale = isLocale(page) ? page : 'ru';
  const { error, space: wanted, type: wantedType } = await searchParams;
  const initialSpace = spaces.find((space) => space.code === wanted)?.code ?? spaces.find((space) => space.code === 'clients')?.code ?? spaces[0]!.code;
  const initialType = wantedType && (ARTICLE_TYPES as readonly string[]).includes(wantedType) ? wantedType : 'instruction';

  return (
    <>
      <PageHeader
        title={l('new.title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: l('title'), href: '/agent/kb' }, { label: l('new.title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      {error && ERRORS.has(error) && (
        <FocusNotice className="scroll-mt-header">
          <Alert tone="danger">{l(`new.errors.${error}`)}</Alert>
        </FocusNotice>
      )}
      <Card className="max-w-prose">
        <CardContent className="pt-6">
          <NewArticleForm
            spaces={spaces.map((space) => {
              const names = new Map(space.sections.map((section) => [section.sectionId, spaceName(section.names, place, s('space.noSection'))]));
              const paths = sectionPaths(space.sections, (id) => names.get(id) ?? '');
              return { code: space.code, name: spaceName(space.names, place, space.code), internalOnly: space.maxAudience === 'internal', sections: space.sections.map((section) => ({ sectionId: section.sectionId, path: paths.get(section.sectionId) ?? '' })) };
            })}
            templates={templates.map((row) => ({ templateId: row.templateId, type: row.type, locale: row.locale, name: row.name, isDefault: row.isDefault }))}
            types={ARTICLE_TYPES.map((value) => ({ value, label: k(`types.${value}`) }))}
            locales={LOCALES.map((value) => ({ value, label: s(`locales.${value}`) }))}
            initial={{ spaceCode: initialSpace, type: initialType, locale: place }}
            titleMax={TITLE_MAX}
            labels={{
              title: s('fields.title'),
              locale: s('fields.locale'),
              space: s('space.space'),
              spaceHint: s('space.spaceHint'),
              section: s('space.section'),
              noSection: s('space.noSection'),
              type: s('space.type'),
              typeHint: s('space.regulationHint'),
              template: l('new.template'),
              templateHint: l('new.templateHint'),
              noTemplate: l('new.noTemplate'),
              internal: s('fields.internal'),
              internalHint: s('fields.internalHint'),
              internalForced: l('new.internalForced'),
              submit: l('new.submit'),
            }}
          />
        </CardContent>
      </Card>
    </>
  );
}
