import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { listAllTemplates, listModuleOptions, listTags, type ModuleChoice, type Tag, tagsByIdTx } from '@/modules/hdr/api';
import { IMPACTS, PRIORITIES, QUEUES, TICKET_SOURCES, TICKET_STATUSES, TICKET_TYPES } from '@/modules/hdt/pref';
import { orgFactsTx, type StaffMember, staffRoster } from '@/modules/hdu/api/automation';
import { type DryRunResult, dryRunTx } from '../core/dry-run';
import { missingActionRefs, type RuleHealth, ruleHealthTx } from '../core/references';
import { activeProblemOptionsTx } from '@/modules/hdp/api/links';
import { listWebhooksTx } from '../core/webhooks';
import { deleteRuleTx, listRuleRunsTx, listRulesTx, listRuleStatsTx, type RuleStats, moveRuleTx, readRuleTx, restoreBuiltinRuleTx, type RuleRecord, rulePcodeTx, type RuleRunRecord, saveRuleTx, setRuleEnabledTx } from '../core/rules';
import { builtinRule } from '../builtin';
import { HdwError } from '../error';
import { parse, requireAdmin, requireFreshAdmin } from './guards';
import { NOTIFY_ROLES, ORG_CATEGORIES, RULE_EVENTS, RULE_STATUS_TARGETS } from '../pref';
import { isBuiltinAction, parseRule, type RuleDefinition, type RuleIssue } from '../rule-schema';

// Модуль hdw, слой api: правила автоматизации для экрана администратора (FR-AUTO-01, 06, 08, FR-ADM-10; план M8,
// задачи 3 и 4). Сотрудник из проверенной сессии, вход по схеме. Читает и меняет правила только администратор;
// изменение требует входа не старше 15 минут, как остальные настройки (ТЗ 14.3). Каждое изменение и каждый пробный
// прогон пишут запись журнала аудита в той же транзакции.

export type { DryRunMatch, DryRunResult } from '../core/dry-run';
export type { RuleRecord, RuleRunRecord, RuleStats } from '../core/rules';
export { STATS_DAYS } from '../core/rules';
export type { RuleHealth } from '../core/references';
export { HdwError, type HdwErrorCode, isHdwError } from '../error';
export type { Condition, Conditions, NotifyTarget, RuleAction, RuleActionKind, RuleDefinition, RuleIssue, RuleIssueCode } from '../rule-schema';
export type { ActionDone } from '../schema';
export { BUILTIN_RULES, type BuiltinCode, builtinRule, inactiveBuiltinCodes, shippedBuiltinCode } from '../builtin';
export { BUILTIN_ACTIONS, type BuiltinAction } from '../pref';
export { DRY_RUN_TICKETS, LOOP_LIMIT, MAX_ACTIONS, MAX_CONDITIONS, MAX_HOURS, MAX_RULES, MAX_SNOOZE_HOURS, RULE_EVENTS, RULE_NAME_MAX, RULE_NOTE_MAX, RUNS_PAGE, type RuleEvent, type RunResult } from '../pref';

const idInput = z.strictObject({ ruleId: z.uuid() });
const enabledInput = z.strictObject({ ruleId: z.uuid(), enabled: z.boolean() });
const moveInput = z.strictObject({ ruleId: z.uuid(), direction: z.enum(['up', 'down']) });
const runsInput = z.strictObject({ ruleId: z.uuid(), cursor: z.uuid().nullable().optional() });
const optionsInput = z.strictObject({ locale: z.enum(['ru', 'uz', 'en']).default('ru'), orgIds: z.array(z.uuid()).max(200).default([]), moduleIds: z.array(z.uuid()).max(200).default([]) });

function definitionOf(input: unknown): RuleDefinition {
  const parsed = parseRule(input);
  if (!parsed.ok) throw new HdwError('invalid_input', parsed.issues);
  return parsed.rule;
}

/** Модули условий правила, без значения "без модуля". */
export const ruleModuleIds = (conditions: RuleDefinition['conditions']): string[] =>
  conditions.items.flatMap((item) => (item.field === 'module' ? item.values.filter((value): value is string => value !== null) : []));

/**
 * Ссылки правила, которых нет в справочниках: модули, организации и теги условий; теги, шаблоны, сотрудники и адреса
 * вебхуков действий (core/references.ts). Очереди, статусы и роли проверяет схема. Скрытый модуль допускается, только
 * если он уже стоит в сохранённом правиле: правка названия не должна требовать смены модуля (план HDR2, 0.2).
 */
