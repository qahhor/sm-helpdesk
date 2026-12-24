import { Archive, ArrowLeft, BookOpen, ClipboardCheck, Download, Eye, History as HistoryIcon, Settings2, Stamp } from 'lucide-react';
import { STATE_TONE } from '../../kb/_flow/tones';
import { localizedTitle } from '@/i18n/page-metadata';
import { after } from 'next/server';
import { publicCopyPath } from '@/modules/hdk/api/public';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { ExportActions } from '@/ui/reader/ExportActions';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { isLocale, type Locale } from '@/i18n/locales';
import { ARTICLE_TYPES, KB_AUDIENCES, KB_LEVELS } from '@/modules/hdk/api/constants';
import { followUpReviewersFor, reviewersFor } from '@/modules/hdk/api/approval';
import { reviewPage } from '@/modules/hdk/api/review-page';
import { solutionEditorState, solutionLanguages, staffArticleLinks } from '@/modules/hdk/api/editor';
import { translationView } from '@/modules/hdk/api/translations';
import { getContextLinks } from '@/modules/hdk/api/context-help';
import { documentBlockNames, listBlocks } from '@/modules/hdk/api/reusable';
import { lockStatus } from '@/modules/hdk/api/locks';
import { solutionSourceThreads } from '@/modules/hdk/api/from-ticket';
import { canBindSolutionSignatures, solutionSignatures } from '@/modules/hdk/api/signatures';
import { STAFF_NOTE_MAX } from '@/modules/hdk/api/constants';
import { listNotes } from '@/modules/hdk/api/staff-notes';
import { aiAuthoringEnabled } from '@/modules/hdk/api/ai-authoring';
import { isHdkError } from '@/modules/hdk/api/errors';
import { qualityReport } from '@/modules/hdk/api/quality';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { articleTags, listTags } from '@/modules/hdk/api/tags';
import { glossaryForEditor } from '@/modules/hdk/api/glossary';
import { listActiveModules } from '@/modules/hdr/api';
import { articleMetrics, METRIC_PERIOD_DEFAULT, type MetricPeriod, noteArticleView } from '@/modules/hdk/api/article-metrics';
import { listStaffDirectory, requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { AgentMark } from '@/ui/components/AgentMark';
import { PageHeader } from '@/ui/components/PageHeader';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { DocView } from '@/ui/doc/DocView';
import { editorBlockLabels } from '@/ui/doc/editor/block-labels';
import type { SolutionEditorLabels } from '@/ui/doc/editor/SolutionEditor';
import type { ScreenshotLabels } from '@/ui/doc/ScreenshotMarkup';
import { archiveAction, bindSignatureAction, unbindSignatureAction } from '../actions';
import { FlowBar } from '../../kb/_flow/FlowBar';
import { ReviewNotes } from '../../kb/_flow/ReviewNotes';
import type { NotAllowedReason, ReviewLabels } from './ReviewPanel';
import { LanguageTabs, TranslationControls } from './Languages';
import { TranslationSideBySide } from './TranslationSideBySide';
import { LinkChecks } from './LinkChecks';
import { DraftAiWatch } from './DraftAiWatch';
import { sectionPaths, spaceName } from '../../kb/spaces/names';
import { type SpaceChoice, SolutionWorkspace, type WorkspaceLabels } from './SolutionWorkspace';
import { TagsPicker } from './TagsPicker';
import { ContextBindingsForm, type ContextBindingLabels } from './ContextBindingsForm';
import { saveContextBindingsAction } from './actions/context-bindings';
import { StartEdit } from './workspace/actions/StartEdit';
import { WhatChanged } from './workspace/actions/WhatChanged';
import { History, type HistoryLabels } from './workspace/panels/History';
import type { VersionLabels } from './workspace/version-labels';
import { StaffNotes } from './workspace/panels/StaffNotes';
import { QualityPanel, type QualityPanelLabels } from './workspace/panels/QualityPanel';
import { plainQualityReport } from './workspace/panels/quality-report';
import { MetricsCard } from './MetricsCard';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Table, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { SectionTitle } from '@/ui/components/typography';
import { limited } from '@/lib/limited';
import { Checkbox } from '@/ui/components/checkbox';

export const generateMetadata = localizedTitle('agent.solutions.title');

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

const TOOLBAR_KEYS = [
  'area',
  'toolbar',
  'bold',
  'italic',
  'code',
  'link',
  'linkPrompt',
  'heading2',
  'heading3',
  'paragraph',
  'bulletList',
  'orderedList',
  'step',
  'calloutWarning',
  'calloutInfo',
  'image',
  'table',
  'addRow',
  'addColumn',
  'deleteTable',
  'moveUp',
  'moveDown',
  'undo',
  'redo',
] as const satisfies readonly (keyof SolutionEditorLabels)[];
const SCREENSHOT_KEYS = [
  'title',
  'description',
  'close',
  'pasteHint',
  'chooseFile',
  'tools',
  'arrow',
  'frame',
  'number',
  'blur',
  'undo',
  'alt',
  'altHint',
  'insert',
  'uploading',
  'failed',
  'notImage',
  'canvas',
] as const satisfies readonly (keyof ScreenshotLabels)[];
const ERRORS = new Set(['forbidden', 'invalid_input', 'not_found', 'no_original', 'conflict']);
const TRANSLATION_ERRORS = new Set(['conflict', 'not_ready', 'forbidden', 'not_found', 'invalid_input']);
const FLOW_DONE = new Set(['submitted', 'withdrawn', 'rejected', 'published', 'scheduled', 'replied', 'resolved']);
const FLOW_ERRORS = new Set(['forbidden', 'invalid_input', 'unsaved', 'not_found', 'conflict', 'not_ready', 'publish', 'publish_review', 'publish_four_eyes', 'publish_public', 'publish_urgent_first', 'publish_block_review', 'publish_address']);
const IN_FLOW = new Set(['in_review', 'approved', 'scheduled']);
// Список здесь, а не в ReviewPanel: значение из файла 'use client' сервер получает ссылкой, а не массивом.
/** План HDK2, У17: отметки итогов в адресе снимаются после показа, перечитанная страница итог не повторяет. */
const RESULT_PARAMS = ['done', 'error', 'translationError', 'signature', 'taken', 'flowDone', 'flowError'] as const;
const NOT_ALLOWED_REASONS = ['review', 'four_eyes', 'public', 'urgent_first', 'block_review', 'address'] as const satisfies readonly NotAllowedReason[];
const FINDING_KINDS = ['phone', 'email', 'inn', 'pinfl', 'digits', 'server', 'internal', 'link', 'ai_phrase'] as const;

/**
 * План HDK2, М19: загрузка начата заранее и ждётся там, где нужна. Обработчик снимает предупреждение о
 * необработанном отказе, пока страница ждёт другие загрузки; отказ всё равно приходит в await.
 */
/** Сколько загрузок страницы идут сразу: каждая занимает соединение пула (по умолчанию 10 на процесс). */
const LOADS_AT_ONCE = 4;

function started<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => undefined);
  return promise;
}

