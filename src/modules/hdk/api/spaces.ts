import 'server-only';
import { eq } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { type SystemActor, withActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import { FRESH_SIGN_IN_SEC, isFresh, type StaffContext, writeAudit } from '@/modules/hdc/api';
import { moduleCatalog } from '@/modules/hdr/api';
import {
  deleteSectionTx,
  insertSectionTx,
  insertSpaceTx,
  levelsTx,
  lockSectionNamesTx,
  markDistributedTx,
  levelTx,
  membersTx,
  moduleSectionNames,
  type Names,
  placeByModuleTx,
  nextSpacePositionTx,
  saveSectionDescriptionsTx,
  saveSectionTextsTx,
  saveSpaceTextsTx,
  sectionArticleCountsTx,
  type SectionArticleRow,
  sectionArticlesTx,
  sectionByIdTx,
  sectionNamesTx,
  type SectionRow,
  sectionsTx,
  setLevelTx,
  setSectionModuleTx,
  setSectionParentTx,
  setSpaceSettingTx,
  shiftArticleTx,
  shiftSectionTx,
  siblingNameTakenTx,
  spaceByCodeTx,
  type SpaceRow,
  spacesTx,
  spaceTextsTx,
  updateSpaceTx,
} from '../core/spaces';
import { deleteHelpSiteTx, helpSiteOfSpaceCodeTx, upsertHelpSiteTx } from '../core/help-sites';
import { HdkError } from '../error';
import { policyFormSchema, policyFromForm, reviewPeriodSchema } from '../policy';
import { type ApprovalPolicy, HELP_SITE_ACCENTS, type HelpSiteAccent, kbArticles } from '../schema';
import {
  APPROVAL_STEPS_MAX,
  defaultRoleLevels,
  KB_LEVEL_MAX,
  KB_LEVELS,
  KB_SPACE_ROLES,
  type KbSpaceRole,
  READER_TYPES,
  SPACE_AUDIENCES,
  SPACE_CODE_PATTERN,
  SPACE_CODES,
  HELP_SITE_CODE_PATTERN,
  SECTION_DESCRIPTION_MAX,
  SPACE_DESCRIPTION_MAX,
  SPACE_NAME_MAX,
  type SpaceAudience,
} from '../pref';

// Модуль hdk, слой api: пространства, разделы и уровни доступа (веха K0, задача 2; ТЗ 18.5, 18.11, KB-25, KB-33;
// решение 0191). Точки входа только для сотрудника. Уровень проверяет и код (ответ "нет прав"), и база (политики
// миграции 0144). Изменение пространства, уровня роли и личного уровня требует свежего входа (решение 0014), как
// настройки; разделы меняет управляющий без него. Каждое изменение пишет журнал аудита той же транзакцией.
//
// С вехи K2 (задача 3, решение 0211) уровни ролей по ТЗ 18.5 (решение владельца 0220, пункт 2), и точки входа
// редактора проверяют уровень в пространстве статьи (core/levels.ts), а не роль: уровень, поднятый или сниженный
// управляющим, действует и в коде, и в базе. Правило согласования, "открыто AI-сотруднику" и срок актуальности меняет
// управляющий отдельными точками входа со свежим входом и своей строкой журнала.

export type SpaceSummary = {
  spaceId: string;
  code: string;
  maxAudience: SpaceAudience;
  isDefault: boolean;
  position: number;
  /** Уровень сотрудника в пространстве (app.kb_level). */
  level: number;
  names: Names;
};

export type SpaceDetail = SpaceSummary & {
  /** finalRoles, notifyEmail: ключи правила с K2 (миграция 0161); пусто и false, если не заданы. */
  approvalPolicy: { steps: number; selfPublish: boolean; finalRoles: KbSpaceRole[]; notifyEmail: boolean };
  /** Веха K2, задача 3 (миграция 0162): открыто AI-сотруднику; срок актуальности в сутках, null: без напоминания. */
  aiVisible: boolean;
  reviewPeriodDays: number | null;
  descriptions: Names;
  /** Уровни ролей и личные записи: только управляющему (уровень 5), иначе пусто. */
  roleLevels: Partial<Record<KbSpaceRole, number>>;
  members: { userId: string; level: number }[];
  /** articleCount: действующие статьи видов для чтения в разделе (KB-33, ссылка "Порядок статей"). */
  sections: (SectionRow & { articleCount: number })[];
};

/** Статьи раздела в порядке читателя для страницы "Порядок статей" (KB-33, решение 0315). */
export type SectionArticles = {
  space: { code: string; names: Names };
  section: { sectionId: string; number: number; names: Names };
  articles: SectionArticleRow[];
};

const HELP_SPACE_CODE: (typeof SPACE_CODES)[0] = 'help';
/** Пространства по умолчанию, которые открытыми не бывают (решение 0347). */
const CLOSED_DEFAULT_SPACES = SPACE_CODES.filter((code) => code !== HELP_SPACE_CODE);

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}

