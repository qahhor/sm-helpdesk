import 'server-only';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import type { StaffContext } from '@/modules/hdc/api';
import type { FlowListColumns } from '../core/flow-list';
import { KB_LIST_STATES, kbListTx, type KbListRow } from '../core/kb-list';
import { levelsTx, type Names, type SectionRow, sectionsOfSpacesTx, spaceByCodeTx, spacesTx, spaceTextsTx } from '../core/spaces';
import { HdkError, parseOrThrow } from '../error';
import { ARTICLE_TYPES, type ArticleStatus, type ArticleType, KB_LIST_LIMIT, KB_LIST_QUERY_MAX, type KbLanguageState, SPACE_CODE_PATTERN, type SpaceAudience } from '../pref';

// Модуль hdk, слой api: список статей базы знаний /agent/kb и разделы видимых пространств (веха K1, задача 9; ТЗ 18.9
// "Список статей", 18.11; SK1, шаг 1; решение 18 плана K1). Видит любой сотрудник; строки только видимых ему
// пространств (RLS по уровню 1). Веха K2 (поток Д): состояние согласования, "Проверена до" и фильтр "Требуют проверки"
// (core/flow-list.ts). Фильтры приходят из адреса страницы и
// проходят схему; организация и пользователь не берутся из запроса (владелец это фильтр по видимым статьям).

export { KB_LIST_STATES };
export type { KbLanguageState } from '../pref';

export type VisibleSpace = {
  spaceId: string;
  code: string;
  maxAudience: SpaceAudience;
  isDefault: boolean;
  /** Уровень сотрудника в пространстве (app.kb_level). */
  level: number;
  names: Names;
  /** Разделы деревом: родитель, за ним его разделы. */
  sections: SectionRow[];
};

export type KbArticleRow = FlowListColumns & {
  articleId: string;
  number: number;
  title: string;
  type: ArticleType;
  status: ArticleStatus;
  originalLocale: Locale;
  ownerId: string | null;
  /** Хлебные крошки: пространство и путь разделов от корня до раздела статьи. */
  space: { code: string; names: Names };
  sections: Names[];
  sectionId: string | null;
  languages: Record<Locale, KbLanguageState>;
  /** Доля "помогло" среди исходов, целые проценты; исходов нет: null. */
  helpedPercent: number | null;
  updatedOn: Date;
  /** Есть черновик языка оригинала (веха K2). */
  hasDraft: boolean;
};

function requireStaff(ctx: StaffContext): void {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
}

const listInput = z.strictObject({
  state: z.enum(KB_LIST_STATES).optional(),
  spaceCode: z.string().regex(SPACE_CODE_PATTERN).optional(),
  sectionId: z.uuid().optional(),
  type: z.enum(ARTICLE_TYPES).optional(),
  locale: z.enum(LOCALES).optional(),
  ownerId: z.uuid().optional(),
  q: z.string().trim().max(KB_LIST_QUERY_MAX).optional(),
  original: z.boolean().optional(),
  needsVerification: z.boolean().optional(),
  tagId: z.uuid().optional(),
  moduleId: z.uuid().optional(),
  /** План HDK2, У15: курсор следующей страницы из ответа прежней. */
  after: z.string().max(40).optional(),
});

async function visibleSectionsTx(tx: Tx): Promise<VisibleSpace[]> {
  const spaces = await spacesTx(tx);
  const ids = spaces.map((space) => space.spaceId);
  const levels = await levelsTx(tx);
  const texts = await spaceTextsTx(tx, ids);
  const sections = await sectionsOfSpacesTx(tx, ids);
  return spaces.map((space) => ({
    spaceId: space.spaceId,
    code: space.code,
    maxAudience: space.maxAudience,
    isDefault: space.isDefault,
    level: levels.get(space.spaceId) ?? 0,
    names: texts.get(space.spaceId)?.names ?? {},
    sections: sections.get(space.spaceId) ?? [],
  }));
}

/**
 * Пространства, видимые сотруднику, с его уровнем, названиями и разделами деревом: одна транзакция на все
 * пространства (выбор пространства и раздела в редакторе, "Новая статья", фильтры списка; долг 0193, пункт 12).
 */
export async function visibleSections(ctx: StaffContext): Promise<VisibleSpace[]> {
  requireStaff(ctx);
  return withActor(ctx.actor, visibleSectionsTx);
}

function languageState(row: KbListRow['languages'][number] | undefined): KbLanguageState {
  if (!row) return 'none';
  if (row.published) return row.status === 'machine' ? 'machine' : row.status === 'outdated' ? 'outdated' : 'published';
  return row.draft ? 'draft' : 'none';
}

