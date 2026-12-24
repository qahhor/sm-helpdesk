import 'server-only';
import { searchText } from '@/db/search';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { writeAudit } from '@/modules/hdc/api';
import type { SolutionDoc } from '../doc-schema';
import { changedKeys, type MergeFields, mergeDraft } from '../coedit-merge';
import { collectImageFileIds, safeParseSolutionDoc } from '../doc-schema';
import {
  type ArticleStatus,
  type ArticleType,
  type KbAudience,
  REVIEW_MIN_OUTCOMES,
  REVIEW_NOT_HELPED_PERCENT,
  SOLUTION_LIST_LIMIT,
  type SolutionListStatus,
  type VersionState,
} from '../pref';
import { kbArticles, kbArticleTranslations, kbArticleVersions } from '../schema';
import { type FlowListColumns, flowListColumns, flowListSelectSql, type FlowListSqlRow, needsVerificationSql } from './flow-list';
import { busyBlocksTx, isLiveEditorTx } from './coedit';
import { acquireLockTx, type LockRow } from './locks';
import { unusableMediaIdsTx } from './media';

// Модуль hdk, слой core: редактор решения, версии и список (план M5, задача 3; UX-W-01..05, 10). Работает внутри
// withActor; права проверяет слой api и ещё раз база (политики и триггеры 0071).
//
// Версия строки для автосохранения: modified_on черновика в текстовом виде базы (с микросекундами). Сохранение
// обновляет черновик, только если метка совпала: второе сохранение из другой вкладки получает конфликт, а не
// затирает чужую правку (ТЗ, "На что смотреть при проверке", пункт 7).

export type ArticleRow = {
  articleId: string;
  number: number;
  moduleId: string | null;
  audience: KbAudience;
  originalLocale: Locale;
  status: ArticleStatus;
  ownerId: string | null;
  /** Решение из кандидата (веха M5c, решение 30). */
  isUntrusted: boolean;
  /** Черновик AI-сотрудника (веха M8b, решение 21) и решение, правку которого он предлагает. */
  isAgentDraft: boolean;
  revisesArticleId: string | null;
  /** Решение из записи каталога ошибок (веха M8c, решение 17): проверка ищет ещё её объекты и пути. */
  codeEntryId: string | null;
  /** Вид, пространство и раздел статьи (веха K0, задача 3). */
  type: ArticleType;
  spaceId: string;
  sectionId: string | null;
};

const articleColumns = {
  articleId: kbArticles.articleId,
  number: kbArticles.number,
  moduleId: kbArticles.moduleId,
  audience: kbArticles.audience,
  originalLocale: kbArticles.originalLocale,
  status: kbArticles.status,
  ownerId: kbArticles.ownerId,
  isUntrusted: kbArticles.isUntrusted,
  isAgentDraft: kbArticles.isAgentDraft,
  revisesArticleId: kbArticles.revisesArticleId,
  codeEntryId: kbArticles.codeEntryId,
  type: kbArticles.type,
  spaceId: kbArticles.spaceId,
  sectionId: kbArticles.sectionId,
};

export async function articleByNumberTx(tx: Tx, number: number, opts: { lock?: boolean } = {}): Promise<ArticleRow | null> {
  const query = tx.select(articleColumns).from(kbArticles).where(eq(kbArticles.number, number)).limit(1);
  const [row] = opts.lock ? await query.for('update') : await query;
  return row ?? null;
}

export type VersionRow = {
  versionId: string;
  number: number;
  state: VersionState;
  title: string;
  doc: unknown;
  isMachine: boolean;
  revision: string;
  /** У перевода: версия оригинала, с которой он сделан. */
  sourceVersionId: string | null;
  createdBy: string | null;
  modifiedOn: Date;
  /** Отметки находок недоверенного текста (веха M5c, решение 30). */
  untrustedConfirmed: { textHash: string; fingerprints: string[] } | null;
  /** Веха K1, задача 2: "коротко", версия Smartup, что изменилось, основа черновика поверх опубликованной. */
  summary: string;
  productVersion: string | null;
  changeNote: string;
  basedOnVersionId: string | null;
  /** Веха K2: время публикации по дате (state scheduled), иначе null. */
  scheduledAt: Date | null;
};

