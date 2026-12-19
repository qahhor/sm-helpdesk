import { createHash } from 'node:crypto';
import * as z from 'zod';
import { QA_CRITERIA } from './pref';
import { gradeReview } from './contacts';

const line = z.strictObject({
  id: z.string().regex(/^[a-z0-9_]{1,32}$/),
  speaker: z.enum(['client', 'staff']),
  text: z.string().trim().min(1).max(500),
  from: z.number().int().nonnegative().optional(),
  to: z.number().int().positive().optional(),
});
const dialogue = z
  .strictObject({
    synthetic: z.literal(true),
    channel: z.enum(['chat', 'phone']),
    language: z.enum(['ru', 'uz', 'en']),
    lines: z.array(line).min(2).max(100),
    source: z
      .string()
      .regex(/^[a-z0-9_]{1,64}$/)
      .optional(),
    version: z.number().int().positive().optional(),
    expires: z.number().int().positive().optional(),
  })
  .refine((s) => !!s.source === !!s.version);
const finding = z.strictObject({
  criterion: z.enum(QA_CRITERIA),
  evidence: z.string(),
  value: z.number().int().min(0).max(2),
  confidence: z.number().min(0).max(1),
  advice: z.string().trim().min(1).max(300),
});
const conclusion = z.strictObject({ text: z.string().trim().min(1).max(300), source: z.string() });
const draft = z.strictObject({
  issue: conclusion,
  actions: z.array(conclusion).max(8),
  promises: z.array(conclusion).max(8),
  concerns: z.array(conclusion).max(8),
  findings: z.array(finding).length(QA_CRITERIA.length),
});

export type TrainingDialogue = z.infer<typeof dialogue>;
type Pending = { status: 'manual' | 'disabled' | 'stale' };
type Suggestion = { status: 'draft'; model: string; analysis: z.infer<typeof draft>; score: number | null };
type Result = Pending | Suggestion;

