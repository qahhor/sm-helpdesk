import 'server-only';
import { adminGuards, type StaffContext } from '@/modules/hdc/api';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { cache } from 'react';
import type { Tx } from '@/db/client';
import { type Actor, type SystemActor, withActor } from '@/db/with-actor';
import { findPlaybookTx, listPlaybooksTx, type Playbook, PLAYBOOK_KEEPERS, savePlaybookTx } from './core/playbooks';
import { type KnownTag, tagsSinceTx, createTagTx, deleteTagTx, listTagsTx, type Tag, updateTagTx } from './core/tags';
import { listAllTemplatesTx, listTemplatesTx, readTemplateTx, type ReplyTemplate, saveTemplateTx, templateWhere } from './core/templates';
import { inModuleOrder, lockModulesTx, nextOrderTx } from './core/modules';
import { type ClientCategory, loadSlaConfigTx, saveCalendarTx, saveHolidaysTx, saveSlaCategoryTx, saveSlaPoliciesTx, saveSlaPolicyTx, type SlaConfig, type SlaPolicy, type SlaTarget } from './core/sla-config';
import { HdrError } from './error';
import { wrongVariable } from './util';
import { calendarInput, holidaysInput, playbookInput, slaCategoryInput, slaPoliciesInput, slaPolicyInput, tagCreateInput, tagDeleteInput, tagNameInput, tagUpdateInput, templateIdInput, templateInput, templateQueryInput } from './input';
import { productModules, replyTemplates, tags } from './schema';

// Модуль hdr (справочники), слой api: то, что могут вызывать страницы и другие модули.
// Справочник модулей Smartup читают все акторы (раздел 10.5).

export type ModuleOption = { moduleId: string; code: string; name: string };

export async function activeModuleIdsTx(tx: Tx, ids: string[]) {
  if (!ids.length) return [];
  const rows = await tx.select({ id: productModules.moduleId }).from(productModules)
    .where(and(eq(productModules.state, 'active'), inArray(productModules.moduleId, ids)));
  return rows.map((row) => row.id);
}

/** Действует ли модуль справочника. Отключённый и несуществующий: ложь. */
export async function isActiveModule(actor: Actor, moduleId: string): Promise<boolean> {
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ moduleId: productModules.moduleId })
      .from(productModules)
      .where(and(eq(productModules.moduleId, moduleId), eq(productModules.state, 'active')))
      .limit(1),
  );
  return rows.length > 0;
}

/** Действующие модули с названием на языке страницы (русское, если перевода нет), в порядке справочника. */
export async function listActiveModules(actor: Actor, locale: string): Promise<ModuleOption[]> {
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ moduleId: productModules.moduleId, code: productModules.code, name: productModules.name })
      .from(productModules)
      .where(eq(productModules.state, 'active'))
      .orderBy(...inModuleOrder),
  );
  return rows.map((row) => ({ moduleId: row.moduleId, code: row.code, name: row.name[locale] ?? row.name.ru }));
}

export type ModuleChoice = ModuleOption & { passive: boolean };

/**
 * Модули для поля выбора у записи справочника: действующие и те скрытые, на которые запись уже ссылается (passive:
 * true). Иначе поле выбора не находит скрытый модуль, показывает "Все модули", и сохранение молча снимает модуль
 * (план HDR1, Б1). Порядок справочника, название на языке страницы.
 */
export async function listModuleOptions(actor: Actor, locale: string, keepIds: readonly (string | null)[]): Promise<ModuleChoice[]> {
  const keep = [...new Set(keepIds.filter((id): id is string => typeof id === 'string'))];
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ moduleId: productModules.moduleId, code: productModules.code, name: productModules.name, state: productModules.state })
      .from(productModules)
      .where(keep.length > 0 ? or(eq(productModules.state, 'active'), inArray(productModules.moduleId, keep)) : eq(productModules.state, 'active'))
      .orderBy(...inModuleOrder),
  );
  return rows.map((row) => ({ moduleId: row.moduleId, code: row.code, name: row.name[locale] ?? row.name.ru, passive: row.state !== 'active' }));
}