/** Код ошибки PostgreSQL: withActor бросает ошибку драйвера с полем code. */
const pgCode = (error: unknown): string | undefined => (error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : undefined);

function requireStaff(ctx: StaffContext): void {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
}

function requireFresh(ctx: StaffContext): void {
  requireStaff(ctx);
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdkError('stale_session');
}

const code = z.string().regex(SPACE_CODE_PATTERN);
const name = z.string().trim().min(1).max(SPACE_NAME_MAX);
const names = z.strictObject({ ru: name, uz: name.optional(), en: name.optional() });
const description = z.string().trim().max(SPACE_DESCRIPTION_MAX);
const levelValue = z.int().min(KB_LEVELS.none).max(KB_LEVEL_MAX);

// Аудитория public: у Справки и у новых пространств, которые становятся отдельной справкой (EXT1-4d, решение 0347;
// прежнее правило "только Справка" из решений 0188 и 0199 снято, триггер базы снят в K2 миграцией 0164). Пространства
// по умолчанию для клиентов и сотрудников открытыми не становятся.
const saveSpaceInput = z
  .strictObject({
    code,
    names,
    descriptions: z.strictObject({ ru: description.optional(), uz: description.optional(), en: description.optional() }).optional(),
    maxAudience: z.enum(SPACE_AUDIENCES),
    // finalRoles и notifyEmail (веха K2, миграция 0161): не переданы, остаются прежними; пустой список ролей снимает
    // условие последнего шага.
    approvalPolicy: z
      .strictObject({
        steps: z.int().min(1).max(APPROVAL_STEPS_MAX),
        selfPublish: z.boolean(),
        finalRoles: z.array(z.enum(KB_SPACE_ROLES)).max(KB_SPACE_ROLES.length).refine((roles) => new Set(roles).size === roles.length).optional(),
        notifyEmail: z.boolean().optional(),
      })
      .optional(),
    position: z.int().min(0).max(10_000).optional(),
  })
  .refine((data) => data.maxAudience !== 'public' || !(CLOSED_DEFAULT_SPACES as readonly string[]).includes(data.code));
const roleLevelInput = z.strictObject({ code, role: z.enum(KB_SPACE_ROLES), level: levelValue });
const memberLevelInput = z.strictObject({ code, userId: z.uuid(), level: levelValue.nullable() });
// Описание раздела (план IMP2, решение 10): пустая строка снимает описание языка; поля нет: описание не меняется.
const sectionDescription = z.string().trim().max(SECTION_DESCRIPTION_MAX);
const saveSectionInput = z.strictObject({
  code,
  sectionId: z.uuid().optional(),
  parentId: z.uuid().nullable(),
  moduleId: z.uuid().nullable().optional(),
  names,
  descriptions: z.strictObject({ ru: sectionDescription.optional(), uz: sectionDescription.optional(), en: sectionDescription.optional() }).optional(),
});
const moveSectionInput = z.union([
  z.strictObject({ sectionId: z.uuid(), direction: z.enum(['up', 'down']) }),
  z.strictObject({ sectionId: z.uuid(), parentId: z.uuid().nullable() }),
]);
const sectionInput = z.strictObject({ sectionId: z.uuid() });
const sectionArticlesInput = z.strictObject({ code, number: z.int().positive(), locale: z.enum(LOCALES).optional() });
const moveArticleInput = z.strictObject({ number: z.int().positive(), direction: z.enum(['up', 'down']), locale: z.enum(LOCALES).optional() });

