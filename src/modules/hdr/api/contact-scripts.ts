import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import * as z from 'zod';
import { noProtoKeys } from '@/lib/no-proto';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { readSetting, writeAudit, type StaffContext } from '@/modules/hdc/api';
import ru from '../../../../messages/ru.json';
import uz from '../../../../messages/uz.json';
import en from '../../../../messages/en.json';
import { activeModuleIdsTx } from '../api';
import { contactScripts } from '../schema';
import { HdrError } from '../error';
export { isHdrError } from '../error';

export const goals = ['help', 'callback', 'risk', 'renew', 'complaint', 'check'] as const;
export type Goal = (typeof goals)[number];
export const opening = ['hello', 'identity', 'history', 'purpose'] as const;
export const closing = ['result', 'confirmation', 'followup', 'agreement', 'survey'] as const;
export const checks = [...opening, ...closing] as const;
export const requirements = ['required', 'conditional', 'recommended'] as const;
const checklistSchema = noProtoKeys(z.record(z.enum(checks), z.enum(requirements))).refine(
  (rules) => rules.identity === 'required',
);
export type Checklist = z.infer<typeof checklistSchema>;
export const defaultChecklist: Checklist = {
  hello: 'required',
  identity: 'required',
  history: 'required',
  purpose: 'required',
  result: 'required',
  confirmation: 'required',
  followup: 'required',
  agreement: 'required',
  survey: 'conditional',
};
export const decisions = ['yes', 'later', 'stop', 'done', 'problem', 'assign'] as const;
export const ends = ['callback', 'refused', 'resolved', 'transfer'] as const;
type End = (typeof ends)[number];
const key = z.string().regex(/^[a-z][a-z0-9_]{0,29}$/);
const prompt = z.string().trim().max(600);
const localized = z.strictObject({ ru: prompt.min(1), uz: prompt.min(1), en: prompt.min(1) });
// При чтении старой версии пропуски переводов остаются пустыми, без подстановки другого языка.
const storedText = z.strictObject({ ru: prompt.default(''), uz: prompt.default(''), en: prompt.default('') });
function stepList(text: typeof localized | typeof storedText) {
  return z
    .array(
      z.strictObject({
        key,
        input: z.enum(['text','number','date','datetime-local','staff','ticket']).optional(),
        prompt: text,
        purpose: text.optional(),
        hint: text.optional(),
        regulation: z.number().int().positive().optional(),
        routes: noProtoKeys(z.record(z.string(), key)),
      }),
    )
    .min(1)
    .max(30);
}
export const stepsSchema = stepList(localized);
const storedSteps = stepList(storedText);
export type Flow = z.infer<typeof stepsSchema>;
export type PathStep = { step: Flow[number] } | { outcome: End };

export function flowFor(goal: Goal, extended = false): Flow {
  function step(id: Goal | 'start' | 'agree', routes: Record<string, string>) {
    function text(field: 'hint' | 'purpose') {
      const key = `${field}_${id}` as const;
      return { ru: ru.agent.ccFlow[key], uz: uz.agent.ccFlow[key], en: en.agent.ccFlow[key] };
    }
    return {
      key: id === goal ? 'question' : id,
      purpose: text('purpose'),
      hint: text('hint'),
      prompt: {
        ru: ru.agent.contactSteps[id],
        uz: uz.agent.contactSteps[id],
        en: en.agent.contactSteps[id],
      },
      routes,
    };
  }
  const detail = 'detail_' + goal;
  const input = ({help:'ticket',callback:'text',risk:'text',renew:'date',complaint:'staff',check:'text'} as const)[goal];
  function localizedPart(field: `${Goal}Detail` | 'deadline') {
    return {ru:ru.agent.ccPlus[field],uz:uz.agent.ccPlus[field],en:en.agent.ccPlus[field]};
  }
  return [
    step('start', { yes: 'question', later: 'callback', stop: 'refused' }),
    step(goal, {
      done: 'resolved', problem: extended ? detail : 'agree', assign: 'transfer',
      ...(extended ? {
        help: { later: 'callback' }, callback: { stop: 'refused' }, risk: { later: 'agree', stop: 'refused' },
        renew: { later: 'callback', stop: 'refused' }, complaint: { yes: 'agree' }, check: { yes: 'resolved' },
      }[goal] as Record<string, string> : {}),
    }),
    ...(extended ? [
      {...step(goal,{yes:'agree',later:'deadline',assign:'transfer',stop:'refused'}),key:detail,
        input,prompt:localizedPart(`${goal}Detail`)},
      {...step('agree',{yes:'callback',assign:'transfer',stop:'refused'}),key:'deadline',
        input:'datetime-local' as const,prompt:localizedPart('deadline')},
    ] : []),
    step('agree', { later: 'callback', assign: 'transfer', stop: 'refused' }),
  ];
}