async function missingReferences(ctx: StaffContext, rule: RuleDefinition): Promise<RuleIssue[]> {
  const issues: RuleIssue[] = [];
  const missing = (path: string) => issues.push({ path, code: 'reference_missing' });
  const conditionIds = (field: 'module' | 'org' | 'tags') => {
    const refs: { index: number; value: string }[] = [];
    for (const [index, item] of rule.conditions.items.entries())
      if (item.field === field) for (const value of item.values) if (value !== null) refs.push({ index, value });
    return refs;
  };
  const moduleRefs = conditionIds('module');
  const orgRefs = conditionIds('org');
  const tagRefs = conditionIds('tags');

  if (moduleRefs.length > 0) {
    const saved = rule.ruleId ? await readRuleTx(ctx.actor, rule.ruleId) : null;
    const modules = new Set((await listModuleOptions(ctx.actor, 'ru', saved ? ruleModuleIds(saved.conditions) : [])).map((item) => item.moduleId));
    for (const ref of moduleRefs) if (!modules.has(ref.value)) missing(`conditions.items.${ref.index}.values`);
  }
  if (orgRefs.length + tagRefs.length > 0) {
    const found = await withActor(ctx.actor, async (tx) => ({
      orgs: await orgFactsTx(tx, orgRefs.map((ref) => ref.value)),
      tags: await tagsByIdTx(tx, tagRefs.map((ref) => ref.value)),
    }));
    for (const ref of orgRefs) if (!found.orgs.has(ref.value)) missing(`conditions.items.${ref.index}.values`);
    for (const ref of tagRefs) if (!found.tags.has(ref.value)) missing(`conditions.items.${ref.index}.values`);
  }
  issues.push(...(await missingActionRefs(ctx.actor, rule.actions)));
  // Один путь называется один раз, даже если в списке значений не найдено несколько.
  return issues.filter((issue, index) => issues.findIndex((other) => other.path === issue.path) === index);
}

/** Все правила по порядку применения. Только администратор. */
export async function listRules(ctx: StaffContext): Promise<RuleRecord[]> {
  requireAdmin(ctx);
  return listRulesTx(ctx.actor);
}

/** Срабатывания правил за 7 дней для списка (HDW1, У1). Только администратор. */
export async function listRuleStats(ctx: StaffContext): Promise<RuleStats[]> {
  requireAdmin(ctx);
  return listRuleStatsTx(ctx.actor, new Date());
}

/** Правила с неработающими ссылками (HDW1, Б4): справочники читаются один раз на весь список. Только администратор. */
export async function ruleHealth(ctx: StaffContext, list?: readonly RuleRecord[]): Promise<RuleHealth> {
  requireAdmin(ctx);
  return ruleHealthTx(ctx.actor, (list ?? (await listRulesTx(ctx.actor))).filter((rule) => rule.isValid));
}

/** Правило по идентификатору. Нет такого или идентификатор негоден: null. */
export async function readRule(ctx: StaffContext, ruleId: unknown): Promise<RuleRecord | null> {
  requireAdmin(ctx);
  const id = z.uuid().safeParse(ruleId);
  return id.success ? readRuleTx(ctx.actor, id.data) : null;
}

/**
 * Создать правило (без ruleId: выключено, последним по порядку) или изменить существующее. Отказ invalid_input несёт
 * issues: путь до поля и код (в том числе reference_missing для удалённого тега, шаблона, сотрудника, модуля,
 * организации). Включение правила при правке не меняется.
 */
export async function saveRule(ctx: StaffContext, input: unknown): Promise<{ ruleId: string }> {
  requireFreshAdmin(ctx);
  const rule = definitionOf(input);
  const issues = [...(await builtinIssues(ctx, rule)), ...(await missingReferences(ctx, rule))];
  if (issues.length > 0) throw new HdwError('invalid_input', issues);
  return saveRuleTx(ctx.actor, rule);
}

/**
 * Ограничения предустановленных правил (решение 2 плана M8). Действие предустановленного правила принимает только
 * само это правило: в другом правиле оно получает отказ builtin_only. Событие предустановленного правила не
 * меняется (builtin_event): на событие завязано само действие и дополнительные события правила. Условия, остальные
 * действия, название и флаг "остановить" администратор меняет свободно.
 */
async function builtinIssues(ctx: StaffContext, rule: RuleDefinition): Promise<RuleIssue[]> {
  const shipped = rule.ruleId ? builtinRule((await rulePcodeTx(ctx.actor, rule.ruleId)) ?? null) : null;
  const issues: RuleIssue[] = [];
  if (shipped && rule.event !== shipped.event) issues.push({ path: 'event', code: 'builtin_event' });
  for (const [index, item] of rule.actions.entries())
    if (isBuiltinAction(item) && item.action !== shipped?.action) issues.push({ path: `actions.${index}`, code: 'builtin_only' });
  return issues;
}

/**
 * "Вернуть исходное" (решение 2 плана M8): предустановленное правило получает поставочные название, условия и
 * действия. Включение и порядок не меняются. Обычное правило: not_builtin. Запись в журнал аудита в той же транзакции.
 */
export async function restoreBuiltinRule(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  await restoreBuiltinRuleTx(ctx.actor, parse(idInput, input).ruleId);
}

