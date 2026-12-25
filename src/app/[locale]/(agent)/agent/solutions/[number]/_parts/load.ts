import 'server-only';
import type { Locale } from '@/i18n/locales';
import { limited } from '@/lib/limited';
import type { StaffContext } from '@/modules/hdc/api';
import { aiAuthoringEnabled } from '@/modules/hdk/api/ai-authoring';
import { followUpReviewersFor } from '@/modules/hdk/api/approval';
import { articleMetrics, type MetricPeriod } from '@/modules/hdk/api/article-metrics';
import { getContextLinks } from '@/modules/hdk/api/context-help';
import { type SolutionEditorState, staffArticleLinks } from '@/modules/hdk/api/editor';
import { isHdkError } from '@/modules/hdk/api/errors';
import { solutionSourceThreads } from '@/modules/hdk/api/from-ticket';
import { glossaryForEditor } from '@/modules/hdk/api/glossary';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { lockStatus } from '@/modules/hdk/api/locks';
import { publicCopyPath } from '@/modules/hdk/api/public';
import { qualityReport } from '@/modules/hdk/api/quality';
import { documentBlockNames, listBlocks } from '@/modules/hdk/api/reusable';
import { reviewPage } from '@/modules/hdk/api/review-page';
import { canBindSolutionSignatures, solutionSignatures } from '@/modules/hdk/api/signatures';
import { listNotes } from '@/modules/hdk/api/staff-notes';
import { articleTags, listTags } from '@/modules/hdk/api/tags';
import { translationView } from '@/modules/hdk/api/translations';
import { listActiveModules } from '@/modules/hdr/api';
import { articlePlan } from '@/modules/hdk/api/article-plan';
import { listStaffDirectory } from '@/modules/hdu/api';

// Загрузка страницы статьи (аудит А8; планы HDK2, М19 и HDK3, А3): всё, чему нужна только сама статья, читается
// одновременно, а не друг за другом. Каждая загрузка занимает соединение пула (по умолчанию 10 на процесс), поэтому
// сразу идут не больше четырёх.
const LOADS_AT_ONCE = 4;

export async function loadEditorPage(staff: StaffContext, state: SolutionEditorState, opts: { period: MetricPeriod; place: Locale; allSources: boolean }) {
  const { number, locale } = state;
  const run = limited(LOADS_AT_ONCE);
  // Экран перевода: теги, сигнатуры, источники и привязки у статьи, а не у языка, показывает их экран оригинала.
  const original = locale === state.originalLocale;
  const active = !state.archived;
  const linkNumbers = [...new Set(state.current.doc.blocks.flatMap((block) => (block.type === 'articleLink' ? [block.attrs.articleNumber] : [])))];
  const [
    metrics, spaces, blocks, documentBlocks, tagRows, tagIds, notes, directory, plan, followUpReviewers, flow, publicCopy, qualityOn, quality,
    modules, links, bindings, side, sources, signatures, canBind, terms, lock,
  ] = await Promise.all([
    run(() => articleMetrics(staff, { articleIds: [state.articleId], periodDays: opts.period })),
    run(() => visibleSections(staff)),
    run(() => listBlocks(staff)),
    run(() => documentBlockNames(staff, state.current.doc)),
    original ? run(() => listTags(staff)) : [],
    original ? run(() => articleTags(staff, { number })) : [],
    run(() => listNotes(staff, { number })),
    run(() => listStaffDirectory(staff)),
    run(() => articlePlan(staff, state.number)),
    // Второй сотрудник последующей проверки отката (находка B5, решение 0216): только у публикующего.
    state.canPublish && active ? run(() => followUpReviewersFor(staff, { number })) : [],
    run(() => reviewPage(staff, { number, locale })),
    active ? run(() => publicCopyPath({ number, locale })) : null,
    run(() => aiAuthoringEnabled()),
    run(() => qualityReport(staff, { number, locale, versionId: state.current.versionId })),
    run(() => listActiveModules(staff.actor, opts.place)),
    // Ссылки на статьи в предпросмотре (веха K1, задача 1): заголовки опубликованных копий, видимых сотруднику.
    run(() => staffArticleLinks(staff, { numbers: linkNumbers, locale: opts.place })),
    original && state.canWrite && active && state.languages.some((language) => language.published)
      ? run(() => getContextLinks(staff, { number, locale: opts.place })) : null,
    // Веха K5, задача 2: перевод рядом с оригиналом по блокам. Нет языка или прав: колонки нет; любой другой сбой не
    // прячется молча (решение 0244, U-M12).
    !original && state.original
      ? run(() => translationView(staff, { number, locale })).catch((error: unknown) => {
          if (isHdkError(error) && (error.code === 'not_found' || error.code === 'forbidden')) return null;
          throw error;
        }) : null,
    // План HDK2, М18: 5 последних обращений-источников, "Показать все" открывает остальные.
    original ? run(() => solutionSourceThreads(staff, { number, all: opts.allSources })) : { threads: [], total: 0 },
    original ? run(() => solutionSignatures(staff, { number })) : [],
    // Привязка сигнатур идёт от уровня в пространстве решения, а не от права черновика (решения 0221 и 0224).
    original ? run(() => canBindSolutionSignatures(staff, { number })) : false,
    run(() => glossaryForEditor(staff, { locale })),
    // Блокировка черновика (веха K1, задача 3): черновик правит другой сотрудник, редактор только для чтения.
    state.canWrite && active ? run(() => lockStatus(staff, { number, locale })) : null,
  ]);
  return {
    metrics: metrics.get(state.articleId) ?? null,
    spaces, blocks, documentBlocks, tagRows, tagIds, notes, directory, plan, followUpReviewers, flow, publicCopy, qualityOn, quality,
    modules, links, bindings, side, sources, signatures, canBind, terms, lock,
  };
}