const versionColumns = {
  versionId: kbArticleVersions.versionId,
  number: kbArticleVersions.number,
  state: kbArticleVersions.state,
  title: kbArticleVersions.title,
  doc: kbArticleVersions.doc,
  isMachine: kbArticleVersions.isMachine,
  revision: sql<string>`${kbArticleVersions.modifiedOn}::text`,
  sourceVersionId: kbArticleVersions.sourceVersionId,
  createdBy: kbArticleVersions.createdBy,
  modifiedOn: kbArticleVersions.modifiedOn,
  untrustedConfirmed: kbArticleVersions.untrustedConfirmed,
  summary: kbArticleVersions.summary,
  scheduledAt: kbArticleVersions.scheduledAt,
  productVersion: kbArticleVersions.productVersion,
  changeNote: kbArticleVersions.changeNote,
  basedOnVersionId: kbArticleVersions.basedOnVersionId,
};

/** Все версии статьи на языке, новые сверху. */
export async function versionsTx(tx: Tx, articleId: string, locale: Locale): Promise<VersionRow[]> {
  return tx
    .select(versionColumns)
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.articleId, articleId), eq(kbArticleVersions.locale, locale)))
    .orderBy(desc(kbArticleVersions.number));
}

/**
 * Черновик статьи на языке без документа: идентификатор и ревизия (план HDK2, М17). Сигнал совместной правки идёт
 * раз в 20 секунд и читает документ (до 1 МБ) только тогда, когда ревизия разошлась с известной редактору.
 */
export async function draftRevisionTx(tx: Tx, articleId: string, locale: Locale): Promise<{ versionId: string; revision: string } | null> {
  const [row] = await tx
    .select({ versionId: kbArticleVersions.versionId, revision: sql<string>`${kbArticleVersions.modifiedOn}::text` })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.articleId, articleId), eq(kbArticleVersions.locale, locale), eq(kbArticleVersions.state, 'draft')))
    .orderBy(desc(kbArticleVersions.number))
    .limit(1);
  return row ?? null;
}

/** lock: строка версии блокируется до конца транзакции (публикация читает то, что опубликует). */
export async function versionByIdTx(tx: Tx, articleId: string, locale: Locale, versionId: string, opts: { lock?: boolean } = {}): Promise<VersionRow | null> {
  const query = tx
    .select(versionColumns)
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.versionId, versionId), eq(kbArticleVersions.articleId, articleId), eq(kbArticleVersions.locale, locale)))
    .limit(1);
  const [row] = opts.lock ? await query.for('update') : await query;
  return row ?? null;
}

/**
 * Блокировка текста статьи до конца транзакции (повторная проверка M5, docs/decisions/0057): сохранение черновика,
 * возврат версии, машинный перевод и публикация одной статьи идут по очереди. Без неё автосохранение из второй
 * вкладки между чтением и обновлением публикации оставляло версию published с непроверенным текстом. Блокировка
 * советующая, а не строки статьи: строку архивного решения первая линия заблокировать не может (политика UPDATE).
 */
