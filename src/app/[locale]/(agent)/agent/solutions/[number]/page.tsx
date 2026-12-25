import { ArrowLeft, Eye } from 'lucide-react';
import { STATE_TONE } from '../../kb/_flow/tones';
import { localizedTitle } from '@/i18n/page-metadata';
import { after } from 'next/server';
import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { isLocale, type Locale } from '@/i18n/locales';
import { KB_AUDIENCES, KB_LEVELS } from '@/modules/hdk/api/constants';
import { reviewersFor } from '@/modules/hdk/api/approval';
import { solutionEditorState, solutionLanguages } from '@/modules/hdk/api/editor';
import { METRIC_PERIOD_DEFAULT, type MetricPeriod, noteArticleView } from '@/modules/hdk/api/article-metrics';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { AgentMark } from '@/ui/components/AgentMark';
import { PageHeader } from '@/ui/components/PageHeader';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { DocView } from '@/ui/doc/DocView';
import { FlowBar } from '../../kb/_flow/FlowBar';
import { ReviewNotes } from '../../kb/_flow/ReviewNotes';
import { editorPageLabels } from './_parts/labels';
import { loadEditorPage } from './_parts/load';
import { NotesPanel } from './_parts/NotesPanel';
import { PlanPanel } from './_parts/PlanPanel';
import { PropertiesPanel } from './_parts/PropertiesPanel';
import { DraftAiNotice, ErrorNotice, Notice, ResultNotices } from './_parts/ResultNotices';
import { SignaturesPanel } from './_parts/SignaturesPanel';
import { SourceThreads } from './_parts/SourceThreads';
import { LanguageTabs, TranslationControls } from './Languages';
import { TranslationSideBySide } from './TranslationSideBySide';
import { LinkChecks } from './LinkChecks';
import { sectionPaths, spaceName } from '../../kb/spaces/names';
import { type SpaceChoice, SolutionWorkspace } from './SolutionWorkspace';
import { ContextBindingsForm, type ContextBindingLabels } from './ContextBindingsForm';
import { saveContextBindingsAction } from './actions/context-bindings';
import { StartEdit } from './workspace/actions/StartEdit';
import { WhatChanged } from './workspace/actions/WhatChanged';
import { type ArticlePanelContent, type ArticlePanelKey, type ArticlePanelLabels, ArticlePanels } from './workspace/ArticlePanels';
import { ARTICLE_GRID } from './workspace/article-grid';
import { History } from './workspace/panels/History';
import { QualityPanel, type QualityPanelLabels } from './workspace/panels/QualityPanel';
import { plainQualityReport } from './workspace/panels/quality-report';
import { MetricsCard } from './MetricsCard';
import { SectionTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('agent.solutions.title');

// План HDK3, А3: слева текст, справа вкладки "Проверка", "Свойства", "История", "Связи" и "Показатели" (ArticlePanels);
// подписи и части вкладок лежат в _parts/.
//
// Редактор решения (план M5, задача 3; UX-W-01..05): документ с тремя блоками формы, модуль, флаг "только через
// сотрудника", автосохранение, история версий с возвратом и ссылка на предпросмотр. product видит текст только для
// чтения. Редактор грузится после показа страницы (решение 0046).
//
// Веха K1, задача 2 (решение 0202): опубликованная статья без черновика открывается только для чтения с кнопкой
// "Править" (SK2, шаг 1); у черновика поверх опубликованной есть "Что изменилось", в истории сравнение двух версий и
// откат у публикующего.
//
// Веха K2, задача 7, поток Д (ТЗ 18.9 строки 4537-4559; решения 0212, 0214, 0216): панель согласования FlowBar ("На
// проверку" с выбором рецензента) и замечания рецензента ReviewNotes в боковой панели; итог их действий возвращается
// сюда (flowDone, flowError). Версия на проверке, утверждённая или запланированная показана только для чтения: текст
// на согласовании не меняется. Отказ публикации назван причиной; правку опубликованной статьи публикующий может
// опубликовать срочно, выбрав второго сотрудника.

const FLOW_DONE = new Set(['submitted', 'withdrawn', 'rejected', 'published', 'scheduled', 'replied', 'resolved']);
const FLOW_ERRORS = new Set(['forbidden', 'invalid_input', 'unsaved', 'not_found', 'conflict', 'not_ready', 'publish', 'publish_review', 'publish_four_eyes', 'publish_public', 'publish_urgent_first', 'publish_block_review', 'publish_address']);
const IN_FLOW = new Set(['in_review', 'approved', 'scheduled']);

export default async function SolutionEditorPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ done?: string; error?: string; locale?: string; signature?: string; plan?: string; flowDone?: string; flowError?: string; translationError?: string; period?: string; sources?: string }> }) {
  const staff = await requireStaffActor();
  const { number } = await params;
  if (!/^\d{1,12}$/.test(number)) notFound();
  const { done, error, locale: requested, signature: signatureResult, plan: planResult, flowDone, flowError, translationError, period: periodParam, sources: sourcesParam } = await searchParams;
  const lang = requested && isLocale(requested) ? requested : undefined;
  const state = await solutionEditorState(staff, { number, ...(lang ? { locale: lang } : {}) });
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.solutions');
  const k = await getTranslations('agent.kb');
  if (!state) {
    // Языка у решения ещё нет: экран "перевода пока нет" с кнопками перевода (UX-W-06).
    const langs = lang ? await solutionLanguages(staff, { number }) : null;
    if (!langs || !lang || lang === langs.originalLocale) notFound();
    const row = langs.languages.find((l) => l.locale === lang);
    return (
      <>
        <PageHeader
          title={s('translations.emptyTitle', { language: s(`locales.${lang}`) })}
          breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: k('read.title'), href: '/agent/kb/read' }, { label: s('numberLabel', { number: langs.number }) }]}
          breadcrumbsLabel={t('breadcrumbs')}
        />
        <div className="flex flex-col gap-4" data-testid="translation-start">
          <LanguageTabs number={langs.number} current={lang} languages={langs.languages} />
          {done === 'requested' && <Notice tone="success">{s('translations.requested')}</Notice>}
          <ErrorNotice error={error} />
          {langs.archived ? (
            <Alert tone="info">{s('archivedNotice')}</Alert>
          ) : !langs.originalPublished ? (
            <Alert tone="info">{s('errors.no_original')}</Alert>
          ) : (
            <TranslationControls number={langs.number} locale={lang} aiStatus={row?.aiStatus ?? null} canWrite={langs.canWrite} hasDraft={false} />
          )}
        </div>
      </>
    );
  }
  // Просмотр сотрудника (веха K8, KB-53): после ответа (after), раз в 30 минут на сотрудника и статью, только если
  // копия этого языка опубликована и видна ему.
  after(() => noteArticleView(staff.actor, { number: state.number, locale: state.locale, zone: 'agent' }));
  // Показатели за период (веха K8, KB-53): по умолчанию 30 дней; без уровня 2 в пространстве статьи чисел нет.
  const period: MetricPeriod = periodParam === 'all' ? null : periodParam === '7' ? 7 : periodParam === '90' ? 90 : METRIC_PERIOD_DEFAULT;
  const locale = await getLocale();
  const place: Locale = isLocale(locale) ? locale : 'ru';
  const d = await getDates();
  const data = await loadEditorPage(staff, state, { period, place, allSources: sourcesParam === 'all' });
  const { flow, side, sources, qualityOn, followUpReviewers, lock } = data;
  const translation = state.locale !== state.originalLocale;
  const { labels, viewLabels, versionLabels, historyLabels, lockLabels, glossaryLabels } = await editorPageLabels({ translation, qualityOn });
  // Выбор пространства (веха K0, задача 5): пространства, где сотрудник автор и выше, и текущее пространство статьи.
  const spaceChoices: SpaceChoice[] = [];
  for (const space of data.spaces) {
    if (space.level < KB_LEVELS.author && space.spaceId !== state.spaceId) continue;
    const sections = space.sections;
    const nameOf = new Map(sections.map((section) => [section.sectionId, spaceName(section.names, place, s('space.noSection'))]));
    const paths = sectionPaths(sections, (sectionId) => nameOf.get(sectionId) ?? '');
    spaceChoices.push({
      code: space.code,
      name: spaceName(space.names, place, space.code),
      maxAudience: space.maxAudience,
      sections: sections.map((section) => ({ sectionId: section.sectionId, name: nameOf.get(section.sectionId) ?? '', path: paths.get(section.sectionId) ?? '', depth: section.depth })),
    });
  }
  // Веха K1, задачи 1 и 6: повторно используемые блоки для выбора и заставки. Вставить можно действующий блок с
  // аудиторией не уже статьи (база проверит то же); названия нужны для всех видимых блоков, уже стоящих в документе.
  const kbBlocks = await getTranslations('agent.kb.blocks');
  const quickSearch = await getTranslations('quickSearch');
  const audienceRank = (audience: string) => (KB_AUDIENCES as readonly string[]).indexOf(audience);
  const spaceNames = new Map(data.spaces.map((space) => [space.code, spaceName(space.names, place, space.code)]));
  const reusable = {
    choices: data.blocks
      .filter((block) => block.status === 'active' && audienceRank(block.audience) >= audienceRank(state.audience))
      .map((block) => ({
        blockId: block.blockId,
        name: block.name,
        spaceName: spaceNames.get(block.spaceCode) ?? block.spaceCode,
        published: Object.entries(block.languages)
          .filter(([, language]) => language.published)
          .map(([code]) => s(`locales.${code as Locale}`))
          .join(', '),
      })),
    names: {
      ...Object.fromEntries(data.blocks.map((block) => [block.blockId.toLowerCase(), block.name])),
      ...data.documentBlocks,
    },
    blockPath: `/${locale}/agent/kb/blocks`,
    labels: {
      title: kbBlocks('picker.title'),
      description: kbBlocks('picker.description'),
      search: kbBlocks('picker.search'),
      empty: kbBlocks('picker.empty'),
      emptyHint: kbBlocks('picker.emptyHint'),
      insert: kbBlocks('picker.insert'),
      close: kbBlocks('picker.close'),
      notPublished: kbBlocks('picker.notPublished'),
      loading: quickSearch('loading'),
      retry: quickSearch('retry'),
    },
  };
  const articleLinks = (n: number) => data.links.get(n) ?? null;
  const reusableView = (blockId: string) => {
    const name = reusable.names[blockId.toLowerCase()];
    return name ? { name, href: `${reusable.blockPath}/${blockId.toLowerCase()}` } : null;
  };
  const home = data.spaces.find((space) => space.spaceId === state.spaceId);
  const filePath = `/${locale}/agent/solutions/${state.number}/files`;
  const languageRow = state.languages.find((l) => l.locale === state.locale);
  const nameOf = new Map(data.directory.map((person) => [person.userId, person.name]));
  // Веха K2, поток Д: согласование рабочей версии языка (та же выборка, что у страницы рецензии).
  const discoveryLabels = await getTranslations('agent.kb.discovery');
  const audiences = await getTranslations('agent.kb.spaces.audiences');
  const pendingReview = flow?.version.state === 'in_review' ? flow.review.reviews.find(item =>
    item.round === flow.review.round && item.kind === 'step' && item.state === 'requested') : undefined;
  const f = await getTranslations('agent.kb.flow');
  const flowReviewers = flow?.canSubmit ? await reviewersFor(staff, { number: state.number, locale: state.locale, step: 1 }) : [];
  const desk = await getTranslations('agent.kb.desk');
  const inFlow = flow !== null && IN_FLOW.has(flow.version.state);
  const completedFlow = flowDone === 'scheduled' && flow?.version.state === 'published' ? 'published' : flowDone;
  const flowNotice =
    completedFlow && FLOW_DONE.has(completedFlow) ? (
      <Alert tone="success">{completedFlow === 'scheduled' && flow?.version.scheduledAt ? f('done.scheduledAt', { time: d.dateTime(flow.version.scheduledAt) }) : f(`done.${completedFlow}`)}</Alert>
    ) : flowError && FLOW_ERRORS.has(flowError) ? (
      <Alert tone="danger">{f(`errors.${flowError}`)}</Alert>
    ) : null;
  // Веха K5, поток В, задача 10 (UX-W-08, SK1 шаг 3): "Замечания AI" после панелей согласования. Пока проверка
  // выключена настройкой и отчётов у версии нет, панели и пункта готовности "проверка качества" нет.
  const sidePanels = flow || qualityOn || data.quality ? (
    <>
      {flow && (
        <div id="kb-approval" tabIndex={-1} className="min-w-0 scroll-mt-header">
          <FlowBar data={flow} reviewers={flowReviewers} back="editor" canPublishNow={state.canPublish && flow.review.policy.steps === 1 && flow.review.policy.selfPublish} />
        </div>
      )}
      {flow && flow.review.comments.length > 0 && <ReviewNotes data={flow} names={Object.fromEntries(nameOf)} userId={staff.actor.userId} back="editor" />}
      {(qualityOn || data.quality) && (
        <QualityPanel
          number={state.number}
          locale={state.locale}
          versionId={state.current.versionId}
          revision={state.current.revision}
          enabled={qualityOn}
          canRequest={state.canWrite && !state.archived}
          report={plainQualityReport(data.quality)}
          labels={(await getTranslations('agent.kb.quality')).raw('panel') as QualityPanelLabels}
        />
      )}
    </>
  ) : null;
  const title = state.current.title || s('untitled');
  const published = state.publishedVersionId !== null;
  // Опубликованная версия без черновика: только чтение и кнопка "Править" (решение 9 плана K1). У архивной статьи
  // редактор как раньше: возврат из архива публикует последнюю версию.
  const readOnlyPublished = state.canWrite && !state.archived && state.current.state === 'published';
  const otherHolder = lock?.holder && !lock.holder.mine ? lock.holder : null;
  const adminSolution = staff.actor.staffRole === 'admin' && state.type === 'solution';
  const basedOn = state.current.state === 'draft' && state.current.basedOnVersionId ? state.versions.find((version) => version.versionId === state.current.basedOnVersionId) : undefined;
  const v = await getTranslations('agent.kb.versions');
  const docView = (doc: typeof state.current.doc) => <DocView doc={doc} labels={viewLabels} imageSrc={(fileId) => `${filePath}/${fileId}`} articleLinks={articleLinks} reusableBlocks={reusableView} videoFrames />;

  // Вкладки, которые не зависят от того, правит сотрудник статью, читает её или ждёт проверки.
  const tabs: ArticlePanelContent = {
    properties: (
      <>
      <PropertiesPanel
        number={state.number}
        locale={state.locale}
        place={place}
        tags={translation ? null : { rows: data.tagRows, selected: data.tagIds, editable: state.canWrite && !state.archived, internal: state.audience === 'internal' }}
        exportable={published && !state.archived}
        archivable={state.canPublish && published && !state.archived && !translation}
      />
      {!translation && data.plan?.canPlan && <PlanPanel number={state.number} plan={data.plan} people={data.directory} {...(planResult ? { result: planResult } : {})} />}
      </>
    ),
    history: (
      <div id="kb-versions" tabIndex={-1} className="min-w-0 scroll-mt-header">
        <History
          number={state.number}
          locale={state.locale}
          versions={state.versions.map(({ versionId, number: n, state: versionState, title: versionTitle, isMachine, modifiedOn, changeNote, productVersion }) => ({ versionId, number: n, state: versionState, title: versionTitle, isMachine, modified: d.dateTime(modifiedOn), changeNote, productVersion }))}
          canWrite={state.canWrite}
          canPublish={state.canPublish && !state.archived}
          followUpReviewers={followUpReviewers.map((m) => ({ userId: m.userId, name: m.name }))}
          labels={historyLabels}
          versionLabels={versionLabels}
          filePath={filePath}
        />
      </div>
    ),
    links: (
      <>
        {!translation && <SignaturesPanel number={state.number} archived={state.archived} signatures={data.signatures} canBind={data.canBind} result={signatureResult} />}
        {state.canWrite && !state.archived && <LinkChecks staff={staff} number={state.number} locale={state.locale} versionId={state.current.versionId} />}
        {data.bindings && (
          <ContextBindingsForm {...data.bindings} labels={(await getTranslations()).raw('KbBindings') as ContextBindingLabels} saveAction={saveContextBindingsAction.bind(null, state.number)} />
        )}
        <NotesPanel number={state.number} archived={state.archived} notes={data.notes} nameOf={nameOf} />
      </>
    ),
    ...(translation ? {} : { metrics: <MetricsCard number={state.number} locale={state.locale} period={period} metrics={data.metrics} /> }),
  };
  const tabLabels = desk.raw('panels') as ArticlePanelLabels;
  // Итог действия внутри вкладки открывает её: привязка ошибки, период показателей.
  const initialTab: ArticlePanelKey = signatureResult ? 'links' : periodParam ? 'metrics' : 'check';
  // Рядом с оригиналом или перепиской вкладки встают под текст: трёх колонок на экране нет.
  const beside = Boolean(side) || sources.threads.length > 0;
  const readOnlyView = (content: ReactNode) => (
    <div className={beside ? 'flex min-w-0 flex-col gap-4' : ARTICLE_GRID}>
      {content}
      <ArticlePanels number={state.number} labels={tabLabels} initial={initialTab} content={{ check: sidePanels, ...tabs }} />
    </div>
  );

  return (
    <>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: k('read.title'), href: '/agent/kb/read' },
          ...(home ? [{ label: spaceName(home.names, place, home.code), href: `/agent/kb/read/b/${home.code}` }] : []),
          { label: '#' + state.number },
        ]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={
          <>
            {adminSolution && (
              <Link href="/agent/settings/knowledge" className={buttonVariants({ variant: 'ghost' })}>
                <ArrowLeft aria-hidden className="size-4" />{t('settings.knowledge.desk.manage')}
              </Link>
            )}
            <Link href={`/agent/solutions/${state.number}/preview${lang ? '?lang=' + state.locale : ''}`} className={buttonVariants({ variant: 'secondary' })}>
              <Eye className="size-4" aria-hidden />{s('preview.open')}
            </Link>
            {data.publicCopy && <a href={data.publicCopy} className={buttonVariants({ variant: 'secondary' })}>{discoveryLabels('openArticle')}</a>}
          </>
        }
      />
      <div className="flex min-w-0 flex-col gap-4">
        <Card className="flex min-w-0 flex-col gap-3 p-3 tablet:p-4">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="solution-labels">
            <span className="text-sm text-secondary-foreground">{discoveryLabels('audience', { value: audiences(state.audience) })}</span>
            {pendingReview && flow && <span className="text-sm text-secondary-foreground">{discoveryLabels('waiting', { step: pendingReview.step, total: flow.review.policy.steps })}</span>}
            {state.agentDraft && !published && <AgentMark label={t('aiStaff.mark')} />}
            {state.agentDraft?.revisesNumber && (
              <Link href={`/agent/solutions/${state.agentDraft.revisesNumber}`} className="text-sm text-link underline underline-offset-2">
                {t('aiStaff.revises', { ref: s('numberLabel', { number: state.agentDraft.revisesNumber }) })}
              </Link>
            )}
            {inFlow && flow && !state.archived && <StatusLabel tone={STATE_TONE[flow.version.state]}>{f(`states.${flow.version.state}`)}</StatusLabel>}
            {(!inFlow || published || state.archived) && <StatusLabel tone={state.archived ? 'orange' : published ? 'green' : 'gray'}>
              {s(`statuses.${state.archived ? 'archived' : published ? 'published' : 'draft'}`)}
            </StatusLabel>}
            {state.current.state === 'draft' && published && <StatusLabel tone="blue">{s('hasChanges')}</StatusLabel>}
            {basedOn && published && <span className="text-sm text-secondary-foreground" data-testid="draft-over-published">{v('overPublished', { number: basedOn.number })}</span>}
            <span className="text-sm text-secondary-foreground max-tablet:sr-only">{s('languageOf', { language: s(`locales.${state.locale}`) })}</span>
          </div>
          <LanguageTabs number={state.number} current={state.locale} languages={state.languages} />
        </Card>
        <ResultNotices done={done} translationError={translationError} />
        <DraftAiNotice number={state.number} locale={state.locale} status={translation ? null : (languageRow?.aiStatus ?? null)} fromTickets={sources.threads.length > 0} machine={!translation && state.current.isMachine} />
        {translation && !state.archived && (
          <TranslationControls number={state.number} locale={state.locale} aiStatus={languageRow?.aiStatus ?? null} canWrite={state.canWrite} hasDraft={state.current.state === 'draft'} />
        )}
        {flowNotice && <Notice>{flowNotice}</Notice>}
        <ErrorNotice error={error} locked />
        {state.archived && <Alert tone="info">{s('archivedNotice')}</Alert>}
        {!state.canWrite && <Alert tone="info">{s('readOnly')}</Alert>}

        <div className={beside ? 'grid gap-4 laptop:grid-cols-2' : 'contents'}>
          {side && <TranslationSideBySide view={side} canPublish={state.canPublish && !state.archived} render={docView} />}
          {inFlow && flow ? (
            // Версия на согласовании: только чтение (ТЗ 18.9 "Пока статья на проверке, текст не меняется").
            <div className="flex min-w-0 flex-col gap-4" data-testid="solution-in-flow" data-state={flow.version.state}>
              <Alert tone="info">{s('flowLocked', { state: f(`states.${flow.version.state}`) })}</Alert>
              {readOnlyView(
                <Card id="kb-content" tabIndex={-1} className="flex min-w-0 scroll-mt-header flex-col gap-3 p-4">
                  <SectionTitle>{flow.version.title || s('untitled')}</SectionTitle>
                  {docView(flow.version.doc)}
                </Card>,
              )}
            </div>
          ) : state.canWrite ? (
            <SolutionWorkspace
              // Новая версия строки (возврат версии, публикация) заново создаёт редактор с её текстом.
              key={`${state.current.versionId}:${state.current.revision}:${otherHolder?.userId ?? ''}`}
              number={state.number}
              locale={state.locale}
              initial={{
                versionId: state.current.versionId,
                revision: state.current.revision,
                title: state.current.title,
                doc: state.current.doc,
                fields: { summary: state.current.summary, productVersion: state.current.productVersion ?? '', changeNote: state.current.changeNote },
              }}
              canWrite={!readOnlyPublished && !otherHolder}
              lock={{ holder: otherHolder, canForceRelease: lock?.canForceRelease ?? false, labels: lockLabels }}
              // EXT1-4c (решение 0346): правка вдвоём; у чужого черновика кнопка "Править вместе".
              coEdit={{
                canJoin: Boolean(otherHolder) && !state.archived && state.current.state === 'draft',
                labels: { join: k('coedit.join'), joined: k('coedit.joined'), inArticle: k('coedit.inArticle', { names: '{names}' }), busy: k('coedit.busy', { name: '{name}' }), failed: k('coedit.failed') },
              }}
              versionLabels={versionLabels}
              hasPublished={published}
              actions={
                readOnlyPublished && !otherHolder ? (
                  <StartEdit number={state.number} locale={state.locale} labels={versionLabels.edit} />
                ) : basedOn && published ? (
                  <WhatChanged number={state.number} locale={state.locale} labels={versionLabels} filePath={filePath} />
                ) : null
              }
              modules={data.modules.map((m) => ({ moduleId: m.moduleId, name: m.name }))}
              meta={{
                moduleId: state.moduleId,
                // Переключатель этапа 1 знает две аудитории; public сотрудник не ставит (решение 0190), а у уже публичной
                // статьи редактор его сохраняет (веха K2, решение 0212, п. 11).
                audience: state.audience,
                editable: !state.archived && !translation,
                type: state.type,
                spaceCode: home?.code ?? '',
                sectionId: state.sectionId,
              }}
              spaces={spaceChoices}
              reusable={reusable}
              glossary={{ terms: data.terms, locale: state.locale, labels: glossaryLabels }}
              labels={labels}
              filePath={filePath}
              review={state.review}
              isMachine={state.current.isMachine}
              // Действующую версию публиковать нечего: кнопка остаётся у черновика и у возврата из архива.
              canPublish={state.canPublish && !readOnlyPublished}
              archived={state.archived}
              panels={sidePanels}
              tabs={tabs}
              tabLabels={tabLabels}
              initialTab={initialTab}
              stacked={beside}
              // Срочная правка только у черновика поверх опубликованной версии (первая публикация срочной не бывает).
              {...(state.canPublish && published && state.current.state === 'draft' && !state.archived ? { urgentReviewers: followUpReviewers.map((m) => ({ userId: m.userId, name: m.name })) } : {})}
            />
          ) : (
            readOnlyView(<Card id="kb-content" tabIndex={-1} className="min-w-0 scroll-mt-header p-4">{docView(state.current.doc)}</Card>)
          )}
          {sources.threads.length > 0 && (
            <SourceThreads sources={sources} allHref={`/agent/solutions/${state.number}?${new URLSearchParams({ ...(lang ? { locale: state.locale } : {}), sources: 'all' }).toString()}#solution-sources`} />
          )}
        </div>
      </div>
    </>
  );
}
