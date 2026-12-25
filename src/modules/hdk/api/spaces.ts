import 'server-only';
import { eq } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { type SystemActor, withActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import { FRESH_SIGN_IN_SEC, isFresh, permissionGuard, type StaffContext, writeAudit } from '@/modules/hdc/api';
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
  activeArticlesTx,
  setSpaceArchivedTx,
  shiftArticleTx,
  shiftSectionTx,
  siblingNameTakenTx,
  spaceByCodeTx,
  type SpaceRow,
  spacesTx,
  spaceTextsTx,
  updateSpaceTx,
} from '../core/spaces';
import { deleteHelpSiteTx, type HelpSiteRow, helpSiteOfSpaceCodeTx, helpSitesTx, setSiteDomainTx, upsertHelpSiteTx } from '../core/help-sites';
import { getDomainProbe } from '../domain';
import { normalizeSiteDomain } from '../site-address';
import { getEnv } from '@/env';
import { solutionSlug } from '../slug';
import { HdkError, mapDbError, parseOrThrow } from '../error';
import { policyFormSchema, policyFromForm, reviewPeriodSchema } from '../policy';
import { type ApprovalPolicy, HELP_SITE_ACCENTS, kbArticles } from '../schema';
import {
  APPROVAL_STEPS_MAX,
  defaultApprovalPolicy,
  defaultRoleLevels,
  KB_LEVEL_MAX,
  KB_LEVELS,
  KB_SPACE_ROLES,
  type KbSpaceRole,
  READER_TYPES,
  SPACE_AUDIENCES,
  SPACE_KINDS,
  type SpaceKind,
  SPACE_CODE_PATTERN,
  SPACE_CODES,
  HELP_SITE_CODE_PATTERN,
  SITE_FOOTER_LINKS_MAX,
  SITE_HOME_BLOCKS,
  type SiteDomainStatus,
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
  kind: SpaceKind;
  /** База в архиве (план HDK3, Ж2): видят только администратор портала и управляющий. */
  archivedOn: Date | null;
};