export default async function SolutionEditorPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ done?: string; error?: string; locale?: string; signature?: string; taken?: string; flowDone?: string; flowError?: string; translationError?: string; period?: string; sources?: string }> }) {
  const staff = await requireStaffActor();
  const { number } = await params;
  if (!/^\d{1,12}$/.test(number)) notFound();
  const { done, error, locale: requested, signature: signatureResult, taken, flowDone, flowError, translationError, period: periodParam, sources: sourcesParam } = await searchParams;
  const lang = requested && isLocale(requested) ? requested : undefined;
  const state = await solutionEditorState(staff, { number, ...(lang ? { locale: lang } : {}) });
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.solutions');
  if (!state) {
    // Языка у решения ещё нет: экран "перевода пока нет" с кнопками перевода (UX-W-06).
    const langs = lang ? await solutionLanguages(staff, { number }) : null;
    if (!langs || !lang || lang === langs.originalLocale) notFound();
    const row = langs.languages.find((l) => l.locale === lang);
    return (
      <>
        <PageHeader
          title={s('translations.emptyTitle', { language: s(`locales.${lang}`) })}
          breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: s('title'), href: '/agent/solutions' }, { label: s('numberLabel', { number: langs.number }) }]}
          breadcrumbsLabel={t('breadcrumbs')}
        />
        <div className="flex flex-col gap-4" data-testid="translation-start">
          <LanguageTabs number={langs.number} current={lang} languages={langs.languages} />
          {done === 'requested' && (
            <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
              <Alert tone="success">{s('translations.requested')}</Alert>
            </FocusNotice>
          )}
          {error && ERRORS.has(error) && (
            <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
              <Alert tone="danger">{s(`errors.${error}`)}</Alert>
            </FocusNotice>
          )}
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
  // План HDK2, М19: загрузки, которым нужна только статья, идут параллельно, а не друг за другом.
  const original = state.locale === state.originalLocale;
  const run = limited(LOADS_AT_ONCE);
  const load = <T,>(task: () => Promise<T>) => started(run(task));
  const loads = {
    metrics: load(() => articleMetrics(staff, { articleIds: [state.articleId], periodDays: period })),
    spaces: load(() => visibleSections(staff)),
    blocks: load(() => listBlocks(staff)),
    documentBlocks: load(() => documentBlockNames(staff, state.current.doc)),
    // Теги у статьи, а не у языка: только на экране оригинала.
    tags: started(Promise.all([original ? run(() => listTags(staff)) : Promise.resolve([]), original ? run(() => articleTags(staff, { number: state.number })) : Promise.resolve([])])),
    notes: started(Promise.all([run(() => listNotes(staff, { number: state.number })), run(() => listStaffDirectory(staff))])),
    followUp: state.canPublish && !state.archived ? load(() => followUpReviewersFor(staff, { number: state.number })) : Promise.resolve([]),
    flow: load(() => reviewPage(staff, { number: state.number, locale: state.locale })),
    publicCopy: state.archived ? Promise.resolve(null) : load(() => publicCopyPath({ number: state.number, locale: state.locale })),
    qualityOn: load(() => aiAuthoringEnabled()),
    quality: load(() => qualityReport(staff, { number: state.number, locale: state.locale, versionId: state.current.versionId })),
  };
  const metrics = (await loads.metrics).get(state.articleId) ?? null;
  const toolbar = await getTranslations('dev.editor.toolbar');
  const locale = await getLocale();
  const d = await getDates();
  const modules = await listActiveModules(staff.actor, locale);
  const place: Locale = isLocale(locale) ? locale : 'ru';
  const k = await getTranslations('agent.kb');
  // Выбор пространства (веха K0, задача 5): пространства, где сотрудник автор и выше, и текущее пространство статьи.
  // Веха K1, задача 9: пространства с разделами одной транзакцией (visibleSections вместо spaceDetail на каждое
  // пространство, долг 0193, пункт 12).
  const visibleSpaces = await loads.spaces;
  const spaceChoices: SpaceChoice[] = [];
  for (const space of visibleSpaces) {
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
  const kbPaste = await getTranslations('agent.kb.paste');
  const audienceRank = (audience: string) => (KB_AUDIENCES as readonly string[]).indexOf(audience);
  const visibleBlocks = await loads.blocks;
  const spaceNames = new Map(visibleSpaces.map((space) => [space.code, spaceName(space.names, place, space.code)]));
  const reusable = {
    choices: visibleBlocks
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
      ...Object.fromEntries(visibleBlocks.map((block) => [block.blockId.toLowerCase(), block.name])),
      ...await loads.documentBlocks,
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
  // Ссылки на статьи в предпросмотре (веха K1, задача 1): заголовки опубликованных копий, видимых сотруднику.
  const linkNumbers = [...new Set(state.current.doc.blocks.flatMap((block) => (block.type === 'articleLink' ? [block.attrs.articleNumber] : [])))];
  const links = await staffArticleLinks(staff, { numbers: linkNumbers, locale: place });
  const articleLinks = (n: number) => links.get(n) ?? null;
  const reusableView = (blockId: string) => {
    const name = reusable.names[blockId.toLowerCase()];
    return name ? { name, href: `${reusable.blockPath}/${blockId.toLowerCase()}` } : null;
  };
  // Теги (веха K0, задача 4): у статьи, а не у языка, поэтому только на экране оригинала.
  const [tagRows, tagIds] = await loads.tags;
  const tg = await getTranslations('agent.kb.tags');
  const currentSpaceCode = visibleSpaces.find((space) => space.spaceId === state.spaceId)?.code ?? '';
  const filePath = `/${locale}/agent/solutions/${state.number}/files`;
  const translation = state.locale !== state.originalLocale;
  const contextBindings = !translation && state.canWrite && !state.archived && state.languages.some((language) => language.published)
    ? await getContextLinks(staff, { number: state.number, locale: place })
    : null;
  const bindingLabels = contextBindings ? (await getTranslations()).raw('KbBindings') as ContextBindingLabels : null;
  const languageRow = state.languages.find((l) => l.locale === state.locale);
  // Веха K5, задача 2: перевод рядом с оригиналом по блокам (экран 18.9) вместо колонки оригинала.
  // Нет языка или прав: колонки нет; любой другой сбой не прячется молча (решение 0244, U-M12).
  const side =
    translation && state.original
      ? await translationView(staff, { number: state.number, locale: state.locale }).catch((error: unknown) => {
          if (isHdkError(error) && (error.code === 'not_found' || error.code === 'forbidden')) return null;
          throw error;
        })
      : null;
  const tk = await getTranslations('agent.kb.translations.side');
  // Исходная переписка обращения рядом с текстом модели (поправка 101, пункт 8; задача 7).
  // План HDK2, М18: 5 последних обращений-источников, "Показать все" открывает остальные.
  const sources = translation ? { threads: [], total: 0 } : await solutionSourceThreads(staff, { number: state.number, all: sourcesParam === 'all' });
  const threads = sources.threads;
  // Сигнатуры ошибок решения (задача 8): у статьи, а не у языка, поэтому только на экране оригинала.
  const signatures = translation ? [] : await solutionSignatures(staff, { number: state.number });
  // Привязка сигнатур идёт от уровня в пространстве решения, а не от права черновика (волна W15, решения 0221 и 0224).
  const canBind = translation ? false : await canBindSolutionSignatures(staff, { number: state.number });
  const takenNumber = taken && /^\d{1,12}$/.test(taken) ? taken : null;
  // Заметки для сотрудников (веха K1, задача 7): у статьи, а не у языка; имена авторов из справочника сотрудников.
  const [notes, directory] = await loads.notes;
  // Второй сотрудник последующей проверки отката (находка B5, решение 0216): только у публикующего.
  const followUpReviewers = await loads.followUp;
  const nameOf = new Map(directory.map((person) => [person.userId, person.name]));
  const nt = await getTranslations('agent.kb.notes');
  // Веха K2, поток Д: согласование рабочей версии языка (та же выборка, что у страницы рецензии).
  const flow = await loads.flow;
  const discoveryLabels = await getTranslations('agent.kb.discovery');
  const audiences = await getTranslations('agent.kb.spaces.audiences');
  const publicCopy = await loads.publicCopy;
  const pendingReview = flow?.version.state === 'in_review' ? flow.review.reviews.find(item =>
    item.round === flow.review.round && item.kind === 'step' && item.state === 'requested') : undefined;
  const f = await getTranslations('agent.kb.flow');
  const flowReviewers = flow?.canSubmit ? await reviewersFor(staff, { number: state.number, locale: state.locale, step: 1 }) : [];
  const desk = await getTranslations('agent.kb.desk');
  const inFlow = flow !== null && IN_FLOW.has(flow.version.state);
  const flowNames = Object.fromEntries(directory.map((person) => [person.userId, person.name]));
  const completedFlow = flowDone === 'scheduled' && flow?.version.state === 'published' ? 'published' : flowDone;
  const flowNotice =
    completedFlow && FLOW_DONE.has(completedFlow) ? (
      <Alert tone="success">{completedFlow === 'scheduled' && flow?.version.scheduledAt ? f('done.scheduledAt', { time: d.dateTime(flow.version.scheduledAt) }) : f(`done.${completedFlow}`)}</Alert>
    ) : flowError && FLOW_ERRORS.has(flowError) ? (
      <Alert tone="danger">{f(`errors.${flowError}`)}</Alert>
    ) : null;
  const flowPanels = flow ? (
    <>
      <div id="kb-approval" tabIndex={-1} className="min-w-0 scroll-mt-header">
        <FlowBar data={flow} reviewers={flowReviewers} back="editor" />
      </div>
      {flow.review.comments.length > 0 && <ReviewNotes data={flow} names={flowNames} userId={staff.actor.userId} back="editor" />}
    </>
  ) : null;
  // Веха K5, поток В, задача 10 (UX-W-08, SK1 шаг 3): панель "Замечания AI" после панелей согласования. Пока проверка
  // выключена настройкой и отчётов у версии нет, панели и пункта готовности "проверка качества" нет.
  const qualityOn = await loads.qualityOn;
  const qualityView = await loads.quality;
  const qt = await getTranslations('agent.kb.quality');
  const qualityPanel =
    qualityOn || qualityView ? (
      <QualityPanel
        number={state.number}
        locale={state.locale}
        versionId={state.current.versionId}
        revision={state.current.revision}
        enabled={qualityOn}
        canRequest={state.canWrite && !state.archived}
        report={plainQualityReport(qualityView)}
        labels={qt.raw('panel') as QualityPanelLabels}
      />
    ) : null;
  const sidePanels =
    flowPanels || qualityPanel ? (
      <>
        {flowPanels}
        {qualityPanel}
      </>
    ) : null;
  const draftAi = translation ? null : (languageRow?.aiStatus ?? null);
  // Черновик статьи с Claude из статьи или заметки о релизе (веха K5, задача 11): без переписки обращений свои тексты.
  const ad = await getTranslations('agent.kb.aiDraft');
  const viewLabels = {
    warning: s('view.warning'),
    info: s('view.info'),
    step: (n: number) => s('view.step', { n }),
    articleUnavailable: kbBlocks('view.articleUnavailable'),
    video: kbBlocks('view.video'),
    videoPlay: kbBlocks('view.videoPlay'),
    reusable: kbBlocks('view.reusable'),
    reusableOpen: kbBlocks('view.reusableOpen'),
  };
  // Веха K1, задача 1: кнопки и команда "/" полного набора блоков KB-37.
  const editorLabels: SolutionEditorLabels = { ...(Object.fromEntries(TOOLBAR_KEYS.map((key) => [key, toolbar(key)])) as Omit<SolutionEditorLabels, 'blocks'>), blocks: editorBlockLabels(kbBlocks, kbPaste) };
  const screenshot: ScreenshotLabels = Object.fromEntries(SCREENSHOT_KEYS.map((key) => [key, s(`screenshot.${key}`)])) as Omit<ScreenshotLabels, 'ocr' | 'library'>;
  // Веха K1, задачи 4 и 8: находки персональных данных на снимке и выбор из медиатеки.
  const media = await getTranslations('agent.kb.media');
  const ocr = await getTranslations('agent.kb.ocr');
  screenshot.ocr = {
    checking: ocr('checking'),
    found: ocr('found', { kinds: '{kinds}' }),
    hint: ocr('foundHint'),
    blur: ocr('blur'),
    keep: ocr('keep'),
    kinds: Object.fromEntries((['phone', 'email', 'inn', 'pinfl'] as const).map((kind) => [kind, ocr(`kinds.${kind}`)])),
  };
  screenshot.library = { open: media('picker.open'), back: media('picker.back') };
  const labels: WorkspaceLabels = {
    editor: editorLabels,
    screenshot,
    mediaPicker: { title: media('picker.title'), search: media('picker.search'), empty: media('picker.empty'), pick: media('picker.pick'), pickOf: media.raw('picker.pickOf') as string, failed: media('picker.failed'), loading: media('picker.loading') },
    title: s('fields.title'),
    module: s('fields.module'),
    noModule: s('noModule'),
    internal: s('fields.internal'),
    internalHint: s('fields.internalHint'),
    status: {
      saved: s('save.saved'),
      savedAt: s('save.savedAt', { time: '{time}' }),
      dirty: s('save.dirty'),
      saving: s('save.saving'),
      offline: s('save.offline'),
      conflict: s('save.conflict'),
      error: s('save.error'),
      restored: s('save.restored'),
      locked: k('lock.saveStopped'),
    },
    stale: {
      text: s('save.stale'),
      show: s('save.staleShow'),
      hide: s('save.staleHide'),
      copy: s('save.staleCopy'),
      copied: s('save.staleCopied'),
      discard: s('save.staleDiscard'),
    },
    reload: s('save.reload'),
    metaError: s('errors.meta'),
    metaForbidden: s('errors.metaForbidden'),
    place: {
      type: s('space.type'),
      types: Object.fromEntries(ARTICLE_TYPES.map((value) => [value, k(`types.${value}`)])) as WorkspaceLabels['place']['types'],
      regulationHint: s('space.regulationHint'),
      space: s('space.space'),
      spaceHint: s('space.spaceHint'),
      spaceHidden: s('space.spaceHidden'),
      section: s('space.section'),
      noSection: s('space.noSection'),
      apply: s('space.apply'),
      cancel: s('space.cancel'),
      pending: s('space.pending'),
      moved: s('space.moved', { space: '{space}' }),
      conflict: s('space.conflict'),
    },
    review: {
      title: s('review.title'),
      items: { title: s('review.items.title'), module: s('review.items.module'), steps: s('review.items.steps'), checks: s('review.items.checks'), textRead: s('review.items.textRead'), translations: s('review.items.translations') },
      findingsTitle: s('review.findingsTitle'),
      noFindings: s('review.noFindings'),
      kinds: Object.fromEntries(FINDING_KINDS.map((kind) => [kind, s(`review.kinds.${kind}`)])) as ReviewLabels['kinds'],
      inTitle: s('review.inTitle'),
      show: s('review.show'),
      blocking: s('review.blocking'),
      filesNotClean: s('review.filesNotClean'),
      machine: translation ? s('translations.machineHint') : s('review.machine'),
      textRead: translation ? tk('confirm') : s('review.textRead'),
      ...(translation ? { confirmAndPublish: tk('confirmAndPublish') } : {}),
      confirm: s('review.confirm'),
      publish: s('review.publish'),
      publishing: s('review.publishing'),
      republish: s('review.republish'),
      saveFirst: s('review.saveFirst'),
      notReady: s('review.notReady'),
      conflict: s('review.conflict'),
      failed: s('review.failed'),
      untrusted: {
        title: s('untrusted.title'),
        hint: s('untrusted.hint'),
        kinds: { phone: s('untrusted.kinds.phone'), email: s('untrusted.kinds.email'), command: s('untrusted.kinds.command'), code: s('untrusted.kinds.code') },
        checked: s('untrusted.checked'),
      },
      invariants: {
        title: s('translations.invariants.title'),
        hint: s('translations.invariants.hint'),
        kinds: { links: s('translations.invariants.kinds.links'), numbers: s('translations.invariants.kinds.numbers'), quotes: s('translations.invariants.kinds.quotes'), steps: s('translations.invariants.kinds.steps'), data: s('translations.invariants.kinds.data') },
        original: s('translations.invariants.original'),
        translation: s('translations.invariants.translation'),
      },
    },
  };
  const title = state.current.title || s('untitled');
  const published = state.publishedVersionId !== null;
  const v = await getTranslations('agent.kb.versions');
  const versionLabels: VersionLabels = {
    diff: {
      view: { warning: s('view.warning'), info: s('view.info'), step: s('view.step', { n: '{n}' }) },
      added: v('diff.added'),
      removed: v('diff.removed'),
      changed: v('diff.changed'),
      moved: v('diff.moved'),
      empty: v('diff.empty'),
      counts: v('diff.counts', { added: '{added}', removed: '{removed}', changed: '{changed}', moved: '{moved}' }),
    },
    fields: {
      summary: v('fields.summary'),
      summaryHint: v('fields.summaryHint'),
      summaryCount: v('fields.summaryCount', { count: '{count}', max: '{max}' }),
      summarySentences: v('fields.summarySentences'),
      productVersion: v('fields.productVersion'),
      productVersionHint: v('fields.productVersionHint'),
      productVersionInvalid: v('fields.productVersionInvalid'),
      changeNote: v('fields.changeNote'),
      changeNoteHint: v('fields.changeNoteHint'),
    },
    edit: { button: v('edit.button'), hint: v('edit.hint'), failed: v('edit.failed') },
    whatChanged: {
      button: v('whatChanged.button'),
      title: v('whatChanged.title'),
      titleField: v('whatChanged.titleField'),
      summaryField: v('whatChanged.summaryField'),
      loading: v('whatChanged.loading'),
      failed: v('whatChanged.failed'),
      none: v('whatChanged.none'),
      close: v('whatChanged.close'),
    },
    publish: { title: v('publish.title'), confirm: v('publish.confirm'), cancel: v('publish.cancel'), stale: v('publish.stale'), refresh: v('publish.refresh') },
    history: {
      compareTitle: v('history.compareTitle'),
      from: v('history.from'),
      to: v('history.to'),
      compare: v('history.compare'),
      compareOf: v('history.compareOf', { from: '{from}', to: '{to}' }),
      rollback: v('history.rollback'),
      rollbackOf: v('history.rollbackOf', { number: '{number}' }),
      rollbackConfirm: v('history.rollbackConfirm', { number: '{number}' }),
      rollbackSubmit: v('history.rollbackSubmit'),
      followUp: v('history.followUp'),
      followUpHint: v('history.followUpHint'),
      errors: {
        has_draft: v('history.errors.has_draft'),
        current: v('history.errors.current'),
        not_ready: v('history.errors.not_ready'),
        conflict: v('history.errors.conflict'),
        no_original: v('history.errors.no_original'),
        forbidden: v('history.errors.forbidden'),
        invalid_input: v('history.errors.invalid_input'),
        failed: v('history.errors.failed'),
      },
    },
  };
  // Веха K2: отказ публикации по правилу пространства своей причиной, срочная правка со вторым сотрудником (KB-44).
  labels.review.notAllowed = Object.fromEntries(NOT_ALLOWED_REASONS.map((reason) => [reason, s(`review.notAllowed.${reason}`)])) as ReviewLabels['notAllowed'];
  labels.review.urgent = { label: s('review.urgent.label'), hint: s('review.urgent.hint'), reviewer: s('review.urgent.reviewer'), none: s('review.urgent.none'), choose: s('review.urgent.choose') };
  // Веха K5, поток Б (UX-W-15): термины глоссария языка версии для подсветки в редакторе и пункт готовности.
  const gl = await getTranslations('agent.kb.glossary');
  const glossary = {
    terms: await glossaryForEditor(staff, { locale: state.locale }),
    locale: state.locale,
    labels: { found: gl('hint.found', { found: '{found}' }), term: gl('hint.term', { term: '{term}' }), noTerm: gl('hint.noTerm'), replace: gl('hint.replace', { term: '{term}' }), noReplace: gl('hint.noReplace'), shortcut: gl('hint.shortcut') },
  };
  // Веха K5, поток Г: ссылки статьи (задача 12) и снимки из старой версии Smartup (задача 13), оба предупреждением.
  // Поток В: проверка качества Claude, только пока она включена.
  const lk = await getTranslations('agent.kb.links');
  labels.review.extraItems = { summary: v('readiness.summary'), reusable: v('readiness.reusable'), mediaAlt: media('readiness.alt'), mediaPii: ocr('readiness'), glossary: gl('readiness'), links: lk('readiness.links'), screenshots: lk('readiness.screenshots'), ...(qualityOn ? { quality: qt('readiness') } : {}) };
  labels.review.warning = v('readiness.warning');
  const historyLabels: HistoryLabels = {
    title: s('versions.title'),
    hint: s('versions.hint'),
    untitled: s('untitled'),
    machine: s('versions.machine'),
    columns: {
      number: s('versions.columns.number'),
      state: s('versions.columns.state'),
      title: s('versions.columns.title'),
      modified: s('versions.columns.modified'),
      note: v('history.note'),
      actions: s('versions.columns.actions'),
    },
    // Состояния согласования (веха K2) подписаны в agent.kb.versions.states, пока экран K2 не дал своих.
    states: {
      draft: s('versions.states.draft'),
      published: s('versions.states.published'),
      superseded: s('versions.states.superseded'),
      in_review: v('states.in_review'),
      approved: v('states.approved'),
      scheduled: v('states.scheduled'),
      rejected: v('states.rejected'),
    },
    restore: s('versions.restore'),
    restoreOf: s('versions.restoreOf', { number: '{number}' }),
    restoreConfirm: s('versions.restoreConfirm', { number: '{number}' }),
    restoreSubmit: s('versions.restoreSubmit'),
  };
  // Опубликованная версия без черновика: только чтение и кнопка "Править" (решение 9 плана K1). У архивной статьи
  // редактор как раньше: возврат из архива публикует последнюю версию.
  const readOnlyPublished = state.canWrite && !state.archived && state.current.state === 'published';
  // Блокировка черновика (веха K1, задача 3): черновик правит другой сотрудник, редактор только для чтения.
  const lock = state.canWrite && !state.archived ? await lockStatus(staff, { number: state.number, locale: state.locale }) : null;
  const otherHolder = lock?.holder && !lock.holder.mine ? lock.holder : null;
  const lockLabels = {
    heldBy: k('lock.heldBy', { name: '{name}', time: '{time}' }),
    heldHint: k('lock.heldHint'),
    request: k('lock.request'),
    requested: k('lock.requested', { name: '{name}' }),
    incoming: k('lock.incoming', { name: '{name}' }),
    handOver: k('lock.handOver'),
    keep: k('lock.keep'),
    failed: k('lock.failed'),
    lost: k('lock.lost', { name: '{name}' }),
    forceRelease: k('lock.forceRelease'),
    forceTitle: k('lock.forceTitle', { name: '{name}' }),
    forceText: k('lock.forceText'),
    forceCancel: k('lock.forceCancel'),
    close: (await getTranslations('common'))('close'),
    released: k('lock.released', { name: '{name}' }),
  };
  const workspace = state.canWrite && !inFlow;
  const adminSolution = staff.actor.staffRole === 'admin' && state.type === 'solution';
  const archiveAvailable = state.canPublish && published && !state.archived && !translation;
  const editorLinks = [
    { id: 'kb-content', label: desk('contents'), Icon: BookOpen },
    ...(workspace ? [
      { id: 'kb-settings', label: desk('setup'), Icon: Settings2 },
      { id: 'kb-readiness', label: desk('ready'), Icon: ClipboardCheck },
    ] : []),
    ...(flow ? [{ id: 'kb-approval', label: desk('publish'), Icon: Stamp }] : []),
    { id: 'kb-versions', label: desk('history'), Icon: HistoryIcon },
    ...(adminSolution && archiveAvailable ? [{ id: 'kb-archive', label: t('settings.knowledge.desk.archive'), Icon: Archive }] : []),
    ...(published && !state.archived ? [{ id: 'kb-export', label: desk('export'), Icon: Download }] : []),
  ];
  const basedOn = state.current.state === 'draft' && state.current.basedOnVersionId ? state.versions.find((version) => version.versionId === state.current.basedOnVersionId) : undefined;

  return (
    <>
      <div className="max-tablet:[&_h1]:basis-full">
        <PageHeader
          title={title}
          breadcrumbs={[{ label: k('list.title'), href: '/agent/kb' }, { label: s('title'), href: '/agent/solutions' }, { label: '#' + state.number }]}
          breadcrumbsLabel={t('breadcrumbs')}
          action={
            <div className="flex max-w-full flex-wrap gap-2">
              {adminSolution && (
                <Link href="/agent/settings/knowledge" className={buttonVariants({ variant: 'ghost' })}>
                  <ArrowLeft aria-hidden className="size-4" />{t('settings.knowledge.desk.manage')}
                </Link>
              )}
              <Link href={`/agent/solutions/${state.number}/preview${lang ? '?lang=' + state.locale : ''}`} className={buttonVariants({ variant: 'secondary' })}>
                <Eye className="size-4" aria-hidden />{s('preview.open')}
              </Link>
              {publicCopy && <a href={publicCopy} className={buttonVariants({ variant: 'secondary' })}>{discoveryLabels('openArticle')}</a>}
            </div>
          }
        />
      </div>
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
            {basedOn && published && (
              <span className="text-sm text-secondary-foreground" data-testid="draft-over-published">
                {v('overPublished', { number: basedOn.number })}
              </span>
            )}
            <span className="text-sm text-secondary-foreground max-tablet:sr-only">{s('languageOf', { language: s(`locales.${state.locale}`) })}</span>
          </div>
          <LanguageTabs number={state.number} current={state.locale} languages={state.languages} />
          {adminSolution && workspace && !state.archived && !readOnlyPublished && !otherHolder && (
            <div className="flex flex-wrap items-center gap-3 rounded-control bg-card-soft p-3 text-sm">
              <div className="min-w-0 flex-1 basis-64">
                <p className="font-semibold">{t('settings.knowledge.desk.check')}</p>
                <p className="mt-1 text-secondary-foreground">{t('settings.knowledge.desk.checkHint')}</p>
              </div>
              <a href="#kb-readiness" className={buttonVariants({ variant: 'secondary' })}>
                <ClipboardCheck aria-hidden className="size-4" />{t('settings.knowledge.desk.readiness')}
              </a>
            </div>
          )}
          <nav aria-label={desk('jump')} className="grid grid-cols-2 gap-1 border-t border-border pt-2 tablet:flex tablet:flex-wrap">
            {editorLinks.map(({ id, label, Icon }) => (
              <a key={id} href={'#' + id} className="inline-flex min-h-control-small min-w-0 items-center gap-1.5 rounded-control px-1 text-xs font-medium wrap-anywhere text-link hover:bg-selected tablet:px-2 tablet:text-sm focus-visible:ring-2 focus-visible:ring-ring">
                <Icon aria-hidden className="size-4 shrink-0" />{label}
              </a>
            ))}
          </nav>
        </Card>
        {done === 'restored' && (
          <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
            <Alert tone="success">{s('versions.restored')}</Alert>
          </FocusNotice>
        )}
        {done === 'rolled_back' && (
          <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
            <Alert tone="success">{v('history.rolledBack')}</Alert>
          </FocusNotice>
        )}
        {done === 'published' && (
          <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
            <Alert tone="success">{s('review.published')}</Alert>
          </FocusNotice>
        )}
        {done === 'archived' && (
          <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
            <Alert tone="success">{s('archive.done')}</Alert>
          </FocusNotice>
        )}
        {done === 'started' && (
          <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
            <Alert tone="success">{s('translations.started')}</Alert>
          </FocusNotice>
        )}
        {done === 'requested' && (
          <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
            <Alert tone="success">{s('translations.requested')}</Alert>
          </FocusNotice>
        )}
        {/* Итог подтверждения перевода получает фокус: кнопка, которую нажимали, исчезает с обновлением (U-M9). */}
        {done === 'translation_confirmed' && (
          <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
            <Alert tone="success">{tk('confirmed')}</Alert>
          </FocusNotice>
        )}
        {done === 'translation_read' && (
          <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
            <Alert tone="success">{tk('read')}</Alert>
          </FocusNotice>
        )}
        {translationError && TRANSLATION_ERRORS.has(translationError) && (
          <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
            <Alert tone="danger">{tk(`errors.${translationError}`)}</Alert>
          </FocusNotice>
        )}
        {done === 'from_ticket' && (
          <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
            <Alert tone="success">{s('fromTicket.created')}</Alert>
          </FocusNotice>
        )}
        {done === 'code_signature_taken' && (
          <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
            <Alert tone="info">{t('ticket.code.solutionTaken')}</Alert>
          </FocusNotice>
        )}
        {draftAi === 'pending' && (
          <DraftAiWatch number={state.number} locale={state.locale} text={threads.length > 0 ? s('fromTicket.pending') : ad('pending')}
            texts={{ status: { failed: ad('status.failed'), limited: ad('status.limited'), unavailable: ad('status.unavailable'), disabled: ad('status.disabled'), skipped: ad('status.skipped') }, overdue: ad('overdue') }}
          />
        )}
        {draftAi && ['not_confident', 'failed', 'limited', 'unavailable', 'disabled', 'skipped'].includes(draftAi) && threads.length > 0 && (
          <Alert tone={draftAi === 'not_confident' || draftAi === 'failed' ? 'danger' : 'info'} data-testid="draft-ai-status">
            {s(`fromTicket.ai.${draftAi as 'not_confident' | 'failed' | 'limited' | 'unavailable' | 'disabled' | 'skipped'}`)}
          </Alert>
        )}
        {draftAi && ['not_confident', 'failed', 'limited', 'unavailable', 'disabled', 'skipped'].includes(draftAi) && threads.length === 0 && (
          <Alert tone={draftAi === 'not_confident' || draftAi === 'failed' ? 'danger' : 'info'} data-testid="draft-ai-status">
            {ad(`status.${draftAi as 'not_confident' | 'failed' | 'limited' | 'unavailable' | 'disabled' | 'skipped'}`)}
          </Alert>
        )}
        {!translation && state.current.isMachine && (
          <p data-testid="machine-mark">
            <StatusLabel tone="purple">{s('versions.machine')}</StatusLabel> <span className="text-sm text-secondary-foreground">{threads.length > 0 ? s('fromTicket.machineHint') : ad('machineHint')}</span>
          </p>
        )}
        {translation && !state.archived && (
          <TranslationControls number={state.number} locale={state.locale} aiStatus={languageRow?.aiStatus ?? null} canWrite={state.canWrite} hasDraft={state.current.state === 'draft'} />
        )}
        {flowNotice && <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>{flowNotice}</FocusNotice>}
        {error && ERRORS.has(error) && (
          <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
            <Alert tone="danger">{s(`errors.${error}`)}</Alert>
          </FocusNotice>
        )}
        {error === 'conflict' && (
          <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
            <Alert tone="danger">{k('lock.restoreLocked')}</Alert>
          </FocusNotice>
        )}
        {state.archived && <Alert tone="info">{s('archivedNotice')}</Alert>}
        {!state.canWrite && <Alert tone="info">{s('readOnly')}</Alert>}

        <div className={side || threads.length > 0 ? 'grid gap-4 laptop:grid-cols-2' : 'contents'}>
          {side && (
            <TranslationSideBySide
              view={side}
              canPublish={state.canPublish && !state.archived}
              render={(doc) => <DocView doc={doc} labels={viewLabels} imageSrc={(fileId) => `${filePath}/${fileId}`} articleLinks={articleLinks} reusableBlocks={reusableView} videoFrames />}
            />
          )}
        {inFlow && flow ? (
          // Версия на согласовании: только чтение (ТЗ 18.9 "Пока статья на проверке, текст не меняется").
          <div className="flex flex-col gap-4" data-testid="solution-in-flow" data-state={flow.version.state}>
            <Alert tone="info">{s('flowLocked', { state: f(`states.${flow.version.state}`) })}</Alert>
            <Card id="kb-content" tabIndex={-1} className="flex scroll-mt-header flex-col gap-3 p-4">
              <SectionTitle>{flow.version.title || s('untitled')}</SectionTitle>
              <DocView doc={flow.version.doc} labels={viewLabels} imageSrc={(fileId) => `${filePath}/${fileId}`} articleLinks={articleLinks} reusableBlocks={reusableView} videoFrames />
            </Card>
            {sidePanels}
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
            modules={modules.map((m) => ({
              moduleId: m.moduleId,
              name: m.name,
            }))}
            meta={{
              moduleId: state.moduleId,
              // Переключатель этапа 1 знает две аудитории; public сотрудник не ставит (решение 0190), а у уже публичной
              // статьи редактор его сохраняет (веха K2, решение 0212, п. 11).
              audience: state.audience,
              editable: !state.archived && !translation,
              type: state.type,
              spaceCode: currentSpaceCode,
              sectionId: state.sectionId,
            }}
            spaces={spaceChoices}
            reusable={reusable}
            glossary={glossary}
            labels={labels}
            filePath={filePath}
            review={state.review}
            isMachine={state.current.isMachine}
            // Действующую версию публиковать нечего: кнопка остаётся у черновика и у возврата из архива.
            canPublish={state.canPublish && !readOnlyPublished}
            archived={state.archived}
            panels={sidePanels}
            // Срочная правка только у черновика поверх опубликованной версии (первая публикация срочной не бывает).
            {...(state.canPublish && published && state.current.state === 'draft' && !state.archived ? { urgentReviewers: followUpReviewers.map((m) => ({ userId: m.userId, name: m.name })) } : {})}
          />
        ) : (
          <>
            <Card id="kb-content" tabIndex={-1} className="scroll-mt-header p-4">
              <DocView doc={state.current.doc} labels={viewLabels} imageSrc={(fileId) => `${filePath}/${fileId}`} articleLinks={articleLinks} reusableBlocks={reusableView} videoFrames />
            </Card>
            {sidePanels}
          </>
        )}
          {!translation && <MetricsCard number={state.number} locale={state.locale} period={period} metrics={metrics} />}
          {threads.length > 0 && (
            <section aria-labelledby="solution-sources" className="flex flex-col gap-2" data-testid="solution-sources">
              <SectionTitle id="solution-sources">
                {s('fromTicket.sourceTitle')}
              </SectionTitle>
              <p className="text-sm text-secondary-foreground">{s('fromTicket.sourceHint')}</p>
              {threads.map((thread) => (
                <Card key={thread.number} className="flex flex-col gap-3 p-4">
                  <Link href={ticketPath(thread.number)} className="font-semibold text-link underline">
                    {formatTicketRef(thread.number)} {thread.title}
                  </Link>
                  <ol className="flex flex-col gap-2 text-sm">
                    {thread.messages.map((message, index) => (
                      <li key={index} className="flex flex-col gap-1 rounded-control border border-border p-2">
                        <span className="text-xs font-medium text-secondary-foreground">{s(`fromTicket.roles.${message.role}`)}</span>
                        {/* Текст клиента только текстом: без разметки и ссылок. */}
                        <span className="break-words whitespace-pre-wrap">{message.body}</span>
                      </li>
                    ))}
                  </ol>
                </Card>
              ))}
              {sources.total > threads.length && (
                <Link href={`/agent/solutions/${state.number}?${new URLSearchParams({ ...(lang ? { locale: state.locale } : {}), sources: 'all' }).toString()}#solution-sources`} className="text-sm text-link underline underline-offset-2">
                  {s('fromTicket.sourcesAll', { count: sources.total })}
                </Link>
              )}
            </section>
          )}
        </div>

        {archiveAvailable && (
          <form id="kb-archive" tabIndex={-1} action={archiveAction} className="flex scroll-mt-header flex-wrap items-center gap-3 rounded-control border border-border bg-card p-4" data-testid="solution-archive">
            <input type="hidden" name="number" value={state.number} />
            <div className="min-w-0 flex-1 basis-64 text-sm">
              <h2 className="flex items-center gap-2 font-semibold"><Archive className="size-4" aria-hidden />{t('settings.knowledge.desk.archive')}</h2>
              <p className="mt-1 text-secondary-foreground">{s('archive.hint')}</p>
            </div>
            {/* Снятие с портала необратимо для клиентов до новой публикации: отдельная отметка, браузер не отправит форму без неё. */}
            <label className="flex items-center gap-2 text-sm">
              <Checkbox name="confirm" required />
              {s('archive.confirm')}
            </label>
            <SubmitButton variant="danger" size="small">
              {s('archive.submit')}
            </SubmitButton>
          </form>
        )}

        {state.canWrite && !state.archived && (
          <LinkChecks staff={staff} number={state.number} locale={state.locale} versionId={state.current.versionId} />
        )}

        {contextBindings && bindingLabels && (
          <ContextBindingsForm {...contextBindings} labels={bindingLabels} saveAction={saveContextBindingsAction.bind(null, state.number)} />
        )}

        {!translation && (
          <TagsPicker
            number={state.number}
            tags={tagRows.map((tag) => ({ tagId: tag.tagId, name: tag.name[place] ?? tag.name.ru }))}
            selected={tagIds}
            editable={state.canWrite && !state.archived}
            internal={state.audience === 'internal'}
            labels={{
              field: tg('field'),
              hintClients: tg('hintClients'),
              hintInternal: tg('hintInternal'),
              existing: tg('existing'),
              none: tg('none'),
              name: tg('name'),
              create: tg('create'),
              saved: tg('saved'),
              errorConflict: tg('errorConflict'),
              errorForbidden: tg('errorForbidden'),
              errorInvalid: tg('errorInvalid'),
            }}
          />
        )}

        {!translation && (
          <section id="solution-signatures" aria-labelledby="solution-signatures-title" className="flex flex-col gap-3" data-testid="solution-signatures">
            <SectionTitle id="solution-signatures-title">
              {s('signatures.title')}
            </SectionTitle>
            <p className="text-sm text-secondary-foreground">{s('signatures.hint')}</p>
            {signatureResult === 'bound' && (
              <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
                <Alert tone="success">{s('signatures.bound')}</Alert>
              </FocusNotice>
            )}
            {signatureResult === 'unbound' && (
              <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
                <Alert tone="success">{s('signatures.unbound')}</Alert>
              </FocusNotice>
            )}
            {signatureResult === 'taken' && takenNumber && (
              <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
                <Alert tone="danger">{s('signatures.taken', { number: takenNumber })}</Alert>
              </FocusNotice>
            )}
            {signatureResult === 'invalid' && (
              <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
                <Alert tone="danger">{s('signatures.invalid')}</Alert>
              </FocusNotice>
            )}
            {signatures.length === 0 ? (
              <p className="text-sm text-secondary-foreground">{s('signatures.empty')}</p>
            ) : (
              <Card className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0} role="group" aria-labelledby="solution-signatures-title">
                <Table aria-label={s('signatures.title')}>
                  <THead>
                    <tr>
                      <Th>{s('signatures.code')}</Th>
                      <Th>{s('signatures.sample')}</Th>
                      <Th>{s('signatures.seen')}</Th>
                      {canBind && <th scope="col" className="px-3 py-2" />}
                    </tr>
                  </THead>
                  <tbody>
                    {signatures.map((row) => (
                      <Tr key={row.signatureId} data-signature={row.signatureId}>
                        <Td className="font-mono whitespace-nowrap">{row.sampleCode ?? s('signatures.noCode')}</Td>
                        <Td className="break-words">{row.sampleMessage ?? s('signatures.noSample')}</Td>
                        <Td>{s('signatures.seenValue', { orgs: row.orgCount, times: row.occurrences })}</Td>
                        {canBind && (
                          <Td>
                            <form action={unbindSignatureAction}>
                              <input type="hidden" name="number" value={state.number} />
                              <input type="hidden" name="signatureId" value={row.signatureId} />
                              <SubmitButton variant="secondary" size="small" aria-label={s('signatures.unbindOf', { code: row.sampleCode ?? s('signatures.noCode') })}>
                                {s('signatures.unbind')}
                              </SubmitButton>
                            </form>
                          </Td>
                        )}
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </Card>
            )}
            {canBind && !state.archived && (
              <Card>
                <CardContent className="pt-4">
                  <form action={bindSignatureAction} className="flex flex-col gap-3" aria-label={s('signatures.addTitle')}>
                    <h3 className="text-base font-semibold">{s('signatures.addTitle')}</h3>
                    <input type="hidden" name="number" value={state.number} />
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="signature-code">{s('signatures.codeLabel')}</Label>
                      <Input id="signature-code" name="errorCode" maxLength={80} autoComplete="off" aria-describedby="signature-code-hint" className="max-w-xs" />
                      <p id="signature-code-hint" className="text-sm text-muted-foreground">
                        {s('signatures.codeHint')}
                      </p>
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="signature-text">{s('signatures.textLabel')}</Label>
                      <Textarea id="signature-text" name="errorText" maxLength={2000} aria-describedby="signature-text-hint" className="min-h-20" />
                      <p id="signature-text-hint" className="text-sm text-muted-foreground">
                        {s('signatures.textHint')}
                      </p>
                    </div>
                    <SubmitButton variant="secondary" size="small" className="self-start">
                      {s('signatures.add')}
                    </SubmitButton>
                  </form>
                </CardContent>
              </Card>
            )}
          </section>
        )}

        <StaffNotes
          number={state.number}
          canWrite={notes.canWrite && !state.archived}
          maxLength={STAFF_NOTE_MAX}
          notes={notes.notes.map((note) => ({
            noteId: note.noteId,
            body: note.body,
            author: (note.authorId && nameOf.get(note.authorId)) || nt('unknownAuthor'),
            when: d.dateTime(note.createdOn),
            edited: note.modifiedOn.getTime() - note.createdOn.getTime() > 1000,
            mine: note.mine,
            canEdit: note.canEdit && !state.archived,
            canDelete: note.canDelete,
          }))}
          labels={{
            title: nt('title'),
            hint: nt('hint'),
            empty: nt('empty'),
            add: nt('add'),
            addLabel: nt('addLabel'),
            save: nt('save'),
            edit: nt('edit'),
            editLabel: nt('editLabel'),
            cancel: nt('cancel'),
            remove: nt('remove'),
            removeConfirm: nt('removeConfirm'),
            you: nt('you'),
            edited: nt('edited'),
            limit: nt('limit', { max: STAFF_NOTE_MAX }),
            errors: { forbidden: nt('errors.forbidden'), invalid_input: nt('errors.invalid_input'), not_found: nt('errors.not_found'), failed: nt('errors.failed') },
          }}
        />

        {published && !state.archived && (
          <Card id="kb-export" tabIndex={-1} className="flex scroll-mt-header flex-wrap items-center justify-between gap-3 p-4">
            <SectionTitle>{desk('export')}</SectionTitle>
            <ExportActions target="article" number={state.number} locale={state.locale} />
          </Card>
        )}
        <div id="kb-versions" tabIndex={-1} className="min-w-0 scroll-mt-header">
          <History
            number={state.number}
            locale={state.locale}
            versions={state.versions.map((version) => ({
              versionId: version.versionId,
              number: version.number,
              state: version.state,
              title: version.title,
              isMachine: version.isMachine,
              modified: d.dateTime(version.modifiedOn),
              changeNote: version.changeNote,
              productVersion: version.productVersion,
            }))}
            canWrite={state.canWrite}
            canPublish={state.canPublish && !state.archived}
            followUpReviewers={followUpReviewers.map((m) => ({ userId: m.userId, name: m.name }))}
            labels={historyLabels}
            versionLabels={versionLabels}
            filePath={filePath}
          />
        </div>
      </div>
    </>
  );
}