/** Пространство по коду с уровнем актора; не видно: не найдено. Нужен уровень min, иначе нет прав. */
async function spaceAtTx(tx: Tx, spaceCode: string, min: number): Promise<SpaceRow> {
  const space = await spaceByCodeTx(tx, spaceCode);
  if (!space) throw new HdkError('not_found');
  if ((await levelTx(tx, space.spaceId)) < min) throw new HdkError('forbidden');
  return space;
}

/** Нарушение ограничения или внешнего ключа: неверный ввод; отказ политики или триггера защиты: нет прав. */
function mapDbError(error: unknown, conflict: string[] = []): never {
  const pg = pgCode(error);
  if (pg && conflict.includes(pg)) throw new HdkError('conflict');
  if (pg === '23514' || pg === '23503' || pg === '23505' || pg === '22P02') throw new HdkError('invalid_input');
  if (pg === '42501') throw new HdkError('forbidden');
  throw error;
}

/** Пространства, видимые сотруднику, с его уровнем и названиями (экран пространств, выбор в редакторе). */
export async function listSpaces(ctx: StaffContext): Promise<SpaceSummary[]> {
  requireStaff(ctx);
  return withActor(ctx.actor, async (tx) => {
    const spaces = await spacesTx(tx);
    const levels = await levelsTx(tx);
    const texts = await spaceTextsTx(
      tx,
      spaces.map((s) => s.spaceId),
    );
    return spaces.map((space) => summary(space, levels.get(space.spaceId) ?? 0, texts.get(space.spaceId)?.names ?? {}));
  });
}

function summary(space: SpaceRow, level: number, spaceNames: Names): SpaceSummary {
  return { spaceId: space.spaceId, code: space.code, maxAudience: space.maxAudience, isDefault: space.isDefault, position: space.position, level, names: spaceNames };
}

/** Уровни сотрудника по кодам видимых ему пространств. */
export async function myLevels(ctx: StaffContext): Promise<Record<string, number>> {
  requireStaff(ctx);
  return withActor(ctx.actor, async (tx) => {
    const spaces = await spacesTx(tx);
    const levels = await levelsTx(tx);
    return Object.fromEntries(spaces.map((space) => [space.code, levels.get(space.spaceId) ?? 0]));
  });
}

/** Пространство с разделами; уровни и личные записи видит только управляющий. Не видно: null. */
export async function spaceDetail(ctx: StaffContext, input: unknown): Promise<SpaceDetail | null> {
  requireStaff(ctx);
  const data = parse(z.strictObject({ code }), input);
  return withActor(ctx.actor, async (tx) => {
    const space = await spaceByCodeTx(tx, data.code);
    if (!space) return null;
    const level = await levelTx(tx, space.spaceId);
    if (level < KB_LEVELS.reader) return null;
    const texts = (await spaceTextsTx(tx, [space.spaceId])).get(space.spaceId) ?? { names: {}, descriptions: {} };
    const members = level === KB_LEVEL_MAX ? await membersTx(tx, space.spaceId) : [];
    return {
      ...summary(space, level, texts.names),
      approvalPolicy: {
        steps: space.approvalPolicy.steps,
        selfPublish: space.approvalPolicy.self_publish,
        finalRoles: space.approvalPolicy.final_roles ?? [],
        notifyEmail: space.approvalPolicy.notify_email === true,
      },
      aiVisible: space.aiVisible,
      reviewPeriodDays: space.reviewPeriodDays,
      descriptions: texts.descriptions,
      roleLevels: Object.fromEntries(members.filter((m) => m.role !== null).map((m) => [m.role!, m.level])),
      members: members.filter((m) => m.userId !== null).map((m) => ({ userId: m.userId!, level: m.level })),
      sections: await sectionsWithCountsTx(tx, space.spaceId),
    };
  });
}

async function sectionsWithCountsTx(tx: Tx, spaceId: string): Promise<SpaceDetail['sections']> {
  const counts = await sectionArticleCountsTx(tx, spaceId);
  return (await sectionsTx(tx, spaceId)).map((section) => ({ ...section, articleCount: counts.get(section.sectionId) ?? 0 }));
}

/** Правило из формы поверх сохранённого: ключи K2, которых форма не передала, не теряются. */
function mergePolicy(
  current: ApprovalPolicy | null,
  input: { steps: number; selfPublish: boolean; finalRoles?: KbSpaceRole[]; notifyEmail?: boolean },
): ApprovalPolicy {
  const finalRoles = input.finalRoles ?? current?.final_roles ?? [];
  const notifyEmail = input.notifyEmail ?? current?.notify_email ?? false;
  return { steps: input.steps, self_publish: input.selfPublish, ...(finalRoles.length > 0 ? { final_roles: finalRoles } : {}), ...(notifyEmail ? { notify_email: true } : {}) };
}