export type SpaceDetail = SpaceSummary & {
  /** finalRoles, notifyEmail: ключи правила с K2 (миграция 0161); пусто и false, если не заданы. */
  approvalPolicy: { steps: number; selfPublish: boolean; finalRoles: KbSpaceRole[]; notifyEmail: boolean };
  /** Веха K2, задача 3 (миграция 0162): открыто AI-сотруднику; срок актуальности в сутках, null: без напоминания. */
  aiVisible: boolean;
  reviewPeriodDays: number | null;
  /** Действующих статей: вопрос перед архивом базы. */
  activeArticles: number;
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

function requireStaff(ctx: StaffContext): void {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
}

/** Новую базу заводит администратор портала. */
export const canCreateSpace = (ctx: StaffContext): boolean => ctx.actor.type === 'staff' && ctx.actor.staffRole === 'admin';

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
    // Вид задаётся при создании и больше не меняется: статьи методов собраны из спецификации (план HDK3, часть В).
    kind: z.enum(SPACE_KINDS).optional(),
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
const MOVE_POSITION_MAX = 10_000;
/** Место в списке с 1; число больше длины списка значит последнее место (план HDK3, Ж3; HDK2 У21). */
const position = z.int().min(1).max(MOVE_POSITION_MAX);
const moveSectionInput = z.union([
  z.strictObject({ sectionId: z.uuid(), direction: z.enum(['up', 'down']) }),
  z.strictObject({ sectionId: z.uuid(), position }),
  z.strictObject({ sectionId: z.uuid(), parentId: z.uuid().nullable() }),
]);
const sectionInput = z.strictObject({ sectionId: z.uuid() });
const sectionArticlesInput = z.strictObject({ code, number: z.int().positive(), locale: z.enum(LOCALES).optional() });
const moveArticleInput = z.union([
  z.strictObject({ number: z.int().positive(), direction: z.enum(['up', 'down']), locale: z.enum(LOCALES).optional() }),
  z.strictObject({ number: z.int().positive(), position, locale: z.enum(LOCALES).optional() }),
]);

/** Пространство по коду с уровнем актора; не видно: не найдено. Нужен уровень min, иначе нет прав. */
async function spaceAtTx(tx: Tx, spaceCode: string, min: number): Promise<SpaceRow> {
  const space = await spaceByCodeTx(tx, spaceCode);
  if (!space) throw new HdkError('not_found');
  if ((await levelTx(tx, space.spaceId)) < min) throw new HdkError('forbidden');
  return space;
}

/**
 * Общая таблица mapDbError (план HDK2, К15), но повтор ключа у пространств и разделов это неверный ввод (код или адрес
 * занят); точка входа, где ограничение значит конфликт, передаёт свой код в conflictOn.
 */
function mapSpaceDbError(error: unknown, conflictOn: string[] = []): never {
  mapDbError(error, { '23505': 'invalid_input', ...Object.fromEntries(conflictOn.map((code) => [code, 'conflict' as const])) });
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
  return { spaceId: space.spaceId, code: space.code, maxAudience: space.maxAudience, isDefault: space.isDefault, position: space.position, level, names: spaceNames, kind: space.kind, archivedOn: space.archivedOn };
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
  const data = parseOrThrow(z.strictObject({ code }), input);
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
      activeArticles: await activeArticlesTx(tx, space.spaceId),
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

const adminGuard = permissionGuard(HdkError);
const archiveInput = z.strictObject({ code, archived: z.boolean() });

/**
 * Архив базы и возврат (план HDK3, Ж2; решение 0677): администратор портала со свежим входом. Базу перестают видеть клиент,
 * посетитель, AI-сотрудник и сотрудники ниже управляющего; статьи и история остаются. База по умолчанию не архивируется.
 * Повтор того же действия ничего не меняет. Кеш открытых страниц сбрасывает триггер базы той же транзакцией.
 */
export async function setSpaceArchived(ctx: StaffContext, input: unknown): Promise<void> {
  const actor = adminGuard(ctx, 'settings.manage', { fresh: true });
  const data = parseOrThrow(archiveInput, input);
  await withActor(actor, async (tx) => {
    const space = await spaceByCodeTx(tx, data.code, { lock: true });
    if (!space) throw new HdkError('not_found');
    if (space.isDefault) throw new HdkError('invalid_input');
    if ((space.archivedOn !== null) === data.archived) return;
    await setSpaceArchivedTx(tx, space.spaceId, data.archived);
    await writeAudit(tx, { action: data.archived ? 'kb.space_archived' : 'kb.space_restored', objectType: 'kb_space', objectId: space.spaceId, diff: { code: space.code, articles: await activeArticlesTx(tx, space.spaceId) } });
  });
}

/**
 * Новое пространство (администратор портала) или правка существующего (управляющий): названия, аудитория, правило
 * согласования, порядок. Сузить аудиторию, пока в пространстве есть статьи шире, нельзя (триггер базы): конфликт.
 */
export async function saveSpace(ctx: StaffContext, input: unknown): Promise<{ spaceId: string; created: boolean }> {
  requireStaff(ctx);
  const data = parseOrThrow(saveSpaceInput, input);
  requireFresh(ctx);
  try {
    return await withActor(ctx.actor, async (tx) => {
      const existing = await spaceByCodeTx(tx, data.code);
      const policy = data.approvalPolicy ? mergePolicy(existing?.approvalPolicy ?? null, data.approvalPolicy) : undefined;
      if (!existing) {
        if (!canCreateSpace(ctx)) throw new HdkError('forbidden');
        const spaceId = await insertSpaceTx(tx, {
          code: data.code,
          maxAudience: data.maxAudience,
          approvalPolicy: policy ?? defaultApprovalPolicy(data.maxAudience),
          position: data.position ?? (await nextSpacePositionTx(tx)),
          kind: data.kind ?? 'help',
        });
        await saveSpaceTextsTx(tx, spaceId, data.names, data.descriptions);
        // Уровни ролей как у пространства по умолчанию с той же аудиторией (ТЗ 18.5, решение 0211).
        const levels = defaultRoleLevels(data.maxAudience);
        for (const role of KB_SPACE_ROLES) await setLevelTx(tx, spaceId, { role }, levels[role]);
        await writeAudit(tx, { action: 'kb.space_created', objectType: 'kb_space', objectId: spaceId, diff: { code: data.code, maxAudience: data.maxAudience, kind: data.kind ?? 'help' } });
        return { spaceId, created: true };
      }
      if ((await levelTx(tx, existing.spaceId)) < KB_LEVEL_MAX) throw new HdkError('forbidden');
      // Пространство открывается для всех без правила из формы: самопубликация уступает правилу Справки (Б12).
      const widened = !policy && data.maxAudience === 'public' && existing.maxAudience !== 'public' && existing.approvalPolicy.self_publish;
      const nextPolicy = policy ?? (widened ? defaultApprovalPolicy('public') : undefined);
      // Правило меняется одним путём с формой правила: kb.policy_changed с прежним и новым значением (план HDK2, К26).
      // До смены аудитории: открытое пространство уже со строгим правилом.
      if (nextPolicy) await applySettingsTx(tx, data.code, [{ approvalPolicy: nextPolicy }]);
      await updateSpaceTx(tx, existing.spaceId, { maxAudience: data.maxAudience, ...(data.position !== undefined ? { position: data.position } : {}) });
      await saveSpaceTextsTx(tx, existing.spaceId, data.names, data.descriptions);
      await writeAudit(tx, {
        action: 'kb.space_updated',
        objectType: 'kb_space',
        objectId: existing.spaceId,
        diff: {
          code: data.code,
          maxAudience: { from: existing.maxAudience, to: data.maxAudience },
          ...(data.position !== undefined ? { position: data.position } : {}),
        },
      });
      return { spaceId: existing.spaceId, created: false };
    });
  } catch (error) {
    if (error instanceof HdkError) throw error;
    // 23514: статьи шире новой аудитории (app.hdk_spaces_audience_guard) или ограничение статьи.
    mapSpaceDbError(error, ['23514']);
  }
}

/**
 * Свой домен сайта базы (план HDK3, Д3): управляющий базой со свежим входом. Новый домен ждёт запись DNS, null снимает
 * домен. Занятый другой базой: conflict; не поддомен, адрес портала или база без сайта: invalid_input.
 */
export async function saveSiteDomain(ctx: StaffContext, input: unknown): Promise<{ domain: string | null; status: SiteDomainStatus | null }> {
  requireStaff(ctx);
  const data = parseOrThrow(z.strictObject({ code, domain: z.string().max(300).nullable() }), input);
  requireFresh(ctx);
  const domain = data.domain === null ? null : normalizeSiteDomain(data.domain, getEnv().HUB_DOMAIN);
  if (data.domain !== null && !domain) throw new HdkError('invalid_input');
  try {
    return await withActor(ctx.actor, async (tx) => {
      const space = await spaceAtTx(tx, data.code, KB_LEVEL_MAX);
      const site = await helpSiteOfSpaceCodeTx(tx, data.code);
      if (!site) throw new HdkError('invalid_input');
      if (site.domain === domain) return { domain, status: site.domainStatus };
      const status = domain ? 'dns' : null;
      await setSiteDomainTx(tx, site.siteId, { domain, status, checked: false });
      await writeAudit(tx, { action: 'kb.site_domain_changed', objectType: 'kb_space', objectId: space.spaceId, diff: { code: data.code, from: site.domain, to: domain } });
      return { domain, status };
    });
  } catch (error) {
    if (error instanceof HdkError) throw error;
    mapSpaceDbError(error, ['23505']);
  }
}

/** Кнопка "Проверить": портал открывает сайт по домену и записывает состояние. Уровень 5. */
export async function checkSiteDomain(ctx: StaffContext, input: unknown): Promise<SiteDomainStatus> {
  requireStaff(ctx);
  const data = parseOrThrow(z.strictObject({ code }), input);
  const read = (tx: Tx) => spaceAtTx(tx, data.code, KB_LEVEL_MAX).then((space) => helpSiteOfSpaceCodeTx(tx, data.code).then((site) => ({ space, site })));
  const before = await withActor(ctx.actor, read);
  const domain = before.site?.domain;
  if (!domain) throw new HdkError('invalid_input');
  // Запрос в сеть вне транзакции: соединение с базой на это время не держится.
  const status = await getDomainProbe().check(domain, before.site!.code, getEnv().HUB_URL);
  await withActor(ctx.actor, async (tx) => {
    const { space, site } = await read(tx);
    // Пока шла проверка, домен сменили: её итог относится к прежнему.
    if (!site || site.domain !== domain) throw new HdkError('conflict');
    await setSiteDomainTx(tx, site.siteId, { domain, status, checked: true });
    if (site.domainStatus !== status) await writeAudit(tx, { action: 'kb.site_domain_checked', objectType: 'kb_space', objectId: space.spaceId, diff: { code: data.code, domain, from: site.domainStatus, to: status } });
  });
  return status;
}

const newBaseInput = z.strictObject({
  names,
  audience: z.enum(SPACE_AUDIENCES),
  kind: z.enum(SPACE_KINDS),
  /** Свой адрес латиницей; не задан: собирается из названия. */
  address: z.string().regex(HELP_SITE_CODE_PATTERN).optional(),
});

/**
 * Новая база по четырём ответам мастера (план HDK3, Д1): название, кто читает, что внутри, адрес. Код пространства,
 * уровни ролей и правило согласования ставятся как у новой базы этой аудитории, открытая база сразу получает свой адрес
 * сайта. Занятое название получает номер, занятый свой адрес: conflict.
 */
export async function createKnowledgeBase(ctx: StaffContext, input: unknown): Promise<{ code: string }> {
  requireStaff(ctx);
  const data = parseOrThrow(newBaseInput, input);
  requireFresh(ctx);
  const taken = await withActor(ctx.actor, async (tx) => new Set([...(await spacesTx(tx)).map((space) => space.code), ...(await helpSitesTx(tx)).map((site) => site.code.replaceAll('-', '_'))]));
  // Адрес сайта короче кода базы: одно слово годится обоим (2-26 знаков и место под номер).
  const base = (data.address ?? (solutionSlug(data.names.ru).replace(/^[^a-z]+/, '').slice(0, 26).replace(/-+$/, '') || 'base')).replaceAll('-', '_');
  const free = (candidate: string) => candidate.length > 1 && !taken.has(candidate) && HELP_SITE_CODE_PATTERN.test(candidate.replaceAll('_', '-'));
  if (data.address && !free(base)) throw new HdkError('conflict');
  const spaceCode = free(base) ? base : Array.from({ length: 98 }, (_, index) => `${base}_${index + 2}`).find(free);
  if (!spaceCode) throw new HdkError('conflict');
  await saveSpace(ctx, { code: spaceCode, names: data.names, maxAudience: data.audience, kind: data.kind });
  if (data.audience === 'public') await saveHelpSite(ctx, { code: spaceCode, site: { code: spaceCode.replaceAll('_', '-'), accent: 'brand' } });
  return { code: spaceCode };
}

/** Уровень роли в пространстве. Запись роли admin неизменна (и триггер базы). */
export async function setRoleLevel(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parseOrThrow(roleLevelInput, input);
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
    mapSpaceDbError(error);
  }
}

/** Личный уровень сотрудника: заменяет уровень его роли; null снимает запись. */
export async function setMemberLevel(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parseOrThrow(memberLevelInput, input);
  requireFresh(ctx);
  try {
    await withActor(ctx.actor, async (tx) => {
      const space = await spaceAtTx(tx, data.code, KB_LEVEL_MAX);
      const from = await setLevelTx(tx, space.spaceId, { userId: data.userId }, data.level);
      await writeAudit(tx, { action: 'kb.member_changed', objectType: 'kb_space', objectId: space.spaceId, diff: { code: data.code, userId: data.userId, from, to: data.level } });
    });
  } catch (error) {
    if (error instanceof HdkError) throw error;
    mapSpaceDbError(error);
  }
}

/**
 * Новый раздел или правка: названия на языках, родитель, модуль. Глубину и пространство родителя проверяет база.
 * Название, которое на том же языке уже носит другой раздел того же родителя: конфликт.
 */
export async function saveSection(ctx: StaffContext, input: unknown): Promise<{ sectionId: string; number: number }> {
  requireStaff(ctx);
  const data = parseOrThrow(saveSectionInput, input);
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
    mapSpaceDbError(error);
  }
}

