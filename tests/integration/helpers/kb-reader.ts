import { createDraftArticle } from '@/modules/hdk/api/articles';
import { saveSolutionDraft } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { saveSection } from '@/modules/hdk/api/spaces';
import { startManualTranslation } from '@/modules/hdk/api/translations';
import type { ArticleType } from '@/modules/hdk/pref';
import { staffCtx } from './auth';
import { pools } from './db';
import { approve, type Draft, type Member, member, publish, READY } from './kb-flow';

// Общие данные тестов чтения вехи K3 (поток А: kb-reader-matrix, kb-addresses, kb-nested-leaks, kb-leak-paths). Статьи
// создаются точками входа api, как экранами: публичная копия появляется только из версии, согласованной по правилу
// Справки (решение 0212), поэтому прямой вставкой в hdk_published её не сделать.

export const VISITOR = { type: 'public' } as const;
export const SYSTEM = { type: 'system', job: 'integration-test' } as const;

type Doc = { version: 1; blocks: readonly unknown[] };

export type ReaderStaff = { admin: Member; author: Member; tech: Member; care: Member; publisher: Member; moduleId: string };

/** Сотрудники правила Справки: автор, рецензент технической точности, Customer Care; публикующий "Для клиентов". */
export async function readerStaff(): Promise<ReaderStaff> {
  const moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Склад"}') returning module_id`, [`rd-${Date.now()}-${Math.random()}`])).rows[0]
    .module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  return {
    admin: await member('admin'),
    author: await member('agent_l1'),
    tech: await member('agent_l2', 3, ['help']),
    care: await member('care'),
    publisher: await member('agent_l2'),
    moduleId,
  };
}

/** Раздел пространства с названиями по языкам. */
export async function section(staff: ReaderStaff, code: string, names: { ru: string; uz?: string; en?: string }, parentId: string | null = null, sectionId?: string) {
  return saveSection(staffCtx(staff.admin), { code, parentId, names, ...(sectionId ? { sectionId } : {}) });
}

export type ArticleOptions = {
  title: string;
  /** Пространство: help (правило из двух шагов) или clients, internal (публикует вторая линия). */
  space?: 'help' | 'clients' | 'internal';
  /** public: статья Справки, открытая всем решением публикующего. */
  audience?: 'public' | 'clients' | 'internal';
  sectionId?: string;
  type?: ArticleType;
  summary?: string;
  doc?: Doc;
  /** false: остаётся черновиком. */
  publish?: boolean;
};

/** Статья, опубликованная (или черновик) с нужной аудиторией, видом и разделом. */
export async function article(staff: ReaderStaff, options: ArticleOptions): Promise<Draft> {
  const space = options.space ?? 'help';
  const audience = options.audience ?? 'public';
  const inHelp = space === 'help';
  const author = inHelp ? staff.author : staff.publisher;
  const d = await createDraftArticle(staffCtx(author), {
    summary: options.summary ?? 'Ответ в одном предложении.',
    locale: 'ru',
    title: options.title,
    audience: audience === 'internal' ? 'internal' : 'clients',
    moduleId: staff.moduleId,
    spaceCode: space,
    doc: options.doc ?? READY,
    ...(options.type ? { type: options.type } : {}),
    ...(options.sectionId ? { sectionId: options.sectionId } : {}),
  });
  if (options.publish === false) return d;
  if (inHelp) await approve(author, d, d.versionId, { first: staff.tech, final: staff.care });
  const outcome = await publish(inHelp ? staff.care : staff.publisher, d, d.versionId, audience === 'public' ? { makePublic: true } : {});
  if (outcome.status !== 'published') throw new Error(`статья не опубликована: ${JSON.stringify(outcome)}`);
  return d;
}

/** Перевод опубликованной статьи на язык, опубликованный Customer Care (перевод публичной статьи идёт без второго лица). */
export async function translate(staff: ReaderStaff, d: Draft, locale: 'uz' | 'en', title: string): Promise<void> {
  await startManualTranslation(staffCtx(staff.care), { number: d.number, locale });
  const state = await pools.root.query(`select version_id, modified_on::text as r from hdk_article_versions where article_id = $1 and locale = $2 and state = 'draft'`, [d.articleId, locale]);
  const versionId = state.rows[0].version_id as string;
  const saved = await saveSolutionDraft(staffCtx(staff.care), { number: d.number, locale, versionId, revision: state.rows[0].r, title, doc: READY, summary: 'Qisqa javob.' });
  if (saved.status !== 'saved') throw new Error(`перевод не сохранён: ${saved.status}`);
  const revision = (await pools.root.query(`select modified_on::text as r from hdk_article_versions where version_id = $1`, [versionId])).rows[0].r as string;
  const outcome = await publishSolution(staffCtx(staff.care), { number: d.number, locale, versionId, revision, confirmFindings: false });
  if (outcome.status !== 'published') throw new Error(`перевод не опубликован: ${JSON.stringify(outcome)}`);
}

/** Адрес действующей копии статьи на языке (как его записала публикация). */
export const slugOf = (articleId: string, locale = 'ru') =>
  pools.root.query(`select slug from hdk_published where article_id = $1 and locale = $2`, [articleId, locale]).then((r) => r.rows[0]?.slug as string | undefined);