function isEnd(value: string): value is End {
  return ends.some((item) => item === value);
}

type FlowIssue = { key: string; code: 'translation' | 'duplicate' | 'cycle' | 'missing' | 'unreachable' | 'empty' };
export function flowIssue(input: unknown): FlowIssue | null {
  const parsed = stepsSchema.safeParse(input);
  if (!parsed.success) {
    const [i, field] = parsed.error.issues[0].path;
    const value = Array.isArray(input) && typeof i === 'number' ? input[i]?.key : undefined;
    return {
      key: key.safeParse(value).success ? value : 'start',
      code: ['prompt', 'purpose', 'hint'].includes(String(field)) ? 'translation' : 'missing',
    };
  }
  for (const step of parsed.data) {
    if (!step.purpose || !step.hint) return { key: step.key, code: 'translation' };
  }
  return graphIssue(parsed.data);
}

function graphIssue(flow: Flow): FlowIssue | null {
  const steps = new Map<string, Flow[number]>();
  for (const step of flow) {
    if (steps.has(step.key) || isEnd(step.key)) return { key: step.key, code: 'duplicate' };
    steps.set(step.key, step);
  }
  const visited = new Set<string>();
  const active = new Set<string>();
  function visit(id: string): FlowIssue | null {
    if (isEnd(id) || visited.has(id)) return null;
    const step = steps.get(id);
    if (!step) return { key: id, code: 'missing' };
    if (!Object.keys(step.routes).length) return { key: id, code: 'empty' };
    active.add(id);
    for (const [choice, to] of Object.entries(step.routes)) {
      if (!decisions.some((value) => choice === value) || (!isEnd(to) && !steps.has(to))) return { key: id, code: 'missing' };
      if (active.has(to)) return { key: id, code: 'cycle' };
      const problem = visit(to);
      if (problem) return problem;
    }
    active.delete(id);
    visited.add(id);
    return null;
  }
  const problem = visit('start');
  if (problem) return problem;
  for (const key of steps.keys()) if (!visited.has(key)) return { key, code: 'unreachable' };
  return null;
}

export function checkFlow(input: unknown): input is Flow {
  return !flowIssue(input);
}

export function nextStep(flow: Flow, choices: string[]): PathStep {
  let id = 'start';
  for (const choice of choices) {
    const current = flow.find((step) => step.key === id);
    if (!current || !Object.hasOwn(current.routes, choice)) throw new HdrError('invalid_input');
    id = current.routes[choice]!;
  }
  if (isEnd(id)) return { outcome: id };
  const step = flow.find((item) => item.key === id);
  if (!step) throw new HdrError('invalid_input');
  return { step };
}

/** Покрыть каждый переход хотя бы одним законченным учебным разговором. */
export function rehearsalComplete(flow: Flow, paths: string[][]) {
  const routes = new Set(flow.flatMap((s) => Object.keys(s.routes).map((k) => s.key + '.' + k)));
  for (const path of paths) {
    let id = 'start';
    for (const choice of path) {
      const step = flow.find((s) => s.key === id);
      if (!step || !Object.hasOwn(step.routes, choice)) return false;
      routes.delete(id + '.' + choice);
      id = step.routes[choice];
    }
    if (!isEnd(id)) return false;
  }
  return routes.size === 0;
}

const scopeSchema = z
  .strictObject({
    channel: z.enum(['phone', 'chat']).optional(),
    direction: z.enum(['in', 'out']).optional(),
    line: z.enum(['agent_l1', 'agent_l2', 'sales', 'care', 'admin']).optional(),
    moduleId: z.uuid().toLowerCase().optional(),
    ticketType: z.enum(['bug', 'question', 'service_request']).optional(),
    category: z.enum(['A', 'B', 'C', 'D']).optional(),
    priority: z.number().int().min(0).max(999).default(0),
    from: z.iso.date().optional(),
    until: z.iso.date().optional(),
  })
  .refine((s) => !s.from || !s.until || s.from <= s.until);
