import 'server-only';
import { PERMISSIONS } from '@/modules/hdc/pref';
import { asc, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type StaffActor, withActor } from '@/db/with-actor';
import { tagsByIdTx, templatesByIdTx } from '@/modules/hdr/api';
import { staffRoster } from '@/modules/hdu/api/automation';
import { activeProblemNumbersTx } from '@/modules/hdp/api/links';
import type { MacroAction } from '../macro-schema';
import type { Conditions, RuleAction, RuleIssue } from '../rule-schema';
import { macros, rules } from '../schema';
import { endpointsByIdTx } from './webhooks';

// Модуль hdw, слой core: ссылки действий правила и макроса на справочники (план M8, задачи 3, 5 и 6). Проверяются
// при сохранении: тег, шаблон, сотрудник и адрес вебхука должны существовать. Ссылка, которая исчезла позже,
// при выполнении даёт отказ действия с кодом, а не сбой.

/** Сотрудники, которые ведут обращения: исполнителем становится только такой (ТЗ 5.2: не product). */
export const WRITER_ROLES: readonly string[] = PERMISSIONS['tickets.write'].roles;

/**
 * Действия со ссылками, которых нет в справочниках. Путь отказа: actions.<номер>.<поле>. Адрес вебхука должен быть
 * в списке администратора (FR-AUTO-10); выключенный адрес и выключенный шаблон допускаются, действие с ними
 * запишется невыполненным.
 */
export async function missingActionRefs(actor: StaffActor, actions: readonly (RuleAction | MacroAction)[]): Promise<RuleIssue[]> {
  const issues: RuleIssue[] = [];
  const missing = (path: string) => issues.push({ path, code: 'reference_missing' });
  const tagActions = actions.flatMap((item, index) => (item.action === 'add_tag' || item.action === 'remove_tag' ? [{ index, value: item.tagId }] : []));
  const templateActions = actions.flatMap((item, index) => (item.action === 'reply_template' ? [{ index, value: item.templateId }] : []));
  const webhookActions = actions.flatMap((item, index) => (item.action === 'webhook' ? [{ index, value: item.endpointId }] : []));
  if (tagActions.length + templateActions.length + webhookActions.length > 0) {
    const found = await withActor(actor, async (tx) => ({
      tags: await tagsByIdTx(tx, tagActions.map((ref) => ref.value)),
      templates: await templatesByIdTx(tx, templateActions.map((ref) => ref.value)),
      endpoints: await endpointsByIdTx(tx, webhookActions.map((ref) => ref.value)),
    }));
    for (const ref of tagActions) if (!found.tags.has(ref.value)) missing(`actions.${ref.index}.tagId`);
    for (const ref of templateActions) if (!found.templates.has(ref.value)) missing(`actions.${ref.index}.templateId`);
    for (const ref of webhookActions) if (!found.endpoints.has(ref.value)) missing(`actions.${ref.index}.endpointId`);
  }
  // Известная проблема должна быть активной (решение 11): исправленная и закрытая обращения не притягивают.
  const problemActions = actions.flatMap((item, index) => (item.action === 'link_known_problem' ? [{ index, value: item.problemNumber }] : []));
  if (problemActions.length > 0) {
    const active = await withActor(actor, (tx) => activeProblemNumbersTx(tx, problemActions.map((ref) => ref.value)));
    for (const ref of problemActions) if (!active.has(ref.value)) missing(`actions.${ref.index}.problemNumber`);
  }
  if (actions.some((item) => item.action === 'assign' || (item.action === 'notify' && item.target.kind === 'user'))) {
    const roster = await staffRoster();
    for (const [index, item] of actions.entries()) {
      // Исполнителем становится только сотрудник, который ведёт обращения; уведомить можно любого действующего.
      if (item.action === 'assign' && !roster.some((member) => member.userId === item.userId && WRITER_ROLES.includes(member.role))) missing(`actions.${index}.userId`);
      if (item.action === 'notify' && item.target.kind === 'user') {
        const userId = item.target.userId;
        if (!roster.some((member) => member.userId === userId)) missing(`actions.${index}.target.userId`);
      }
    }
  }
  return issues;
}

export type TagReference = { kind: 'rule' | 'macro'; id: string; name: string };

/**
 * Правила и макросы, которые называют тег в условиях или действиях (план HDR2, 1.5). Ищется идентификатор в сохранённом
 * тексте: так видно и правило, которое нынешняя схема уже не принимает.
 */
export async function tagReferencesTx(tx: Tx, tagId: string): Promise<TagReference[]> {
  const inRules = await tx
    .select({ id: rules.ruleId, name: rules.name })
    .from(rules)
    .where(sql`strpos(${rules.conditions}::text || ${rules.actions}::text, ${tagId}) > 0`)
    .orderBy(asc(rules.orderNo));
  const inMacros = await tx.select({ id: macros.macroId, name: macros.name }).from(macros).where(sql`strpos(${macros.actions}::text, ${tagId}) > 0`).orderBy(asc(macros.orderNo));
  return [...inRules.map((row) => ({ kind: 'rule' as const, ...row })), ...inMacros.map((row) => ({ kind: 'macro' as const, ...row }))];
}

/** Правила с неработающими ссылками: идентификатор правила и пути отказов в нём. Исправные правила в ответ не входят. */
export type RuleHealth = Record<string, { brokenRefs: string[] }>;

/**
 * Неработающие ссылки всех правил сразу (HDW1, Б4): удалённый тег, шаблон, адрес вебхука, ушедший сотрудник в
 * действиях и удалённый тег в условии "теги". Справочники читаются один раз на весь список, а не на каждое правило:
 * действия всех правил проверяются одним вызовом missingActionRefs, пути отказов разводятся по правилам обратно.
 */
export async function ruleHealthTx(actor: StaffActor, list: readonly { ruleId: string; conditions: Conditions; actions: RuleAction[] }[]): Promise<RuleHealth> {
  const health: RuleHealth = {};
  const mark = (ruleId: string, path: string) => (health[ruleId] ??= { brokenRefs: [] }).brokenRefs.push(path);
  const owners: { ruleId: string; local: number }[] = [];
  for (const rule of list) for (const [local] of rule.actions.entries()) owners.push({ ruleId: rule.ruleId, local });
  for (const issue of await missingActionRefs(actor, list.flatMap((rule) => rule.actions))) {
    const [, index, ...rest] = issue.path.split('.');
    const owner = owners[Number(index)];
    if (owner) mark(owner.ruleId, ['actions', owner.local, ...rest].join('.'));
  }
  const conditionTags = [...new Set(list.flatMap((rule) => rule.conditions.items.flatMap((item) => (item.field === 'tags' ? item.values : []))))];
  if (conditionTags.length > 0) {
    const found = await withActor(actor, (tx) => tagsByIdTx(tx, conditionTags));
    for (const rule of list)
      for (const [index, item] of rule.conditions.items.entries()) if (item.field === 'tags' && item.values.some((tagId) => !found.has(tagId))) mark(rule.ruleId, `conditions.items.${index}.values`);
  }
  return health;
}