export type ModuleCatalogRow = { moduleId: string; code: string; parentCode: string | null; name: Record<string, string>; screens: { code: string; name: Record<string, string> }[]; state: 'active' | 'passive' };

/** Весь справочник модулей, со скрытыми: команда начальных данных сверяет с ним файл (hub seed:pilot). */
export async function moduleCatalog(actor: Actor): Promise<ModuleCatalogRow[]> {
  const rows = await withActor(actor, (tx) => tx.select().from(productModules).orderBy(...inModuleOrder));
  const codeOf = new Map(rows.map((row) => [row.moduleId, row.code]));
  return rows.map((row) => ({
    moduleId: row.moduleId,
    code: row.code,
    parentCode: row.parentId ? (codeOf.get(row.parentId) ?? null) : null,
    name: row.name as Record<string, string>,
    screens: row.screens as ModuleCatalogRow['screens'],
    state: row.state,
  }));
}

/** Коды модулей по идентификаторам в транзакции вызывающего: тело исходящего вебхука несёт код, а не название. */
export async function moduleCodesTx(tx: Tx, moduleIds: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(moduleIds)];
  if (ids.length === 0) return new Map();
  const rows = await tx.select({ moduleId: productModules.moduleId, code: productModules.code }).from(productModules).where(inArray(productModules.moduleId, ids));
  return new Map(rows.map((row) => [row.moduleId, row.code]));
}

/** Идентификаторы модулей по кодам в транзакции вызывающего: фильтр инструмента сервера MCP по коду модуля (веха M8b). */
export async function moduleIdsByCodesTx(tx: Tx, codes: readonly string[]): Promise<Map<string, string>> {
  const list = [...new Set(codes)];
  if (list.length === 0) return new Map();
  const rows = await tx.select({ moduleId: productModules.moduleId, code: productModules.code }).from(productModules).where(inArray(productModules.code, list));
  return new Map(rows.map((row) => [row.code, row.moduleId]));
}

// --- Карта модулей из сканирования кода (веха M8c, задача 4; FR-CODE-13; план M8c, решение 14) ---

export type ModuleProposal = { code: string; name: Record<string, string>; screens: { code: string; name: Record<string, string> }[] };

/** Экраны модулей справочника по кодам в транзакции вызывающего: сравнение с заметками о модулях. */
export async function moduleScreensByCodesTx(tx: Tx, codes: readonly string[]): Promise<Map<string, { code: string; name: Record<string, string | undefined> }[]>> {
  const list = [...new Set(codes)];
  if (list.length === 0) return new Map();
  const rows = await tx.select({ code: productModules.code, screens: productModules.screens }).from(productModules).where(inArray(productModules.code, list));
  return new Map(rows.map((row) => [row.code, row.screens]));
}

/**
 * Предложение из карты модулей в справочник, в транзакции администратора (политика записи справочника): новый модуль
 * с названием из отчёта или новый список экранов у существующего. Название существующего модуля не меняется.
 */
export async function applyModuleProposalTx(tx: Tx, proposal: ModuleProposal): Promise<'created' | 'updated' | 'same'> {
  if (!('ru' in proposal.name) || !proposal.name.ru) throw new HdrError('invalid_input');
  await lockModulesTx(tx);
  const [found] = await tx.select({ moduleId: productModules.moduleId, screens: productModules.screens }).from(productModules).where(eq(productModules.code, proposal.code)).limit(1);
  const screens = proposal.screens.map((screen) => ({ code: screen.code, name: { ...screen.name, ru: screen.name.ru ?? screen.code } }));
  if (!found) {
    await tx.insert(productModules).values({ code: proposal.code, name: { ...proposal.name, ru: proposal.name.ru }, screens, orderNo: await nextOrderTx(tx) });
    return 'created';
  }
  if (JSON.stringify(found.screens) === JSON.stringify(screens)) return 'same';
  await tx.update(productModules).set({ screens }).where(eq(productModules.moduleId, found.moduleId));
  return 'updated';
}