/**
 * Раздел выше или ниже среди соседей или под другого родителя (кнопки экрана; перетаскивания нет). Под родителя, где
 * раздел с таким названием уже есть: конфликт.
 */
export async function moveSection(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parseOrThrow(moveSectionInput, input);
  try {
    await withActor(ctx.actor, async (tx) => {
      const section = await sectionByIdTx(tx, data.sectionId);
      if (!section) throw new HdkError('not_found');
      if ((await levelTx(tx, section.spaceId)) < KB_LEVEL_MAX) throw new HdkError('forbidden');
      let moved: number | boolean | null;
      if (!('parentId' in data)) moved = await shiftSectionTx(tx, section, 'direction' in data ? data.direction : data.position);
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
        diff: { number: section.number, ...('direction' in data ? { direction: data.direction } : 'position' in data ? { position: Number(moved) } : { from: section.parentId, to: data.parentId }) },
      });
    });
  } catch (error) {
    if (error instanceof HdkError) throw error;
    mapSpaceDbError(error);
  }
}

/**
 * Статьи раздела для страницы "Порядок статей" (KB-33, решение 0315): только управляющий пространством (уровень 5), как
 * порядок разделов. Не видно пространство или раздела в нём нет: не найдено, уровень ниже: нет прав.
 */
export async function sectionArticles(ctx: StaffContext, input: unknown): Promise<SectionArticles> {
  requireStaff(ctx);
  const data = parseOrThrow(sectionArticlesInput, input);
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
  const data = parseOrThrow(moveArticleInput, input);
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
      const place = await shiftArticleTx(tx, { spaceId: article.spaceId, sectionId }, article.articleId, 'direction' in data ? data.direction : data.position, data.locale ?? 'ru');
      if (place === null) return;
      await writeAudit(tx, { action: 'kb.article_moved', objectType: 'article', objectId: article.articleId, diff: { number: data.number, sectionId, ...('direction' in data ? { direction: data.direction } : { position: place }) } });
    });
  } catch (error) {
    if (error instanceof HdkError) throw error;
    mapSpaceDbError(error);
  }
}