/**
 * Новое пространство (администратор портала) или правка существующего (управляющий): названия, аудитория, правило
 * согласования, порядок. Сузить аудиторию, пока в пространстве есть статьи шире, нельзя (триггер базы): конфликт.
 */
export async function saveSpace(ctx: StaffContext, input: unknown): Promise<{ spaceId: string; created: boolean }> {
  requireStaff(ctx);
  const data = parse(saveSpaceInput, input);
  requireFresh(ctx);
  try {
    return await withActor(ctx.actor, async (tx) => {
      const existing = await spaceByCodeTx(tx, data.code);
      const policy = data.approvalPolicy ? mergePolicy(existing?.approvalPolicy ?? null, data.approvalPolicy) : undefined;
      if (!existing) {
        if (ctx.actor.staffRole !== 'admin') throw new HdkError('forbidden');
        const spaceId = await insertSpaceTx(tx, {
          code: data.code,
          maxAudience: data.maxAudience,
          approvalPolicy: policy ?? { steps: 1, self_publish: true },
          position: data.position ?? (await nextSpacePositionTx(tx)),
        });
        await saveSpaceTextsTx(tx, spaceId, data.names, data.descriptions);
        // Уровни ролей как у пространства по умолчанию с той же аудиторией (ТЗ 18.5, решение 0211).
        const levels = defaultRoleLevels(data.maxAudience);
        for (const role of KB_SPACE_ROLES) await setLevelTx(tx, spaceId, { role }, levels[role]);
        await writeAudit(tx, { action: 'kb.space_created', objectType: 'kb_space', objectId: spaceId, diff: { code: data.code, maxAudience: data.maxAudience } });
        return { spaceId, created: true };
      }
      if ((await levelTx(tx, existing.spaceId)) < KB_LEVEL_MAX) throw new HdkError('forbidden');
      await updateSpaceTx(tx, existing.spaceId, { maxAudience: data.maxAudience, ...(policy ? { approvalPolicy: policy } : {}), ...(data.position !== undefined ? { position: data.position } : {}) });
      await saveSpaceTextsTx(tx, existing.spaceId, data.names, data.descriptions);
      await writeAudit(tx, {
        action: 'kb.space_updated',
        objectType: 'kb_space',
        objectId: existing.spaceId,
        diff: {
          code: data.code,
          maxAudience: { from: existing.maxAudience, to: data.maxAudience },
          ...(data.approvalPolicy ? { approvalPolicy: data.approvalPolicy } : {}),
          ...(data.position !== undefined ? { position: data.position } : {}),
        },
      });
      return { spaceId: existing.spaceId, created: false };
    });
  } catch (error) {
    if (error instanceof HdkError) throw error;
    // 23514: статьи шире новой аудитории (app.hdk_spaces_audience_guard) или ограничение статьи.
    mapDbError(error, ['23514']);
  }
}

/** Уровень роли в пространстве. Запись роли admin неизменна (и триггер базы). */
export async function setRoleLevel(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parse(roleLevelInput, input);
  requireFresh(ctx);
  if (data.role === 'admin') throw new HdkError('forbidden');
  try {
    await withActor(ctx.actor, async (tx) => {
      const space = await spaceAtTx(tx, data.code, KB_LEVEL_MAX);
      const from = await setLevelTx(tx, space.spaceId, { role: data.role }, data.level);
      await writeAudit(tx, { action: 'kb.level_changed', objectType: 'kb_space', objectId: space.spaceId, diff: { code: data.code, role: data.role, from, to: data.level } });
    });
  } catch (error) {
    if (error instanceof HdkError) throw error;
    mapDbError(error);
  }
}

/** Личный уровень сотрудника: заменяет уровень его роли; null снимает запись. */
export async function setMemberLevel(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parse(memberLevelInput, input);
  requireFresh(ctx);
  try {
    await withActor(ctx.actor, async (tx) => {
      const space = await spaceAtTx(tx, data.code, KB_LEVEL_MAX);
      const from = await setLevelTx(tx, space.spaceId, { userId: data.userId }, data.level);
      await writeAudit(tx, { action: 'kb.member_changed', objectType: 'kb_space', objectId: space.spaceId, diff: { code: data.code, userId: data.userId, from, to: data.level } });
    });
  } catch (error) {
    if (error instanceof HdkError) throw error;
    mapDbError(error);
  }
}

