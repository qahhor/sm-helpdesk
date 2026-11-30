import 'server-only';
import { and, eq } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { writeAudit } from '@/modules/hdc/api';
import { diffDocs, diffWords, type DocDiffResult, type WordPart } from '../diff';
import { safeParseSolutionDoc, type SolutionDoc } from '../doc-schema';
import type { VersionState } from '../pref';
import { kbArticleVersions } from '../schema';
import { type ArticleRow, insertDraftTx, lockArticleTx, versionByIdTx, type VersionRow } from './editor';
import { acquireLockTx, type LockRow } from './locks';

// Модуль hdk, слой core: явная правка опубликованной, разница и сравнение версий (веха K1, задача 2; KB-02, KB-19,
// UX-W-16, UX-W-17, сценарий SK2). Работает внутри withActor; права проверяет слой api и ещё раз база (политики
// версий K0: черновик пишет уровень 2 пространства статьи). Разница строится на сервере функцией diff.ts.

const docOf = (version: VersionRow): SolutionDoc => {
  const parsed = safeParseSolutionDoc(version.doc);
  return parsed.success ? parsed.data : { version: 1, blocks: [] };
};

async function stateVersionTx(tx: Tx, articleId: string, locale: Locale, state: VersionState): Promise<VersionRow | null> {
  const [row] = await tx
    .select({ versionId: kbArticleVersions.versionId })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.articleId, articleId), eq(kbArticleVersions.locale, locale), eq(kbArticleVersions.state, state)))
    .limit(1);
  return row ? versionByIdTx(tx, articleId, locale, row.versionId) : null;
}

export type StartEditOutcome = { status: 'started' | 'existing'; versionId: string; revision: string } | { status: 'no_published' } | { status: 'locked'; lock: LockRow };

/**
 * "Править" (SK2, шаг 1; решение 9 плана K1): черновик поверх опубликованной версии языка с её текстом и полями. Черновик
 * уже есть (начал кто-то раньше или эта же вкладка): он и открывается, новый не создаётся. Журнал solution.edit_started
 * той же транзакцией. Читатели до публикации черновика видят прежнюю копию (KB-19): копию эта функция не трогает.
 */
export async function startEditTx(tx: Tx, article: ArticleRow, locale: Locale, holderId?: string): Promise<StartEditOutcome> {
  await lockArticleTx(tx, article.articleId);
  const draft = await stateVersionTx(tx, article.articleId, locale, 'draft');
  const published = draft ? null : await stateVersionTx(tx, article.articleId, locale, 'published');
  if (!draft && !published) return { status: 'no_published' };
  // "Править" берёт блокировку языка (веха K1, задача 3; KB-45): черновик держит другой сотрудник, правки нет.
  if (holderId) {
    // Свою блокировку снял управляющий (решение 0209): "Править" это осознанное начало правки, блокировка берётся снова.
    const lock = await acquireLockTx(tx, article.articleId, locale, holderId, { takeReleased: true });
    if (lock.status === 'locked') return { status: 'locked', lock: lock.lock };
  }
  if (draft) return { status: 'existing', versionId: draft.versionId, revision: draft.revision };
  if (!published) return { status: 'no_published' };
  const created = await insertDraftTx(tx, article.articleId, locale, {
    title: published.title,
    doc: docOf(published),
    isMachine: published.isMachine,
    sourceVersionId: published.sourceVersionId,
    summary: published.summary,
    productVersion: published.productVersion,
  });
  await writeAudit(tx, {
    action: 'solution.edit_started',
    objectType: 'solution',
    objectId: article.articleId,
    diff: { number: article.number, locale, base: published.number },
  });
  return { status: 'started', ...created };
}

/** Версия в сравнении: номер, состояние, заголовок, поля K1. */
export type ComparedVersion = { versionId: string; number: number; state: VersionState; title: string; summary: string; productVersion: string | null; changeNote: string };

export type VersionComparison = {
  from: ComparedVersion;
  to: ComparedVersion;
  /** Разница блоков документа. */
  doc: DocDiffResult;
  /** Разница заголовка и поля "коротко" по словам; null, если не изменились. */
  title: WordPart[] | null;
  summary: WordPart[] | null;
};

const compared = (version: VersionRow): ComparedVersion => ({
  versionId: version.versionId,
  number: version.number,
  state: version.state,
  title: version.title,
  summary: version.summary,
  productVersion: version.productVersion,
  changeNote: version.changeNote,
});

function comparison(from: VersionRow, to: VersionRow): VersionComparison {
  return {
    from: compared(from),
    to: compared(to),
    doc: diffDocs(docOf(from), docOf(to)),
    title: from.title === to.title ? null : diffWords(from.title, to.title),
    summary: from.summary === to.summary ? null : diffWords(from.summary, to.summary),
  };
}

/** Сравнение двух версий одного языка (история, KB-02). Версии нет или она другого языка: null. */
export async function compareVersionsTx(tx: Tx, article: ArticleRow, locale: Locale, fromId: string, toId: string): Promise<VersionComparison | null> {
  const from = await versionByIdTx(tx, article.articleId, locale, fromId);
  const to = await versionByIdTx(tx, article.articleId, locale, toId);
  return from && to ? comparison(from, to) : null;
}

/**
 * "Что изменилось" (UX-W-17): черновик языка против действующей опубликованной версии того же языка. Нет черновика или
 * опубликованной: null.
 */
export async function draftDiffTx(tx: Tx, article: ArticleRow, locale: Locale): Promise<VersionComparison | null> {
  // Рабочая версия языка (веха K2): черновик, на проверке, утверждённая или запланированная, одна на язык.
  let draft: VersionRow | null = null;
  for (const state of ['draft', 'in_review', 'approved', 'scheduled'] as const) draft ??= await stateVersionTx(tx, article.articleId, locale, state);
  const published = await stateVersionTx(tx, article.articleId, locale, 'published');
  return draft && published ? comparison(published, draft) : null;
}