// --- Сроки SLA и рабочий календарь (план M3, задача 2) ---

export { CLIENT_CATEGORIES, type ClientCategory, readSlaConfig, type Priority, type SlaCalendar, type SlaCategoryTargets, type SlaConfig, type SlaPolicy, slaPolicyFor, type SlaTarget } from './core/sla-config';
export { HdrError, isHdrError } from './error';

/** Сроки и календарь. Читает любой актор (раздел 10.5). */
export function loadSlaConfig(actor: Actor): Promise<SlaConfig> {
  return loadSlaConfigTx(actor);
}

/**
 * Сроки и календарь один раз за запрос страницы (аудит удобства 06.12.2026, П9; решение 0319): cache() React в
 * пределах одного запроса, как у сессии (решение 0014). Это настройки поддержки, а не данные клиента. Только для
 * страниц, которые настройки читают: экран настроек и его действия берут loadSlaConfig, чтобы после сохранения в том
 * же запросе не показать прежние значения.
 */
export const loadSlaConfigForRequest = cache(loadSlaConfig);

/** Проверка администратора общая для всех модулей (решение 0656). */
const { requireAdmin, requireFreshAdmin } = adminGuards(HdrError);

/** Разбор ввода схемой: ошибка invalid_input называет поля верхнего уровня, не прошедшие схему. */
function parse<T>(
  schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false; error: { issues: readonly { path: readonly PropertyKey[] }[] } } },
  input: unknown,
): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdrError('invalid_input', [...new Set(parsed.error.issues.map((issue) => issue.path[0]).filter((key): key is string => typeof key === 'string'))]);
  return parsed.data;
}

/** Сроки приоритета из схемы в вид таблицы: решение либо в минутах, либо в рабочих днях. */
const toPolicy = (data: { firstResponseMinutes: number; resolutionMinutes?: number; resolutionDays?: number; clock: 'business' | '24x7' }): SlaPolicy => ({
  firstResponseMinutes: data.firstResponseMinutes,
  resolutionMinutes: data.resolutionMinutes ?? null,
  resolutionDays: data.resolutionDays ?? null,
  clock: data.clock,
});

/** Сроки одного приоритета (FR-SLA-01). Новые значения действуют на новые расчёты (решение 0032). */
export async function saveSlaPolicy(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const data = parse(slaPolicyInput, input);
  await saveSlaPolicyTx(ctx.actor, data.priority, toPolicy(data));
}

/** Разбор сроков четырёх приоритетов без записи: для проверки порядка сроков и предпросмотра в модуле hdt. */
export function parseSlaPolicies(input: unknown): Record<'p1' | 'p2' | 'p3' | 'p4', SlaPolicy> {
  const data = parse(slaPoliciesInput, input);
  return { p1: toPolicy(data.p1), p2: toPolicy(data.p2), p3: toPolicy(data.p3), p4: toPolicy(data.p4) };
}

/** Сроки четырёх приоритетов одной формой (план UX3, решение 0316): журнал только по изменённым. */
export async function saveSlaPolicies(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  await saveSlaPoliciesTx(ctx.actor, parseSlaPolicies(input));
}

/**
 * Сроки одной категории клиента (план SQ1, решение 0424): у приоритета срок или null (общий срок). Администратор со
 * свежим входом, журнал по каждому изменённому приоритету.
 */
export async function saveSlaCategory(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const { category, targets } = parseSlaCategory(input);
  await saveSlaCategoryTx(ctx.actor, category, targets);
}

/** Разбор сроков категории без записи: порядок сроков проверяет модуль hdt. */
export function parseSlaCategory(input: unknown): { category: ClientCategory; targets: Record<'p1' | 'p2' | 'p3' | 'p4', SlaTarget | null> } {
  const data = parse(slaCategoryInput, input);
  const target = (value: (typeof data)['p1']): SlaTarget | null =>
    value === null ? null : { firstResponseMinutes: value.firstResponseMinutes, resolutionMinutes: value.resolutionMinutes ?? null, resolutionDays: value.resolutionDays ?? null };
  return { category: data.category, targets: { p1: target(data.p1), p2: target(data.p2), p3: target(data.p3), p4: target(data.p4) } };
}