export type ScriptScope = z.infer<typeof scopeSchema>;
const selectors = ['channel', 'direction', 'line', 'moduleId', 'ticketType', 'category'] as const;
type Context = Partial<Record<(typeof selectors)[number] | 'campaignScriptId' | 'manualScriptId', string | null>> & {
  onConflict?: (owners: string[]) => Promise<void>;
};
function level(scope: ScriptScope) {
  if (scope.channel && scope.direction && scope.moduleId) return 3;
  return scope.direction || scope.moduleId || scope.line || scope.ticketType || scope.category ? 2 : scope.channel ? 1 : 0;
}

export function scopeMatches(scope: ScriptScope, context: Context, day: string) {
  return (
    (!scope.from || scope.from <= day) &&
    (!scope.until || scope.until >= day) &&
    selectors.every((k) => !scope[k] || scope[k] === context[k])
  );
}

export function scopesConflict(a: ScriptScope, b: ScriptScope) {
  return (
    a.priority === b.priority &&
    level(a) === level(b) &&
    !(a.until && b.from && a.until < b.from) &&
    !(b.until && a.from && b.until < a.from) &&
    selectors.every((k) => !a[k] || !b[k] || a[k] === b[k])
  );
}

const pathsSchema = z
  .array(z.array(z.enum(decisions)).min(1).max(30))
  .min(1)
  .max(180);
const versionSchema = z.strictObject({
  flow: storedSteps,
  strictEvidence: z.boolean().optional(),
  checklist: checklistSchema.default(defaultChecklist),
  scope: scopeSchema,
  owner: z.uuid(),
  commandId: z.uuid().optional(),
  review: z.strictObject({ at: z.iso.datetime(), paths: pathsSchema }).optional(),
});
type Version = z.infer<typeof versionSchema>;
function unpack(input: unknown): Version {
  // В первых версиях хранился только массив шагов. Начатые контакты сохраняют их исходные тексты.
  if (Array.isArray(input)) {
    const parsed = storedSteps.safeParse(input);
    if (!parsed.success || graphIssue(parsed.data)) throw new HdrError('invalid_input');
    return { flow: parsed.data, scope: { priority: 0 }, owner: '', checklist: { ...defaultChecklist } };
  }
  const parsed = versionSchema.safeParse(input);
  if (!parsed.success || graphIssue(parsed.data.flow)) throw new HdrError('invalid_input');
  return parsed.data;
}

function localDay(timestamp = Date.now()) {
  return new Date(timestamp + 5 * 3600000).toISOString().slice(0, 10);
}

export type CampaignScriptContext = { line: string; category: string | null; due?: Date };

export async function compatibleCampaignScriptTx(
  tx: Tx,
  scriptId: string,
  goal: string,
  context: CampaignScriptContext | CampaignScriptContext[],
): Promise<boolean> {
  const [row] = await tx
    .select({ steps: contactScripts.steps })
    .from(contactScripts)
    .where(and(eq(contactScripts.goal, goal), eq(contactScripts.scriptId, scriptId), eq(contactScripts.status, 'published')))
    .for('share');
  if (!row) return false;
  const { scope, flow } = unpack(row.steps);
  const calls = Array.isArray(context) ? context : [context];
  const today = localDay();
  if (!calls.length || !checkFlow(flow)) return false;
  return calls.every(({ line, category, due }) => {
    const call = { channel: 'phone', direction: 'out', line, category };
    return scopeMatches(scope, call, today) && (!due || scopeMatches(scope, call, localDay(+due)));
  });
}

async function candidatesTx(tx: Tx, goal: Goal, context: Context) {
  const rows = await tx
    .select()
    .from(contactScripts)
    .where(and(eq(contactScripts.goal, goal), eq(contactScripts.status, 'published')));
  const day = localDay();
  return rows
    .map((row) => {
      const { scope, flow, checklist, owner, strictEvidence } = unpack(row.steps);
      const rank = context.campaignScriptId === row.scriptId ? 4 : level(scope);
      return { row, scope, flow, checklist, strictEvidence, owner: owner || row.createdBy, rank, complete: checkFlow(flow) };
    })
    .filter((r) => scopeMatches(r.scope, context, day))
    .sort((a, b) => b.rank - a.rank || b.scope.priority - a.scope.priority || b.row.revision - a.row.revision);
}