/**
 * Новый раздел или правка: названия на языках, родитель, модуль. Глубину и пространство родителя проверяет база.
 * Название, которое на том же языке уже носит другой раздел того же родителя: конфликт.
 */
export async function saveSection(ctx: StaffContext, input: unknown): Promise<{ sectionId: string; number: number }> {
  requireStaff(ctx);
  const data = parse(saveSectionInput, input);
  try {
    return await withActor(ctx.actor, async (tx) => {
      const space = await spaceAtTx(tx, data.code, KB_LEVEL_MAX);
      // Одно название среди разделов одного родителя (долг 0193, пункт 9): проверка и запись под одной очередью.
      await lockSectionNamesTx(tx, space.spaceId);
      let saved: { sectionId: string; number: number };
      if (data.sectionId) {
        const section = await sectionByIdTx(tx, data.sectionId);
        if (!section || section.spaceId !== space.spaceId) throw new HdkError('not_found');
        if (await siblingNameTakenTx(tx, { spaceId: space.spaceId, parentId: data.parentId, exceptSectionId: section.sectionId, names: { ...(await sectionNamesTx(tx, section.sectionId)), ...data.names } }))
          throw new HdkError('conflict');
        await setSectionParentTx(tx, section, data.parentId);
        if (data.moduleId !== undefined && data.moduleId !== section.moduleId) await setSectionModuleTx(tx, section.sectionId, data.moduleId);
        saved = { sectionId: section.sectionId, number: section.number };
      } else {
        if (await siblingNameTakenTx(tx, { spaceId: space.spaceId, parentId: data.parentId, names: data.names })) throw new HdkError('conflict');
        saved = await insertSectionTx(tx, { spaceId: space.spaceId, parentId: data.parentId, moduleId: data.moduleId ?? null });
      }
      await saveSectionTextsTx(tx, saved.sectionId, data.names);
      if (data.descriptions) await saveSectionDescriptionsTx(tx, saved.sectionId, data.descriptions);
      await writeAudit(tx, {
        action: 'kb.section_saved',
        objectType: 'kb_section',
        objectId: saved.sectionId,
        diff: {
          code: data.code,
          number: saved.number,
          parentId: data.parentId,
          ...(data.moduleId !== undefined ? { moduleId: data.moduleId } : {}),
          ...(data.descriptions ? { descriptions: Object.keys(data.descriptions) } : {}),
          created: !data.sectionId,
        },
      });
      return saved;
    });
  } catch (error) {
    if (error instanceof HdkError) throw error;
    mapDbError(error);
  }
}

/**
 * Раздел выше или ниже среди соседей или под другого родителя (кнопки экрана; перетаскивания нет). Под родителя, где
 * раздел с таким названием уже есть: конфликт.
 */
export async function moveSection(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parse(moveSectionInput, input);
  try {
    await withActor(ctx.actor, async (tx) => {
      const section = await sectionByIdTx(tx, data.sectionId);
      if (!section) throw new HdkError('not_found');
      if ((await levelTx(tx, section.spaceId)) < KB_LEVEL_MAX) throw new HdkError('forbidden');
      let moved: boolean;
      if ('direction' in data) moved = await shiftSectionTx(tx, section, data.direction);
      else {
        // Под новым родителем название раздела должно быть свободно, как при сохранении.
        await lockSectionNamesTx(tx, section.spaceId);
        if (data.parentId !== section.parentId && (await siblingNameTakenTx(tx, { spaceId: section.spaceId, parentId: data.parentId, exceptSectionId: section.sectionId, names: await sectionNamesTx(tx, section.sectionId) })))
          throw new HdkError('conflict');
        moved = await setSectionParentTx(tx, section, data.parentId);
      }
      if (!moved) return;
      await writeAudit(tx, {
        action: 'kb.section_moved',
        objectType: 'kb_section',
        objectId: section.sectionId,
        diff: { number: section.number, ...('direction' in data ? { direction: data.direction } : { from: section.parentId, to: data.parentId }) },
      });
    });
  } catch (error) {
    if (error instanceof HdkError) throw error;
    mapDbError(error);
  }
}