/** Пустой раздел удаляется; со статьями или вложенными разделами: конфликт (внешние ключи базы). */
export async function deleteSection(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parseOrThrow(sectionInput, input);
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
    mapSpaceDbError(error, ['23503']);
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
    mapSpaceDbError(error);
  }
}




/**
 * Форма правила пространства: правило, признак AI-сотрудника и срок актуальности одной транзакцией (всё или ничего),
 * строка журнала на каждую изменённую настройку.
 */
export async function saveSpaceSettings(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parseOrThrow(settingsInput, input);
  await changeSettings(ctx, data.code, [{ approvalPolicy: policyFromForm(data.policy) }, { aiVisible: data.aiVisible }, { reviewPeriodDays: data.reviewPeriodDays }]);
}

// --- EXT1-4d: отдельная справка пространства (KX-2; миграция 0327, решение 0347). Заводит и меняет менеджер
// пространства (уровень 5), только у открытого пространства. Журнал kb.help_site_changed: прежнее и новое значение. ---

export type HelpSiteSettings = Pick<HelpSiteRow, 'code' | 'accent' | 'domain' | 'domainStatus' | 'domainCheckedOn' | 'homeBlocks' | 'footerLinks'>;

const footerLink = z.strictObject({ label: z.string().trim().min(1).max(60), url: z.url({ protocol: /^https$/ }).max(500) });