export async function lockArticleTx(tx: Tx, articleId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`hdk.article:${articleId}`}))`);
}

/** Что открывает редактор: черновик, если он есть, иначе действующая опубликованная версия, иначе последняя. */
export function currentVersion(versions: readonly VersionRow[]): VersionRow | null {
  return versions.find((v) => v.state === 'draft') ?? versions.find((v) => v.state === 'published') ?? versions[0] ?? null;
}

async function nextNumberTx(tx: Tx, articleId: string, locale: Locale): Promise<number> {
  const [row] = await tx
    .select({
      next: sql<number>`coalesce(max(${kbArticleVersions.number}), 0)::int + 1`,
    })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.articleId, articleId), eq(kbArticleVersions.locale, locale)));
  return row?.next ?? 1;
}

/** Поля версии вехи K1 (задача 2): не задано: пусто ("коротко" пишет только сотрудник, KB-61). */
export type VersionFields = { summary?: string; productVersion?: string | null; changeNote?: string };

/**
 * Новый черновик на языке: строка версии и ссылка на неё в строке языка (она есть у каждого языка статьи). Черновик
 * поверх опубликованной (KB-19, веха K1): основа based_on_version_id это действующая опубликованная версия языка, если
 * она есть, кто бы ни создал черновик (кнопка "Править", первое сохранение, перевод, возврат версии).
 */
export async function insertDraftTx(
  tx: Tx,
  articleId: string,
  locale: Locale,
  content: { title: string; doc: SolutionDoc; isMachine: boolean; sourceVersionId?: string | null } & VersionFields,
): Promise<{ versionId: string; revision: string }> {
  const number = await nextNumberTx(tx, articleId, locale);
  const [published] = await tx
    .select({ versionId: kbArticleVersions.versionId })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.articleId, articleId), eq(kbArticleVersions.locale, locale), eq(kbArticleVersions.state, 'published')))
    .limit(1);
  const [row] = await tx
    .insert(kbArticleVersions)
    .values({
      articleId,
      locale,
      number,
      title: content.title,
      doc: content.doc,
      isMachine: content.isMachine,
      sourceVersionId: content.sourceVersionId ?? null,
      basedOnVersionId: published?.versionId ?? null,
      ...(content.summary !== undefined ? { summary: content.summary } : {}),
      ...(content.productVersion !== undefined ? { productVersion: content.productVersion } : {}),
      ...(content.changeNote !== undefined ? { changeNote: content.changeNote } : {}),
    })
    .returning({
      versionId: kbArticleVersions.versionId,
      revision: sql<string>`${kbArticleVersions.modifiedOn}::text`,
    });
  await tx
    .update(kbArticleTranslations)
    .set({ draftVersionId: row!.versionId })
    .where(and(eq(kbArticleTranslations.articleId, articleId), eq(kbArticleTranslations.locale, locale)));
  return row!;
}

/**
 * Изображения документа, которые сотрудник не может поставить в эту статью (веха K1, задача 4; решение 5 плана K1):
 * не видны ему по уровню 1 в пространстве загрузки и ещё не использованы в статье. Выдуманный идентификатор тоже здесь.
 */
export async function foreignFileIdsTx(tx: Tx, articleId: string, doc: SolutionDoc): Promise<string[]> {
  return unusableMediaIdsTx(tx, articleId, collectImageFileIds(doc));
}

export type SaveDraft = {
  articleId: string;
  locale: Locale;
  baseVersionId: string;
  revision: string;
  title: string;
  doc: SolutionDoc;
  /** Веха K1, задача 3: сотрудник, за которым сохранение берёт или продлевает блокировку языка. Нет: без блокировки. */
  holderId?: string;
  /**
   * EXT1-4c (решение 0346): отпечатки основы, от которой правил клиент (coedit-merge.ts). Есть: черновик, изменённый
   * другим автором, сливается по блокам, а не даёт конфликт; блоки, занятые другими живыми авторами, не меняются.
   */
  baseHashes?: Record<string, string>;
} & VersionFields;

/** Черновик языка держит живой блокировкой другой сотрудник (KB-45): ничего не записано. */
export type Locked = { locked: LockRow };
/** EXT1-4c: клиент изменил блоки, которые изменил или занял другой автор: ничего не записано. */
export type BlockConflict = { blockConflict: string[] };
/** EXT1-4c: сохранение слито с правками другого автора; клиент получает итог. */
export type Merged = { versionId: string; revision: string; merged: { title: string; doc: SolutionDoc; fields: MergeFields } };
/** Блокировку держателя принудительно снял управляющий (решение 0209): ничего не записано, держатель узнаёт кто. */
export type Released = { released: LockRow };

/** Поля K1 для записи: только заданные (прежние точки входа их не передают и не стирают). */
const fieldsOf = (input: VersionFields) => ({
  ...(input.summary !== undefined ? { summary: input.summary } : {}),
  ...(input.productVersion !== undefined ? { productVersion: input.productVersion } : {}),
  ...(input.changeNote !== undefined ? { changeNote: input.changeNote } : {}),
});

/**
 * Взять или продлить блокировку за держателем; живая чужая: Locked; свою сняли: Released (автосохранение не берёт её
 * снова молча). Без держателя (система) блокировки нет. takeReleased: осознанное действие держателя (возврат версии).
 */
async function holdTx(tx: Tx, articleId: string, locale: Locale, holderId: string | undefined, opts: { takeReleased?: boolean } = {}): Promise<Locked | Released | null> {
  if (!holderId) return null;
  const result = await acquireLockTx(tx, articleId, locale, holderId, opts);
  if (result.status === 'locked') return { locked: result.lock };
  if (result.status === 'released') return { released: result.lock };
  return null;
}

/**
 * Сохранение текста. Основа черновик: обновляется, только если его метка версии не изменилась. Основа опубликованная
 * или прежняя версия: создаётся новый черновик, если его ещё нет (иначе кто-то начал правку раньше: конфликт).
 * Веха K1, задача 3: сохранение берёт или продлевает блокировку языка; черновик держит другой сотрудник: Locked.
 * Конфликт версии строки проверяется раньше блокировки: устаревшей вкладке важнее узнать, что текст изменился.
 */
export async function saveDraftTx(tx: Tx, input: SaveDraft): Promise<{ versionId: string; revision: string } | Merged | 'conflict' | Locked | Released | BlockConflict | null> {
  // Основа читается после идущей публикации: сохранение от вытесненной ею версии получает конфликт.
  await lockArticleTx(tx, input.articleId);
  const base = await versionByIdTx(tx, input.articleId, input.locale, input.baseVersionId);
  if (!base) return null;
  if (base.state === 'draft') {
    // EXT1-4c (решение 0346): соавтор пишет при чужой блокировке, слияние по блокам вместо конфликта версии строки.
    const coEdit = input.baseHashes && input.holderId ? await busyBlocksTx(tx, input.articleId, input.locale, input.holderId) : null;
    let write: { title: string; doc: SolutionDoc; fields: VersionFields } = { title: input.title, doc: input.doc, fields: fieldsOf(input) };
    let merged = false;
    if (input.baseHashes && coEdit) {
      const current = { title: base.title, doc: base.doc as SolutionDoc, fields: { summary: base.summary, changeNote: base.changeNote, productVersion: base.productVersion } };
      const mine = { title: input.title, doc: input.doc, fields: { summary: input.summary ?? base.summary, changeNote: input.changeNote ?? base.changeNote, productVersion: input.productVersion !== undefined ? input.productVersion : base.productVersion } };
      if (base.revision !== input.revision) {
        const result = mergeDraft(current, mine, input.baseHashes, coEdit);
        if (result.status === 'conflict') return { blockConflict: result.blocks };
        const checked = safeParseSolutionDoc(result.side.doc);
        if (!checked.success) return 'conflict';
        write = { title: result.side.title, doc: checked.data, fields: result.side.fields };
        merged = true;
      } else {
        const taken = changedKeys(mine, input.baseHashes).filter((key) => coEdit.has(key));
        if (taken.length > 0) return { blockConflict: taken };
      }
    } else if (base.revision !== input.revision) return 'conflict';
    const locked = await holdTx(tx, input.articleId, input.locale, input.holderId);
    // Чужая живая блокировка статьи не мешает соавтору с живой строкой (база проверяет то же).
    const coEditor = locked && 'locked' in locked && input.holderId ? await isLiveEditorTx(tx, input.articleId, input.locale, input.holderId) : false;
    if (locked && !coEditor) return locked;
    const [row] = await tx
      .update(kbArticleVersions)
      .set({ title: write.title, doc: write.doc, ...write.fields })
      .where(and(eq(kbArticleVersions.versionId, base.versionId), eq(kbArticleVersions.state, 'draft'), sql`${kbArticleVersions.modifiedOn} = ${base.revision}::timestamptz`))
      .returning({
        versionId: kbArticleVersions.versionId,
        revision: sql<string>`${kbArticleVersions.modifiedOn}::text`,
      });
    if (!row) return 'conflict';
    return merged ? { ...row, merged: { title: write.title, doc: write.doc, fields: write.fields as MergeFields } } : row;
  }
  if (base.revision !== input.revision) return 'conflict';
  const [draft] = await tx
    .select({ versionId: kbArticleVersions.versionId })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.articleId, input.articleId), eq(kbArticleVersions.locale, input.locale), eq(kbArticleVersions.state, 'draft')))
    .limit(1);
  if (draft) return 'conflict';
  const locked = await holdTx(tx, input.articleId, input.locale, input.holderId);
  if (locked) return locked;
  return insertDraftTx(tx, input.articleId, input.locale, {
    title: input.title,
    doc: input.doc,
    isMachine: false,
    // Перевод помнит версию оригинала, с которой сделан (подсветка изменившихся блоков, UX-W-06).
    sourceVersionId: base.sourceVersionId,
    // "Коротко" и версия Smartup переходят из основы, если сохранение их не задало; что изменилось начинается пустым.
    summary: base.summary,
    productVersion: base.productVersion,
    ...fieldsOf(input),
  });
}

/**
 * Возврат к прежней версии (UX-W-04): история не меняется, текст выбранной версии становится черновиком (новым или
 * поверх существующего). Запись в журнал аудита в той же транзакции.
 */
export async function restoreVersionTx(tx: Tx, article: ArticleRow, locale: Locale, versionId: string, holderId?: string): Promise<{ versionId: string; revision: string } | Locked | null> {
  await lockArticleTx(tx, article.articleId);
  const source = await versionByIdTx(tx, article.articleId, locale, versionId);
  if (!source || source.state === 'draft') return null;
  // Возврат меняет черновик: его держит тот, кто вернул (веха K1, задача 3).
  const locked = await holdTx(tx, article.articleId, locale, holderId, { takeReleased: true });
  // С takeReleased снятая блокировка берётся снова: остаётся только чужая живая.
  if (locked && 'locked' in locked) return locked;
  const [draft] = await tx
    .update(kbArticleVersions)
    .set({
      title: source.title,
      doc: source.doc as SolutionDoc,
      isMachine: source.isMachine,
      summary: source.summary,
      productVersion: source.productVersion,
    })
    .where(and(eq(kbArticleVersions.articleId, article.articleId), eq(kbArticleVersions.locale, locale), eq(kbArticleVersions.state, 'draft')))
    .returning({
      versionId: kbArticleVersions.versionId,
      revision: sql<string>`${kbArticleVersions.modifiedOn}::text`,
    });
  const result =
    draft ??
    (await insertDraftTx(tx, article.articleId, locale, {
      title: source.title,
      doc: source.doc as SolutionDoc,
      isMachine: source.isMachine,
      summary: source.summary,
      productVersion: source.productVersion,
    }));
  await writeAudit(tx, {
    action: 'solution.version_restored',
    objectType: 'solution',
    objectId: article.articleId,
    diff: { number: article.number, locale, from: source.number },
  });
  return result;
}

export type MetaInput = {
  moduleId: string | null;
  audience: KbAudience;
  /** Веха K0, задача 3: вид, пространство и раздел. Не задано: без изменения. */
  type?: ArticleType;
  spaceId?: string;
  sectionId?: string | null;
};

/**
 * Модуль, аудитория, вид, пространство и раздел. Смена аудитории это смена прав на чтение: запись в журнал той же
 * транзакцией. Смена аудитории между clients и internal сама переносит статью между "Для клиентов" и "Внутренним"
 * (триггер базы, решение 9 плана K0): журнал получает одну запись solution.audience_changed с прежним и новым
 * пространством. Перенос без смены аудитории пишет solution.space_changed.
 */
export async function updateMetaTx(tx: Tx, article: ArticleRow, input: MetaInput): Promise<void> {
  const [after] = await tx
    .update(kbArticles)
    .set({
      moduleId: input.moduleId,
      audience: input.audience,
      ...(input.type !== undefined ? { type: input.type } : {}),
      ...(input.spaceId !== undefined ? { spaceId: input.spaceId } : {}),
      ...(input.sectionId !== undefined ? { sectionId: input.sectionId } : {}),
    })
    .where(eq(kbArticles.articleId, article.articleId))
    .returning({ spaceId: kbArticles.spaceId, sectionId: kbArticles.sectionId });
  const moved = after !== undefined && (after.spaceId !== article.spaceId || after.sectionId !== article.sectionId);
  const place = moved ? { fromSpace: article.spaceId, toSpace: after.spaceId, fromSection: article.sectionId, toSection: after.sectionId } : {};
  if (input.audience !== article.audience)
    await writeAudit(tx, {
      action: 'solution.audience_changed',
      objectType: 'solution',
      objectId: article.articleId,
      diff: {
        number: article.number,
        from: article.audience,
        to: input.audience,
        ...place,
      },
    });
  else if (moved) await writeAudit(tx, { action: 'solution.space_changed', objectType: 'solution', objectId: article.articleId, diff: { number: article.number, ...place } });
  // Вид меняет правило видимости (регламент только внутренний, KB-34): отдельная строка журнала (находка B11, решение 0199).
  if (input.type !== undefined && input.type !== article.type)
    await writeAudit(tx, { action: 'solution.type_changed', objectType: 'solution', objectId: article.articleId, diff: { number: article.number, from: article.type, to: input.type } });
}

// --- Список /agent/solutions (UX-W-10) ---

export type ListFilters = {
  q?: string;
  status?: SolutionListStatus;
  moduleId?: string;
  locale?: Locale;
  mineOf?: string;
  /** Только решения на пересмотре (FR-SOL-19, решение 18; задача 11). */
  review?: boolean;
  /** Язык оригинала и название любой его версии без учёта регистра: поиск черновика командой hub seed:pilot. */
  original?: { locale: Locale; title: string };
  /** Веха K0, задача 3: пространство и раздел. sectionId null: только статьи без раздела. */
  spaceId?: string;
  sectionId?: string | null;
  /** Веха K0, задача 4: статьи с этим тегом (связь видна по уровню, решение 0192). */
  tagId?: string;
  /** Веха K2: "Требуют проверки" (пометка актуальности, KB-21). */
  verification?: boolean;
};

/** Веха K2 (поток Д): состояние согласования и актуальность из core/flow-list.ts. */
export type ListRow = FlowListColumns & {
  articleId: string;
  number: number;
  title: string;
  moduleId: string | null;
  originalLocale: Locale;
  audience: KbAudience;
  status: SolutionListStatus;
  hasDraft: boolean;
  needsReview: boolean;
  /** Показы в подсказке и исходы со страницы решения (FR-SOL-19). */
  shownCount: number;
  helpedCount: number;
  notHelpedCount: number;
  /** Пригодилось сотрудникам (веха M5c, FR-CAND-03): похожие закрытые обращения без решения. */
  staffUsefulCount: number;
  ownerId: string | null;
  updatedOn: Date;
  /** Черновик AI-сотрудника (веха M8b): пометка "AI-сотрудник, не проверено" до публикации. */
  isAgentDraft: boolean;
  /** Вид, пространство и раздел (веха K0, задача 3). */
  type: ArticleType;
  spaceId: string;
  sectionId: string | null;
};

/**
 * Решения по фильтрам. mineOf: "Мои задачи" сотрудника, его черновики и его решения на пересмотре (FR-SOL-19,
 * решение 18: "не помогло" больше 40% при 10 исходах и больше).
 */
export async function listArticlesTx(tx: Tx, filters: ListFilters): Promise<ListRow[]> {
  // То же правило, что needsReview в review.ts (тест tests/unit/hdk-review.test.ts).
  const review = sql`(a.helped_count + a.not_helped_count >= ${REVIEW_MIN_OUTCOMES} and a.not_helped_count * 100 > ${REVIEW_NOT_HELPED_PERCENT} * (a.helped_count + a.not_helped_count))`;
  const where = [sql`true`];
  if (filters.q) where.push(searchText(sql`concat_ws(' ',a.number,coalesce(nullif(d.title,''),p.title,''))`,filters.q));
  if (filters.status === 'archived') where.push(sql`a.status = 'archived'`);
  if (filters.status === 'published') where.push(sql`a.status = 'active' and p.version_id is not null`);
  if (filters.status === 'draft') where.push(sql`a.status = 'active' and p.version_id is null`);
  if (filters.moduleId) where.push(sql`a.module_id = ${filters.moduleId}::uuid`);
  if (filters.locale) where.push(sql`exists (select 1 from hdk_article_versions v where v.article_id = a.article_id and v.locale = ${filters.locale})`);
  if (filters.review) where.push(review);
  if (filters.spaceId) where.push(sql`a.space_id = ${filters.spaceId}::uuid`);
  if (filters.sectionId !== undefined) where.push(filters.sectionId === null ? sql`a.section_id is null` : sql`a.section_id = ${filters.sectionId}::uuid`);
  if (filters.tagId) where.push(sql`exists (select 1 from hdk_article_tags t where t.article_id = a.article_id and t.tag_id = ${filters.tagId}::uuid)`);
  if (filters.verification) where.push(needsVerificationSql);
  if (filters.original)
    where.push(
      sql`a.original_locale = ${filters.original.locale} and exists (select 1 from hdk_article_versions v where v.article_id = a.article_id and v.locale = a.original_locale and lower(btrim(v.title)) = lower(${filters.original.title}))`,
    );
  if (filters.mineOf) where.push(sql`a.owner_id = ${filters.mineOf}::uuid and a.status = 'active' and (d.version_id is not null or ${review})`);
  const result = await tx.execute<{
    article_id: string;
    number: string;
    title: string;
    module_id: string | null;
    original_locale: Locale;
    audience: KbAudience;
    article_status: ArticleStatus;
    is_published: boolean;
    has_draft: boolean;
    needs_review: boolean;
    shown_count: number;
    helped_count: number;
    not_helped_count: number;
    staff_useful_count: number;
    owner_id: string | null;
    updated_on: Date;
    is_agent_draft: boolean;
    type: ArticleType;
    space_id: string;
    section_id: string | null;
  } & FlowListSqlRow>(sql`
    select a.article_id, a.number, coalesce(nullif(d.title, ''), p.title, '') as title, a.module_id, a.original_locale, a.audience,
           ${flowListSelectSql},
           a.status as article_status, p.version_id is not null as is_published, d.version_id is not null as has_draft,
           ${review} as needs_review, a.shown_count, a.helped_count, a.not_helped_count, a.staff_useful_count, a.owner_id, a.is_agent_draft,
           a.type, a.space_id, a.section_id,
           greatest(a.modified_on, coalesce(d.modified_on, a.modified_on), coalesce(p.modified_on, a.modified_on)) as updated_on
      from hdk_articles a
      left join hdk_article_versions d on d.article_id = a.article_id and d.locale = a.original_locale and d.state = 'draft'
      left join hdk_article_versions p on p.article_id = a.article_id and p.locale = a.original_locale and p.state = 'published'
     where ${sql.join(where, sql` and `)}
     order by updated_on desc
     limit ${SOLUTION_LIST_LIMIT}`);
  return result.rows.map((row) => ({
    articleId: row.article_id,
    number: Number(row.number),
    title: row.title,
    moduleId: row.module_id,
    originalLocale: row.original_locale,
    audience: row.audience,
    status: row.article_status === 'archived' ? 'archived' : row.is_published ? 'published' : 'draft',
    hasDraft: row.has_draft,
    needsReview: row.needs_review,
    shownCount: Number(row.shown_count),
    helpedCount: Number(row.helped_count),
    notHelpedCount: Number(row.not_helped_count),
    staffUsefulCount: Number(row.staff_useful_count),
    ownerId: row.owner_id,
    updatedOn: new Date(row.updated_on),
    isAgentDraft: row.is_agent_draft,
    type: row.type,
    spaceId: row.space_id,
    sectionId: row.section_id,
    ...flowListColumns(row),
  }));
}