/**
 * Статьи раздела для страницы "Порядок статей" (KB-33, решение 0315): только управляющий пространством (уровень 5), как
 * порядок разделов. Не видно пространство или раздела в нём нет: не найдено, уровень ниже: нет прав.
 */
export async function sectionArticles(ctx: StaffContext, input: unknown): Promise<SectionArticles> {
  requireStaff(ctx);
  const data = parse(sectionArticlesInput, input);
  return withActor(ctx.actor, async (tx) => {
    const space = await spaceAtTx(tx, data.code, KB_LEVEL_MAX);
    const section = (await sectionsTx(tx, space.spaceId)).find((row) => row.number === data.number);
    if (!section) throw new HdkError('not_found');
    const texts = (await spaceTextsTx(tx, [space.spaceId])).get(space.spaceId);
    return {
      space: { code: space.code, names: texts?.names ?? {} },
      section: { sectionId: section.sectionId, number: section.number, names: section.names },
      articles: await sectionArticlesTx(tx, section, data.locale ?? 'ru'),
    };
  });
}

/**
 * Статья выше или ниже в своём разделе (кнопки экрана; перетаскивания нет, как у разделов). Порядок соседей считается в
 * порядке экрана на языке locale. Право проверяет и код (уровень 5), и база (триггер t_hdk_articles_order). Журнал
 * kb.article_moved той же транзакцией, только если статья сдвинулась.
 */
export async function moveArticle(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parse(moveArticleInput, input);
  try {
    await withActor(ctx.actor, async (tx) => {
      const [article] = await tx
        .select({ articleId: kbArticles.articleId, spaceId: kbArticles.spaceId, sectionId: kbArticles.sectionId, status: kbArticles.status, type: kbArticles.type })
        .from(kbArticles)
        .where(eq(kbArticles.number, data.number))
        .limit(1);
      if (!article?.sectionId || article.status !== 'active' || !(READER_TYPES as readonly string[]).includes(article.type)) throw new HdkError('not_found');
      if ((await levelTx(tx, article.spaceId)) < KB_LEVEL_MAX) throw new HdkError('forbidden');
      const sectionId = article.sectionId;
      if (!(await shiftArticleTx(tx, { spaceId: article.spaceId, sectionId }, article.articleId, data.direction, data.locale ?? 'ru'))) return;
      await writeAudit(tx, { action: 'kb.article_moved', objectType: 'article', objectId: article.articleId, diff: { number: data.number, sectionId, direction: data.direction } });
    });
  } catch (error) {
    if (error instanceof HdkError) throw error;
    mapDbError(error);
  }
}

/** Пустой раздел удаляется; со статьями или вложенными разделами: конфликт (внешние ключи базы). */
export async function deleteSection(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parse(sectionInput, input);
  try {
    await withActor(ctx.actor, async (tx) => {
      const section = await sectionByIdTx(tx, data.sectionId);
      if (!section) throw new HdkError('not_found');
      if ((await levelTx(tx, section.spaceId)) < KB_LEVEL_MAX) throw new HdkError('forbidden');
      if (!(await deleteSectionTx(tx, section.sectionId))) throw new HdkError('not_found');
      await writeAudit(tx, { action: 'kb.section_deleted', objectType: 'kb_section', objectId: section.sectionId, diff: { number: section.number } });
    });
  } catch (error) {
    if (error instanceof HdkError) throw error;
    mapDbError(error, ['23503']);
  }
}

export type Distribution = {
  sectionsCreated: number;
  placed: Record<'clients' | 'internal', number>;
  /** Пространства, которые уже были разложены (прежним или одновременным запуском): их команда пропустила. */
  alreadyDistributed: ('clients' | 'internal')[];
};

/**
 * Решения этапа 1 по разделам модулей (KB-35; решение 0188, пункт 6; решение 0191). Миграция 0145 уже разложила
 * статьи по пространствам по аудитории; справочник модулей владелец базы не читает, поэтому разделы модулей и
 * раздел у статей ставит эта функция от имени системы (команда hub kb:distribute). В "Для клиентов" и "Внутреннем"
 * у каждого модуля справочника появляется раздел верхнего уровня с названием модуля на его языках; статья с модулем
 * и без раздела попадает в раздел своего модуля. Номер, адрес, версии, переводы, источники и счётчики не меняются.
 * Каждое пространство раскладывается один раз (решение 0199): отметка hdk_space_distributions ставится в той же
 * транзакции, повторный и одновременный запуск пространство пропускают. Так удалённый управляющим раздел модуля не
 * создаётся снова, а статья, которую автор оставил без раздела, не получает его. Строка журнала с числами, если хоть
 * одно пространство разложено.
 */