const helpSiteInput = z.strictObject({
  code,
  site: z.strictObject({ code: z.string().regex(HELP_SITE_CODE_PATTERN), accent: z.enum(HELP_SITE_ACCENTS),
    // Оформление (план HDK3, Д2): не передано, остаётся прежним. Значения только из списка, адреса только https.
    homeBlocks: z.array(z.enum(SITE_HOME_BLOCKS)).max(SITE_HOME_BLOCKS.length).refine((list) => new Set(list).size === list.length).optional(),
    footerLinks: z.array(footerLink).max(SITE_FOOTER_LINKS_MAX).optional(),
  }).nullable(),
});

/** Справка пространства для экрана настроек; нет справки или не видно: null. */
export async function helpSiteOfSpace(ctx: StaffContext, input: unknown): Promise<HelpSiteSettings | null> {
  requireStaff(ctx);
  const data = parseOrThrow(z.strictObject({ code }), input);
  return withActor(ctx.actor, async (tx) => {
    const site = await helpSiteOfSpaceCodeTx(tx, data.code);
    if (!site) return null;
    const { code: siteCode, accent, domain, domainStatus, domainCheckedOn, homeBlocks, footerLinks } = site;
    return { code: siteCode, accent, domain, domainStatus, domainCheckedOn, homeBlocks, footerLinks };
  });
}

/** Завести, изменить (site) или убрать (null) отдельную справку пространства. Адрес занят: conflict. */
export async function saveHelpSite(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parseOrThrow(helpSiteInput, input);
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
    mapSpaceDbError(error, ['23505']);
  }
}