/** Включить или выключить правило. Включение снимает отметку "выключено защитой от зацикливания". */
export async function setRuleEnabled(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const data = parse(enabledInput, input);
  await setRuleEnabledTx(ctx.actor, data.ruleId, data.enabled);
}

/** Сдвинуть правило на одно место вверх или вниз среди правил его события (FR-AUTO-06; HDW1, У2). На краю ничего не меняется. */
export async function moveRule(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const data = parse(moveInput, input);
  await moveRuleTx(ctx.actor, data.ruleId, data.direction);
}

/** Удалить правило и журнал его срабатываний. Предустановленное правило: builtin_rule. */
export async function deleteRule(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  await deleteRuleTx(ctx.actor, parse(idInput, input).ruleId);
}

/** Журнал срабатываний правила, новые сверху, по 50. cursor: nextCursor предыдущей страницы. */
export async function listRuleRuns(ctx: StaffContext, input: unknown): Promise<{ items: RuleRunRecord[]; nextCursor: string | null }> {
  requireAdmin(ctx);
  const data = parse(runsInput, input);
  return listRuleRunsTx(ctx.actor, data.ruleId, data.cursor ?? null);
}

/**
 * Пробный прогон (FR-AUTO-08): на каких из последних 100 обращений условия правила выполнены сейчас и что сделали
 * бы действия. Вид события по истории обращений не проверяется. Ничего не меняет, кроме записи журнала о прогоне.
 * Правило можно прогнать до сохранения: ссылки на справочники не проверяются, отсутствующая ссылка видна в описании
 * действия.
 */
export async function dryRunRule(ctx: StaffContext, input: unknown): Promise<DryRunResult> {
  requireAdmin(ctx);
  return dryRunTx(ctx.actor, definitionOf(input), new Date());
}

export type RuleOptions = {
  events: readonly string[];
  types: readonly string[];
  priorities: readonly string[];
  impacts: readonly string[];
  statuses: readonly string[];
  /** Статусы, которые может поставить действие "сменить статус". */
  statusTargets: readonly string[];
  queues: readonly string[];
  sources: readonly string[];
  locales: readonly string[];
  categories: readonly string[];
  /** Роли для действия "уведомить роль". */
  roles: readonly string[];
  /** Действующие сотрудники. Исполнителем можно выбрать любого, кроме роли product; уведомить любого. */
  staff: StaffMember[];
  tags: Tag[];
  templates: { templateId: string; shortcut: string; title: string; isEnabled: boolean }[];
  /** Действующие модули и скрытые, запрошенные в moduleIds (passive). */
  modules: ModuleChoice[];
  /** Адреса исходящих вебхуков для действия "вызвать вебхук". */
  webhooks: { endpointId: string; name: string; isEnabled: boolean }[];
  /** Названия организаций, запрошенных в orgIds: подписи уже выбранных в правиле организаций. */
  orgs: { orgId: string; name: string }[];
  problems: { number: number; internalTitle: string }[];
};

/**
 * Списки для редактора правила. locale: язык названий модулей; orgIds: организации, которым нужны названия; moduleIds:
 * модули, уже выбранные в правиле, видны и скрытыми.
 */
export async function ruleOptions(ctx: StaffContext, input: unknown = {}): Promise<RuleOptions> {
  requireAdmin(ctx);
  const data = parse(optionsInput, input);
  const [staff, tags, templates, modules, webhooks, orgs, problems] = await Promise.all([
    staffRoster(),
    listTags(ctx),
    listAllTemplates(ctx),
    listModuleOptions(ctx.actor, data.locale, data.moduleIds),
    listWebhooksTx(ctx.actor),
    data.orgIds.length > 0 ? withActor(ctx.actor, (tx) => orgFactsTx(tx, data.orgIds)) : Promise.resolve(new Map<string, { name: string }>()),
    // Активные известные проблемы для действия "привязать к известной проблеме" (веха M5c, решение 11).
    withActor(ctx.actor, (tx) => activeProblemOptionsTx(tx)),
  ]);
  return {
    events: RULE_EVENTS,
    types: TICKET_TYPES,
    priorities: PRIORITIES,
    impacts: IMPACTS,
    statuses: TICKET_STATUSES,
    statusTargets: RULE_STATUS_TARGETS,
    queues: QUEUES,
    sources: TICKET_SOURCES,
    locales: ['ru', 'uz', 'en'],
    categories: ORG_CATEGORIES,
    roles: NOTIFY_ROLES,
    staff,
    tags,
    templates: templates.map((item) => ({ templateId: item.templateId, shortcut: item.shortcut, title: item.title, isEnabled: item.isEnabled })),
    modules,
    webhooks: webhooks.map((item) => ({ endpointId: item.endpointId, name: item.name, isEnabled: item.isEnabled })),
    orgs: [...orgs].map(([orgId, org]) => ({ orgId, name: org.name })),
    problems,
  };
}