/** Путь разделов от корня до раздела: названия по языкам. */
function trail(sections: SectionRow[], sectionId: string | null): Names[] {
  if (!sectionId) return [];
  const byId = new Map(sections.map((section) => [section.sectionId, section]));
  const out: Names[] = [];
  for (let at = byId.get(sectionId); at && out.length < 10; at = at.parentId ? byId.get(at.parentId) : undefined) out.unshift(at.names);
  return out;
}

/** Курсор страницы списка в адресе: микросекунды времени изменения и номер, "1765950000000000.123". */
const CURSOR = /^(\d{1,20})\.(\d{1,12})$/;
const cursorOf = (row: KbListRow): string => `${row.cursor.micros}.${row.cursor.number}`;

/** Статьи видимых пространств по фильтрам, новые изменения первыми; пространство не видно: пусто. Первая страница. */
export async function listKbArticles(ctx: StaffContext, input: unknown = {}): Promise<KbArticleRow[]> {
  return (await listKbArticlesPage(ctx, input)).rows;
}

/**
 * Страница списка статей (план HDK2, У15; ТЗ 8.11): KB_LIST_LIMIT строк после курсора after и курсор следующей
 * страницы (null: дальше строк нет).
 */
export async function listKbArticlesPage(ctx: StaffContext, input: unknown = {}, options: { lookahead?: boolean } = {}): Promise<{
  rows: KbArticleRow[]; next: string | null; onlyRemainingNumber?: number;
}> {
  requireStaff(ctx);
  const data = parseOrThrow(listInput, input);
  const cursor = data.after ? CURSOR.exec(data.after) : null;
  if (data.after && !cursor) throw new HdkError('invalid_input');
  return withActor(ctx.actor, async (tx) => {
    const space = data.spaceCode ? await spaceByCodeTx(tx, data.spaceCode) : null;
    if (data.spaceCode && !space) return { rows: [], next: null };
    const spaces = await visibleSectionsTx(tx);
    const bySpace = new Map(spaces.map((row) => [row.spaceId, row]));
    // Одна строка для ссылки «Дальше», ещё одна отличает последнюю статью от целой страницы.
    const withNext = KB_LIST_LIMIT + 1;
    const found = await kbListTx(
      tx,
      {
        ...(data.state ? { state: data.state } : {}),
        ...(space ? { spaceId: space.spaceId } : {}),
        ...(data.sectionId ? { sectionId: data.sectionId } : {}),
        ...(data.type ? { type: data.type } : {}),
        ...(data.locale ? { locale: data.locale } : {}),
        ...(data.ownerId ? { ownerId: data.ownerId } : {}),
        ...(data.q ? { q: data.q, original: data.original } : {}),
        ...(data.needsVerification ? { needsVerification: true } : {}),
        ...(data.tagId ? { tagId: data.tagId } : {}),
        ...(data.moduleId ? { moduleId: data.moduleId } : {}),
      },
      { ...(cursor ? { after: { micros: cursor[1]!, number: Number(cursor[2]) } } : {}), limit: options.lookahead ? withNext + 1 : withNext },
    );
    const rows = found.slice(0, KB_LIST_LIMIT);
    const next = found.length > KB_LIST_LIMIT ? cursorOf(rows[rows.length - 1]!) : null;
    const tail = options.lookahead && found.length === withNext ? { onlyRemainingNumber: found[KB_LIST_LIMIT]!.number } : {};
    return { next, ...tail, rows: rows.map((row) => {
      const home = bySpace.get(row.spaceId);
      const outcomes = row.helpedCount + row.notHelpedCount;
      return {
        articleId: row.articleId,
        number: row.number,
        title: row.title,
        type: row.type,
        status: row.status,
        originalLocale: row.originalLocale,
        ownerId: row.ownerId,
        space: { code: home?.code ?? '', names: home?.names ?? {} },
        sections: trail(home?.sections ?? [], row.sectionId),
        sectionId: row.sectionId,
        languages: Object.fromEntries(LOCALES.map((locale) => [locale, languageState(row.languages.find((l) => l.locale === locale))])) as Record<Locale, KbLanguageState>,
        helpedPercent: outcomes === 0 ? null : Math.round((row.helpedCount * 100) / outcomes),
        updatedOn: row.updatedOn,
        hasDraft: row.hasDraft,
        flowState: row.flowState,
        verifiedUntil: row.verifiedUntil,
        verifiedExpired: row.verifiedExpired,
        verificationReason: row.verificationReason,
      };
    }) };
  });
}