type Candidate = Awaited<ReturnType<typeof candidatesTx>>[number];
function optionsFor(candidates: Candidate[]) {
  return candidates.filter((item) => item.complete).map(({ row }) => ({ scriptId: row.scriptId, revision: row.revision }));
}

export async function scriptOptionsTx(tx: Tx, goal: Goal, context: Context = {}) {
  return optionsFor(await candidatesTx(tx, goal, context));
}

export async function scriptTx(tx: Tx, goal: Goal, context: Context = {}) {
  const candidates = await candidatesTx(tx, goal, context);
  const options = optionsFor(candidates);
  const first = context.manualScriptId
    ? candidates.find((item) => item.complete && item.row.scriptId === context.manualScriptId)
    : candidates[0];
  if (context.manualScriptId && !first) throw new HdrError('invalid_input');
  const peers =
    first && !context.manualScriptId
      ? candidates.filter((item) => item.rank === first.rank && item.scope.priority === first.scope.priority)
      : [];
  if (!first || !first.complete || peers.length > 1) {
    const owners = new Set(peers.flatMap(({ owner }) => (owner && z.uuid().safeParse(owner).success ? [owner] : [])));
    if (owners.size) await context.onConflict?.([...owners]);
    return {
      revision: 0,
      steps: flowFor(goal, true),
      checklist: { ...defaultChecklist },
      options,
      scriptId: null,
      reason: !first ? 'fallback' : !first.complete ? 'untranslated' : 'ambiguous',
    };
  }
  return {
    revision: first.row.revision,
    steps: first.flow,
    checklist: first.checklist,
    strictEvidence:first.strictEvidence,
    options,
    scriptId: first.row.scriptId,
    scope: first.scope,
    reason: context.manualScriptId ? 'manual' : first.rank === 4 ? 'campaign' : first.rank >= 2 ? 'exact' : 'general',
  };
}

export async function scriptStatusTx(tx: Tx, id: string) {
  const [row] = await tx.select({ status: contactScripts.status }).from(contactScripts).where(eq(contactScripts.scriptId, id));
  return row?.status ?? 'revoked';
}

const ref = { goal: z.enum(goals), scriptId: z.uuid() };
const editSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('draft'),
    goal: z.enum(goals),
    steps: stepsSchema,
    strictEvidence: z.boolean().optional(),
    checklist: checklistSchema.default(defaultChecklist),
    scope: scopeSchema.optional(),
    commandId: z.uuid().optional(),
  }),
  z.strictObject({ kind: z.literal('submit'), ...ref, paths: pathsSchema }),
  z.strictObject({ kind: z.enum(['publish', 'revoke']), ...ref }),
]);

export async function contactsEnabled() {
  return (await readSetting('cc1.enabled')) === true;
}

async function requireEditor(ctx: StaffContext) {
  if (ctx.actor.type !== 'staff' || !['admin', 'care'].includes(ctx.actor.staffRole) || !(await contactsEnabled()))
    throw new HdrError('forbidden');
}

async function validateLinks(tx: Tx, version: Version, published: ReadonlySet<number>) {
  const moduleId = version.scope.moduleId;
  if (moduleId && !(await activeModuleIdsTx(tx, [moduleId])).length) throw new HdrError('invalid_input', ['inactiveModule']);
  for (const step of version.flow) {
    if (step.regulation && !published.has(step.regulation)) throw new HdrError('invalid_input', ['unpublished', step.key]);
  }
}