/** Часовой пояс и график недели. */
export async function saveCalendar(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const data = parse(calendarInput, input);
  await saveCalendarTx(ctx.actor, data);
}

/** Праздники, особые дни и названия одного года (FR-SLA-12; решение 0316). */
export async function saveHolidays(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const data = parse(holidaysInput, input);
  await saveHolidaysTx(ctx.actor, data.year, data.dates, data.special, data.names);
}

// --- Памятки первой линии (план M3, задача 9) ---

export { type Playbook, PLAYBOOK_KEEPERS } from './core/playbooks';
export { DAY_NAME_MAX, parseHolidays, type ParsedHolidays, playbookItems } from './util';

/** Памятка "что проверить до передачи" для модуля и типа обращения, иначе общая для типа (FR-LINE-10). */
export function getPlaybook(actor: Actor, input: { moduleId: string | null; type: string }): Promise<Playbook | null> {
  const data = parse(playbookInput.pick({ moduleId: true, type: true }), input);
  return findPlaybookTx(actor, data.moduleId, data.type);
}

export function listPlaybooks(ctx: StaffContext): Promise<Playbook[]> {
  return listPlaybooksTx(ctx.actor);
}

/** Все памятки для переноса в регламенты (веха K4, задача 11; hub kb:playbooks-transfer): только система. */
export function playbooksForTransfer(actor: SystemActor): Promise<Playbook[]> {
  if (actor.type !== 'system') throw new HdrError('forbidden');
  return listPlaybooksTx(actor);
}

/** Сохранить памятку: вторая линия, care и admin (10.5). */
export async function savePlaybook(ctx: StaffContext, input: unknown): Promise<void> {
  if (!(PLAYBOOK_KEEPERS as readonly string[]).includes(ctx.actor.staffRole)) throw new HdrError('forbidden');
  const data = parse(playbookInput, input);
  await savePlaybookTx(ctx.actor, data.moduleId, data.type, data.body);
}

// --- Шаблоны ответов (план M3, задача 10) ---

export type { ReplyTemplate } from './core/templates';
// Для модуля правил: шаблон ответа по идентификатору в транзакции срабатывания.
export { templatesByIdTx } from './core/templates';
export { canKeepPlaybooks, filterTemplates, renderTemplate, searchTemplates, slashQuery } from './util';

/** Включённые шаблоны для поля ответа (FR-AG-06): общие и шаблоны модуля обращения. Читают сотрудники. */
export function listTemplates(ctx: StaffContext, input: unknown): Promise<ReplyTemplate[]> {
  const data = parse(templateQueryInput, input);
  return listTemplatesTx(ctx.actor, { q: data.q || undefined, moduleId: data.moduleId ?? null });
}

/**
 * Справочники поля ответа одним запросом под правами сотрудника. У каждого свой порядок и отбор. Модули: действующие и
 * модуль самого обращения, даже скрытый (passive), иначе карточка показала бы "Не указан" (план HDR2, 0.2).
 */
export async function replyOptions(ctx: StaffContext, input: unknown, locale: string) {
  if (ctx.actor.type !== 'staff') throw new HdrError('forbidden');
  const filter = parse(templateQueryInput, input);
  const result = await withActor(ctx.actor, tx =>
    tx.execute<{ modules: ModuleChoice[]; templates: ReplyTemplate[]; tags: KnownTag[] }>(sql`
      select
        (select coalesce(json_agg(json_build_object(
            'moduleId', module_id, 'code', code, 'name', coalesce(name ->> ${locale}::text, name ->> 'ru'), 'passive', state <> 'active'
          ) order by order_no, code), '[]'::json) from ${productModules} where state = 'active' or module_id = ${filter.moduleId ?? null}::uuid) as modules,
        (select coalesce(json_agg(json_build_object(
            'templateId', template_id, 'shortcut', shortcut, 'title', title, 'body', body,
            'moduleId', module_id, 'isEnabled', is_enabled
          ) order by shortcut), '[]'::json) from ${replyTemplates} where ${templateWhere(filter)}) as templates,
        (select coalesce(json_agg(json_build_object(
            'tagId', tag_id, 'name', name, 'color', color, 'description', description
          ) order by lower(name), tag_id), '[]'::json) from ${tags}) as tags`),
  );
  return result.rows[0]!;
}