export async function distributeToModuleSections(actor: SystemActor): Promise<Distribution> {
  // Справочник читается до транзакции распределения: модуль hdr отдаёт его своей функцией.
  const modules = (await moduleCatalog(actor)).map((row) => ({ moduleId: row.moduleId, names: moduleSectionNames(row.name) }));
  return withActor(actor, async (tx) => {
    let sectionsCreated = 0;
    const placed = { clients: 0, internal: 0 };
    const alreadyDistributed: Distribution['alreadyDistributed'] = [];
    let distributed = false;
    for (const code of ['clients', 'internal'] as const) {
      const space = await spaceByCodeTx(tx, code);
      if (!space) continue;
      // Одновременный запуск ждёт здесь на первичном ключе отметки и после фиксации первого пропускает пространство.
      if (!(await markDistributedTx(tx, space.spaceId))) {
        alreadyDistributed.push(code);
        continue;
      }
      distributed = true;
      const existing = new Set((await sectionsTx(tx, space.spaceId)).filter((s) => s.parentId === null && s.moduleId !== null).map((s) => s.moduleId));
      for (const item of modules) {
        if (existing.has(item.moduleId)) continue;
        const section = await insertSectionTx(tx, { spaceId: space.spaceId, parentId: null, moduleId: item.moduleId });
        await saveSectionTextsTx(tx, section.sectionId, item.names);
        sectionsCreated += 1;
      }
      placed[code] = await placeByModuleTx(tx, space.spaceId);
    }
    if (distributed) await writeAudit(tx, { action: 'kb.spaces_distributed', objectType: 'kb_space', diff: { modules: modules.length, sectionsCreated, placed } });
    return { sectionsCreated, placed, alreadyDistributed };
  });
}

// --- Правило согласования, "открыто AI-сотруднику", срок актуальности (веха K2, задача 3; KB-43, KB-21; решения 5, 15,
// 16 плана K2, решение 0200, п. 2; решение 0211) ---

const policyInput = policyFormSchema.extend({ code });
const aiVisibleInput = z.strictObject({ code, visible: z.boolean() });
const reviewPeriodInput = z.strictObject({ code, days: reviewPeriodSchema });
const settingsInput = z.strictObject({ code, policy: policyFormSchema, aiVisible: z.boolean(), reviewPeriodDays: reviewPeriodSchema });

/** Значение настройки текстом с ключами по порядку: jsonb из базы хранит ключи в своём порядке. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) : item,
  );

type SpaceSetting = { approvalPolicy: ApprovalPolicy } | { aiVisible: boolean } | { reviewPeriodDays: number | null };
const SETTING_ACTIONS = { approvalPolicy: 'kb.policy_changed', aiVisible: 'kb.ai_visibility_changed', reviewPeriodDays: 'kb.review_period_changed' } as const;

/**
 * Настройки пространства в транзакции управляющего: уровень 5, строка заблокирована до конца транзакции, по каждой
 * изменённой настройке своя строка журнала с прежним и новым значением. Значение не изменилось: ни записи, ни журнала.
 */
async function applySettingsTx(tx: Tx, spaceCode: string, settings: SpaceSetting[]): Promise<void> {
  await spaceAtTx(tx, spaceCode, KB_LEVEL_MAX);
  const space = await spaceByCodeTx(tx, spaceCode, { lock: true });
  if (!space) throw new HdkError('not_found');
  for (const setting of settings) {
    const key = Object.keys(setting)[0] as keyof typeof SETTING_ACTIONS;
    const from = space[key];
    const to = (setting as Record<string, unknown>)[key];
    if (canonical(from) === canonical(to)) continue;
    if (!(await setSpaceSettingTx(tx, space.spaceId, setting))) throw new HdkError('forbidden');
    await writeAudit(tx, { action: SETTING_ACTIONS[key], objectType: 'kb_space', objectId: space.spaceId, diff: { code: spaceCode, from, to } });
  }
}