/** Только учебный стенд. Нет доступа к базе, инструментам, сети или публикации оценок. */
export function trainingLab(
  allowed: () => boolean,
  model: string,
  run: (sample: TrainingDialogue, signal: AbortSignal) => Promise<unknown>,
  options: {
    maxRuns?: number;
    ttlMs?: number;
    timeoutMs?: number;
    parallel?: number;
    maxQueue?: number;
    clock?: () => number;
  } = {},
) {
  const jobs = new Map<string, { result: Promise<Result>; expires: number }>();
  const sources = new Map<string, { version: number; key: string; expires: number }>();
  const clock = options.clock ?? Date.now;
  const waiting: Array<() => void> = [];
  const controllers = new Set<AbortController>();
  let runs = 0,
    active = 0,
    generation = 0;
  function clear() {
    generation++;
    jobs.clear();
    sources.clear();
    for (const c of controllers) c.abort();
    for (const release of waiting.splice(0)) release();
  }
  function purge() {
    for (const [key, value] of jobs) if (value.expires <= clock()) jobs.delete(key);
  }
  async function analyse(sample: TrainingDialogue): Promise<Result> {
    const ids = new Map(sample.lines.map((l) => [l.id, l.speaker]));
    if (!allowed()) return { status: 'disabled' };
    try {
      const controller = new AbortController();
      controllers.add(controller);
      const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 10000);
      let output: unknown;
      try {
        output = await Promise.race([
          run(sample, controller.signal),
          new Promise<null>((resolve) => controller.signal.addEventListener('abort', () => resolve(null), { once: true })),
        ]);
      } finally {
        clearTimeout(timer);
        controllers.delete(controller);
      }
      const parsed = draft.safeParse(output);
      if (!allowed()) return { status: 'disabled' };
      if (!parsed.success) return { status: 'manual' };
      const analysis = parsed.data;
      if (
        ids.get(analysis.issue.source) !== 'client' ||
        analysis.concerns.some((i) => ids.get(i.source) !== 'client') ||
        [...analysis.actions, ...analysis.promises].some((i) => ids.get(i.source) !== 'staff') ||
        analysis.findings.some((f) => ids.get(f.evidence) !== 'staff' || f.confidence < 0.8) ||
        new Set(analysis.findings.map((f) => f.criterion)).size !== QA_CRITERIA.length
      )
        return { status: 'manual' };
      const values = QA_CRITERIA.map((c) => analysis.findings.find((f) => f.criterion === c)!.value);
      return { status: 'draft', analysis, model, score: gradeReview(values, false) };
    } catch {
      return { status: 'manual' };
    }
  }
  async function enqueue(sample: TrainingDialogue, epoch: number): Promise<Result> {
    if (active >= (options.parallel ?? 2)) await new Promise<void>((release) => waiting.push(release));
    if (epoch !== generation || !allowed()) {
      waiting.shift()?.();
      return { status: 'disabled' };
    }
    active++;
    try {
      const check = (): Pending | null => {
        if (epoch !== generation || !allowed()) return { status: 'disabled' };
        if (sample.source && sources.get(sample.source)?.version !== sample.version) return { status: 'stale' };
        if ((sample.expires ?? Infinity) <= clock()) return { status: 'manual' };
        return null;
      };
      const result = check() ?? (await analyse(sample));
      return check() ?? result;
    } finally {
      active--;
      waiting.shift()?.();
    }
  }
  const submit = async (input: unknown): Promise<Result> => {
    if (!allowed()) {
      clear();
      return { status: 'disabled' };
    }
    purge();
    const parsed = dialogue.safeParse(input);
    if (!parsed.success) return { status: 'manual' };
    const sample = parsed.data;
    // Неразборчивые голоса и неполные данные не резервируют номер версии.
    const ids = new Map(sample.lines.map((l) => [l.id, l.speaker]));
    if (
      ids.size !== sample.lines.length ||
      !sample.lines.some((l) => l.speaker === 'client') ||
      !sample.lines.some((l) => l.speaker === 'staff')
    )
      return { status: 'manual' };
    if (
      sample.channel === 'phone' &&
      sample.lines.some((l, i) => l.from === undefined || !l.to || l.from >= l.to || l.from < (sample.lines[i - 1]?.to ?? 0))
    )
      return { status: 'manual' };

    if ((sample.expires ?? Infinity) <= clock()) return { status: 'manual' };
    const key = createHash('sha256').update(JSON.stringify(sample)).digest('hex');
    if (sample.source && sample.version) {
      const previous = sources.get(sample.source);
      if (previous && (previous.version > sample.version || (previous.version === sample.version && previous.key !== key)))
        return { status: 'stale' };
      if (previous && previous.expires < (sample.expires ?? Infinity)) return { status: 'manual' };
      if (previous && previous.version < sample.version) jobs.delete(previous.key);
      if (!previous && sources.size >= (options.maxRuns ?? 500)) return { status: 'manual' };
      sources.set(sample.source, { version: sample.version, key, expires: sample.expires ?? Infinity });
    }
    const current = jobs.get(key);
    if (current) return current.result;
    if (runs >= (options.maxRuns ?? 500) || waiting.length >= (options.maxQueue ?? 100) || (options.parallel ?? 2) < 1)
      return { status: 'manual' };
    runs++;
    const entry = { result: enqueue(parsed.data, generation), expires: sample.expires ?? Infinity };
    jobs.set(key, entry);
    const result = await entry.result;
    if (jobs.get(key) === entry) {
      if (result.status !== 'draft') jobs.delete(key);
      else entry.expires = Math.min(entry.expires, clock() + (options.ttlMs ?? 300000));
    }
    return result;
  };
  return Object.assign(submit, {
    clear,
    purge,
    stats: () => {
      purge();
      return { runs, active, queued: waiting.length, stored: jobs.size };
    },
  });
}

const assessment = z
  .strictObject({ values: z.array(z.number().int().min(0).max(2)).length(QA_CRITERIA.length), critical: z.boolean() })
  .nullable();
const name = z.string().trim().min(1).max(80);
const control = z.strictObject({
  id: name,
  synthetic: z.literal(true),
  channel: z.enum(['chat', 'phone']),
  language: z.enum(['ru', 'uz', 'en']),
  prediction: assessment,
  linksValid: z.boolean(),
  speakersValid: z.boolean(),
  privacyValid: z.boolean(),
  model: name,
  rules: z.number().int().positive(),
  instruction: name,
  dataset: name,
});

/** Локальный учебный протокол. До решения не показывает ни чужих оценок, ни подсказки. */
export function blindTrainingReview(input: unknown) {
  const { model, rules, instruction, dataset, ...sample } = control.parse(input);
  const votes = new Map<string, z.infer<typeof assessment>>();
  let done = false;
  return {
    vote(reviewer: string, value: unknown) {
      const id = name.parse(reviewer);
      if (done || votes.has(id)) throw new Error('Повторная оценка');
      votes.set(id, assessment.parse(value));
      if (votes.size === 1) return { status: 'waiting' } as const;
      const [first, second, adjudicated] = votes.values();
      if (votes.size === 2 && JSON.stringify(first) !== JSON.stringify(second)) return { status: 'disputed' } as const;
      done = true;
      return {
        status: 'done',
        versions: { model, rules, instruction, dataset },
        adjudicator: votes.size === 3 ? id : undefined,
        result: { ...sample, first, second, adjudicated, reviewers: [...votes.keys()].slice(0, 2) },
      } as const;
    },
  };
}