/** Все шаблоны для экрана настроек: только администратор. */
export function listAllTemplates(ctx: StaffContext): Promise<ReplyTemplate[]> {
  requireAdmin(ctx);
  return listAllTemplatesTx(ctx.actor);
}

/** Шаблон для страницы правки: только администратор, нет шаблона: null (план HDR1, Е). */
export async function readTemplate(ctx: StaffContext, templateId: string): Promise<ReplyTemplate | null> {
  requireAdmin(ctx);
  return readTemplateTx(ctx.actor, parse(templateIdInput, { templateId }).templateId);
}

/** Новый шаблон или правка: только администратор (10.5). */
export async function saveTemplate(ctx: StaffContext, input: unknown): Promise<void> {
  // Текст шаблона уходит клиентам от имени поддержки: меняет его только свежий вход (итоговая проверка W0, I5).
  requireFreshAdmin(ctx);
  const data = parse(templateInput, input);
  // Неизвестная переменная ушла бы клиенту текстом в скобках (план HDR2, 1.4).
  for (const [lang, text] of Object.entries(data.body)) {
    const wrong = wrongVariable(text ?? '');
    if (wrong) throw new HdrError('template_variable', [lang], wrong);
  }
  await saveTemplateTx(ctx.actor, data);
}

// --- Теги обращений (FR-AUTO-13; план M8, задача 1) ---

export type { KnownTag, Tag } from './core/tags';
export { TAG_COLORS, TAG_DESCRIPTION_MAX, TAG_NAME_MAX, type TagColor } from './pref';
// Для модуля обращений: тег по названию в транзакции постановки и теги по идентификаторам для подписей строк.
export { findOrCreateTagTx, tagsByIdTx } from './core/tags';
// Для слияния тегов (модуль hdw: он знает правила и макросы, которые называют тег).
export { closeMergedTagTx, lockTagPairTx } from './core/tags';

/** Название тега по общей схеме: модуль обращений проверяет им ввод при постановке тега. */
export function parseTagName(input: unknown): string {
  return parse(tagNameInput, input);
}

/** Справочник тегов: читают все сотрудники (подсказки при постановке, фильтр очереди). */
export function listTags(ctx: StaffContext): Promise<KnownTag[]> {
  return listTagsTx(ctx.actor);
}

/** За сколько суток тег считается новым на экране тегов. */
export const NEW_TAG_DAYS = 7;

/** Теги, созданные за последние семь суток: администратор видит, что завели на обращениях. */
export async function newTagIds(ctx: StaffContext, now: Date = new Date()): Promise<Set<string>> {
  requireAdmin(ctx);
  return tagsSinceTx(ctx.actor, new Date(now.getTime() - NEW_TAG_DAYS * 86_400_000));
}

/** Новый тег с цветом (hub seed:pilot): администратор со свежим входом. Тег с тем же названием уже есть: tag_taken. */
export async function createTag(ctx: StaffContext, input: unknown): Promise<Tag> {
  requireFreshAdmin(ctx);
  return createTagTx(ctx.actor, parse(tagCreateInput, input));
}

/** Переименовать и перекрасить тег: администратор со свежим входом. */
export async function updateTag(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  await updateTagTx(ctx.actor, parse(tagUpdateInput, input));
}

/** Удалить тег и снять его со всех обращений: администратор со свежим входом. */
export async function deleteTag(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  await deleteTagTx(ctx.actor, parse(tagDeleteInput, input).tagId);
}