export async function editScript(ctx: StaffContext, input: unknown, published: ReadonlySet<number> = new Set()) {
  await requireEditor(ctx);
  const parsed = editSchema.safeParse(input);
  if (!parsed.success) {
    if (input && typeof input === 'object' && 'kind' in input && input.kind === 'draft' && 'steps' in input) {
      const issue = flowIssue(input.steps);
      if (issue) throw new HdrError('invalid_input', [issue.code, issue.key]);
    }
    throw new HdrError('invalid_input');
  }
  const cmd = parsed.data;
  const actor = ctx.actor;
  if ((cmd.kind === 'publish' || cmd.kind === 'revoke') && actor.staffRole !== 'admin') throw new HdrError('forbidden');
  return withActor(actor, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${cmd.goal}, 7879))`);
    const where = eq(contactScripts.goal, cmd.goal);
    async function audit(id: string, kind: string) {
      await writeAudit(tx, {
        action: 'org.script_changed',
        objectType: 'playbook',
        objectId: id,
        diff: { kind, goal: cmd.goal },
      });
    }
    let id: string;
    if (cmd.kind === 'draft') {
      const problem = flowIssue(cmd.steps);
      if (problem) throw new HdrError('invalid_input', [problem.code, problem.key]);
      const version: Version = {
        owner: actor.userId,
        flow: cmd.steps,
        checklist: cmd.checklist,
        strictEvidence:cmd.strictEvidence,
        scope: cmd.scope ?? { priority: 0 },
        commandId: cmd.commandId,
      };
      if (cmd.commandId) {
        const [existing] = await tx
          .select()
          .from(contactScripts)
          .where(and(where, sql`${contactScripts.steps}->>'commandId' = ${cmd.commandId}`));
        if (existing) {
          const old = unpack(existing.steps);
          if (
            old.owner !== actor.userId || !!old.strictEvidence !== !!version.strictEvidence ||
            !isDeepStrictEqual(old.flow, version.flow) ||
            !isDeepStrictEqual(old.checklist, version.checklist) ||
            !isDeepStrictEqual(old.scope, version.scope)
          )
            throw new HdrError('invalid_input');
          return existing.scriptId;
        }
      }
      await validateLinks(tx, version, published);
      const [last] = await tx
        .select({ revision: contactScripts.revision })
        .from(contactScripts)
        .where(where)
        .orderBy(desc(contactScripts.revision))
        .limit(1);
      const [inserted] = await tx
        .insert(contactScripts)
        .values({ goal: cmd.goal, status: 'draft', steps: version, revision: (last?.revision ?? 0) + 1 })
        .returning();
      id = inserted.scriptId;
    } else {
      const [row] = await tx
        .select()
        .from(contactScripts)
        .where(and(where, eq(contactScripts.scriptId, cmd.scriptId)));
      if (!row) throw new HdrError('not_found');
      id = row.scriptId;
      const target = eq(contactScripts.scriptId, id);
      if (cmd.kind === 'revoke') {
        if (row.status === 'revoked') return id;
        await tx.update(contactScripts).set({ status: 'revoked' }).where(target);
      } else {
        if (cmd.kind === 'publish' && row.status === 'published') return id;
        if (row.status !== 'draft') throw new HdrError('invalid_input');
        const version = unpack(row.steps);
        const problem = flowIssue(version.flow);
        if (problem) throw new HdrError('invalid_input', [problem.code, problem.key]);
        await validateLinks(tx, version, published);
        if (cmd.kind === 'submit') {
          if (actor.userId !== version.owner) throw new HdrError('forbidden');
          if (!rehearsalComplete(version.flow, cmd.paths)) throw new HdrError('invalid_input', ['incomplete']);
          if (version.review) return id;
          const review = { at: new Date().toISOString(), paths: cmd.paths };
          await tx
            .update(contactScripts)
            .set({ steps: { ...version, review } })
            .where(target);
        } else {
          if (!version.review || !rehearsalComplete(version.flow, version.review.paths))
            throw new HdrError('invalid_input', ['incomplete']);
          if (version.owner === actor.userId) throw new HdrError('forbidden');
          if (version.scope.until && version.scope.until < localDay()) throw new HdrError('invalid_input', ['expired']);
          const current = await tx
            .select()
            .from(contactScripts)
            .where(and(where, eq(contactScripts.status, 'published')));
          for (const active of current) {
            const { scope } = unpack(active.steps);
            if (isDeepStrictEqual(scope, version.scope)) {
              await tx.update(contactScripts).set({ status: 'archived' }).where(eq(contactScripts.scriptId, active.scriptId));
              await audit(active.scriptId, 'archive');
            } else if (scopesConflict(scope, version.scope)) throw new HdrError('invalid_input', ['conflict']);
          }
          await tx.update(contactScripts).set({ status: 'published' }).where(target);
        }
      }
    }
    await audit(id, cmd.kind);
    return id;
  });
}

export async function listScripts(ctx: StaffContext, goal?: Goal) {
  await requireEditor(ctx);
  if (goal !== undefined && !z.enum(goals).safeParse(goal).success) throw new HdrError('invalid_input');
  const rows = await withActor(ctx.actor, (tx) =>
    tx
      .select()
      .from(contactScripts)
      .where(goal ? eq(contactScripts.goal, goal) : undefined)
      .orderBy(desc(contactScripts.createdOn)),
  );
  return rows.map((row) => {
    const { flow, ...details } = unpack(row.steps);
    return { ...row, ...details, steps: flow };
  });
}