/** Свежий вход, одна транзакция, ошибки базы ответом api. */
async function changeSettings(ctx: StaffContext, spaceCode: string, settings: SpaceSetting[]): Promise<void> {
  requireFresh(ctx);
  try {
    await withActor(ctx.actor, (tx) => applySettingsTx(tx, spaceCode, settings));
  } catch (error) {
    if (error instanceof HdkError) throw error;
    mapDbError(error);
  }
}

/** Правило согласования пространства (KB-43): шаги, самопубликация, роли последнего шага, письма. Журнал kb.policy_changed. */
export async function savePolicy(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const { code: spaceCode, ...form } = parse(policyInput, input);
  await changeSettings(ctx, spaceCode, [{ approvalPolicy: policyFromForm(form) }]);
}

/** "Открыто AI-сотруднику" (решение 0200, п. 2): статьи пространства видит агент через сервер MCP. Журнал kb.ai_visibility_changed. */
export async function setAiVisible(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parse(aiVisibleInput, input);
  await changeSettings(ctx, data.code, [{ aiVisible: data.visible }]);
}

/** Срок актуальности статей пространства (KB-21): 30..730 суток, null без напоминания. Журнал kb.review_period_changed. */
export async function setReviewPeriod(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parse(reviewPeriodInput, input);
  await changeSettings(ctx, data.code, [{ reviewPeriodDays: data.days }]);
}

/**
 * Форма правила пространства: правило, признак AI-сотрудника и срок актуальности одной транзакцией (всё или ничего),
 * строка журнала на каждую изменённую настройку.
 */
export async function saveSpaceSettings(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parse(settingsInput, input);
  await changeSettings(ctx, data.code, [{ approvalPolicy: policyFromForm(data.policy) }, { aiVisible: data.aiVisible }, { reviewPeriodDays: data.reviewPeriodDays }]);
}

// --- EXT1-4d: отдельная справка пространства (KX-2; миграция 0327, решение 0347). Заводит и меняет менеджер
// пространства (уровень 5), только у открытого пространства. Журнал kb.help_site_changed: прежнее и новое значение. ---

export type HelpSiteSettings = { code: string; accent: HelpSiteAccent };

const helpSiteInput = z.strictObject({
  code,
  site: z.strictObject({ code: z.string().regex(HELP_SITE_CODE_PATTERN), accent: z.enum(HELP_SITE_ACCENTS) }).nullable(),
});

/** Справка пространства для экрана настроек; нет справки или не видно: null. */
export async function helpSiteOfSpace(ctx: StaffContext, input: unknown): Promise<HelpSiteSettings | null> {
  requireStaff(ctx);
  const data = parse(z.strictObject({ code }), input);
  return withActor(ctx.actor, async (tx) => {
    const site = await helpSiteOfSpaceCodeTx(tx, data.code);
    return site ? { code: site.code, accent: site.accent } : null;
  });
}

/** Завести, изменить (site) или убрать (null) отдельную справку пространства. Адрес занят: conflict. */
export async function saveHelpSite(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parse(helpSiteInput, input);
  requireFresh(ctx);
  try {
    await withActor(ctx.actor, async (tx) => {
      const space = await spaceAtTx(tx, data.code, KB_LEVEL_MAX);
      if (data.site) {
        // Справка только у открытого пространства, и не у общей Справки: её главная /{язык}/kb.
        if (space.maxAudience !== 'public' || data.code === HELP_SPACE_CODE) throw new HdkError('invalid_input');
        const { siteId, before } = await upsertHelpSiteTx(tx, space.spaceId, data.site);
        await writeAudit(tx, { action: 'kb.help_site_changed', objectType: 'kb_space', objectId: space.spaceId, diff: { site: siteId, from: before, to: data.site } });
        return;
      }
      const removed = await deleteHelpSiteTx(tx, space.spaceId);
      if (removed) await writeAudit(tx, { action: 'kb.help_site_changed', objectType: 'kb_space', objectId: space.spaceId, diff: { site: removed.siteId, from: { code: removed.code }, to: null } });
    });
  } catch (error) {
    if (error instanceof HdkError) throw error;
    // 23505: адрес справки уже у другого пространства.
    mapDbError(error, ['23505']);
  }
}
