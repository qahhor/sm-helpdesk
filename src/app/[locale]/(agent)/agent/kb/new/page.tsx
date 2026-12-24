import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { isLocale, type Locale, LOCALES } from '@/i18n/locales';
import { ARTICLE_TYPES, KB_LEVELS, TITLE_MAX } from '@/modules/hdk/api/constants';
import { aiAuthoringEnabled } from '@/modules/hdk/api/ai-authoring';
import { publishedReleaseSources } from '@/modules/hdk/api/ai-draft';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { listTemplates } from '@/modules/hdk/api/templates';
import { listActiveModules } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { PageHeader } from '@/ui/components/PageHeader';
import { sectionPaths, spaceName } from '../spaces/names';
import { NewArticleForm } from './NewArticleForm';
import { createInitial, refusalInitial } from './refusal';
import { formatTicketRef } from '@/lib/ticket-ref';

export const generateMetadata = localizedTitle('agent.kb.list.new.title');

// "Новая статья" (веха K1, задача 9; SK1, шаг 1 "Автор нажимает "Новая статья", выбирает пространство, раздел и
// шаблон"; решение 18 плана K1). В выборе только пространства, где сотрудник автор и выше; шаблоны вида и языка из
// hdk_templates (задача 5), без строки шаблона статья начнётся с заготовки вида. Аудитории public нет до K2.

const ERRORS = new Set(['forbidden', 'invalid_input', 'not_found', 'conflict']);
// Веха K5, задача 11: отказы "Создать с Claude" своим текстом, с номерами обращений.
const AI_ERRORS = new Set(['disabled', 'ai_disabled', 'not_resolved', 'not_found', 'invalid_input', 'forbidden', 'conflict', 'rate_limited']);

export default async function KbNewArticlePage({ searchParams }: { searchParams: Promise<{ from?: string; error?: string; space?: string; type?: string; ai_error?: string; numbers?: string; lang?: string; section?: string; source?: string; article?: string; tickets?: string; release?: string; title?: string; module?: string; template?: string; internal?: string; signature?: string }> }) {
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
  const query = await searchParams;
  const { error, space: wanted, type: wantedType, ai_error: aiError, numbers } = query;
  // Отказ "Создать с Claude": выбор автора из адреса (решение 0244, U-I10).
  const back = aiError ? refusalInitial(query) : null;
  // План HDK2, У16 и У24: ввод обычного создания после отказа и сигнатура частой ошибки.
  const kept = createInitial(query);
  const keptLang = !aiError && query.lang && isLocale(query.lang) ? query.lang : null;
  const keptSection = !aiError ? refusalInitial({ ...(query.section ? { section: query.section } : {}) }).sectionId : null;
  const modules = await listActiveModules(staff.actor, page);
  const aiEnabled = await aiAuthoringEnabled();
  const releases = aiEnabled ? await publishedReleaseSources(staff) : [];
  const ad = await getTranslations('agent.kb.aiDraft');
  // Номера обращений из адреса: только цифры и запятые, показываются текстом.
  const aiNumbers = (numbers ?? '').split(',').filter((n) => /^[0-9]{1,12}$/.test(n)).slice(0, 5).map((n) => formatTicketRef(Number(n))).join(', ');
  const aiErrorKey = aiError === 'not_found' && aiNumbers ? 'tickets_not_found' : aiError;
  const initialSpace = spaces.find((space) => space.code === wanted)?.code ?? spaces.find((space) => space.code === 'clients')?.code ?? spaces[0]!.code;
  const initialType = wantedType && (ARTICLE_TYPES as readonly string[]).includes(wantedType) ? wantedType : 'instruction';

  const inSettings = query.from === 'knowledge' && initialType === 'solution' && staff.actor.staffRole === 'admin';
  const heading = inSettings ? s('newTitle') : l('new.title');
  return (
    <>
      <PageHeader
        title={heading}
        breadcrumbs={inSettings
          ? [{ label: t('settings.title'), href: '/agent/settings' }, { label: s('title'), href: '/agent/settings/knowledge' }, { label: heading }]
          : [{ label: t('home.title'), href: '/agent' }, { label: l('title'), href: '/agent/kb' }, { label: heading }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      {aiError && AI_ERRORS.has(aiError) && (
        <FocusNotice className="scroll-mt-header" dropParams={['error', 'ai_error', 'numbers']}>
          <Alert tone="danger">{ad(`errors.${aiErrorKey as 'disabled'}`, { numbers: aiNumbers })}</Alert>
        </FocusNotice>
      )}
      {error && ERRORS.has(error) && (
        <FocusNotice className="scroll-mt-header" dropParams={['error', 'ai_error', 'numbers']}>
          <Alert tone="danger">{l(`new.errors.${error}`)}</Alert>
        </FocusNotice>
      )}
      <NewArticleForm
        releases={releases}
        spaces={spaces.map((space) => {
          const names = new Map(space.sections.map((section) => [section.sectionId, spaceName(section.names, place, s('space.noSection'))]));
          const paths = sectionPaths(space.sections, (id) => names.get(id) ?? '');
          return { code: space.code, name: spaceName(space.names, place, space.code), internalOnly: space.maxAudience === 'internal', sections: space.sections.map((section) => ({ sectionId: section.sectionId, path: paths.get(section.sectionId) ?? '' })) };
        })}
        templates={templates.map((row) => ({ templateId: row.templateId, type: row.type, locale: row.locale, name: row.name, isDefault: row.isDefault }))}
        types={ARTICLE_TYPES.map((value) => ({ value, label: k(`types.${value}`) }))}
        modules={modules.map((row) => ({ value: row.moduleId, label: row.name }))}
        locales={LOCALES.map((value) => ({ value, label: s(`locales.${value}`) }))}
        initial={{
          spaceCode: initialSpace,
          type: initialType,
          locale: back?.locale ?? keptLang ?? place,
          sectionId: back?.sectionId ?? keptSection,
          title: kept.title,
          moduleId: kept.moduleId,
          templateId: kept.templateId,
          internal: kept.internal,
          signatureId: kept.signatureId,
          aiSource: aiEnabled ? (back?.aiSource ?? null) : null,
          aiArticle: back?.aiArticle ?? '',
          aiRelease: back?.aiRelease ?? '',
          aiTickets: back?.aiTickets ?? '',
        }}
        titleMax={TITLE_MAX}
        inSettings={inSettings}
        desk={inSettings ? { ...k.raw('desk'), draftHint: t('settings.knowledge.desk.prepare') } : k.raw('desk')}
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
          internalHint: k('desk.internal'),
          internalForced: l('new.internalForced'),
          module: s('fields.module'),
          noModule: s('noModule'),
          submit: inSettings ? t('settings.knowledge.desk.create') : l('new.submit'),
        }}
        ai={
          aiEnabled
            ? {
                title: ad('title'),
                intro: ad('intro'),
                source: ad('source'),
                sources: { none: ad('sources.none'), article: ad('sources.article'), release: ad('sources.release'), release_note: ad('sources.release_note'), tickets: ad('sources.tickets') },
                releaseVersion: ad('releaseVersion'),
                selectRelease: ad('selectRelease'),
                articleNumber: ad('articleNumber'),
                articleHint: ad('articleHint'),
                releaseHint: ad('releaseHint'),
                tickets: ad('tickets'),
                ticketsHint: ad('ticketsHint'),
                submit: ad('submit'),
              }
            : null
        }
      />
    </>
  );
}
