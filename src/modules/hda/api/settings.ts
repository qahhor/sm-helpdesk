import 'server-only';
import { requireAdmin, requireFreshAdmin } from './guards';
import { and, eq, isNull } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { readSetting, type StaffContext, writeAudit, writeSettingTx } from '@/modules/hdc/api';
import { orgFactsTx } from '@/modules/hdu/api/automation';
import { KB_ANSWER_CLARIFY_SETTING, KB_ANSWER_ENABLED_SETTING } from '@/modules/hdk/pref';
import { AI_REPLY_CHANNELS, AI_REPLY_LIMIT, AI_REPLY_LIMITS_SETTING, type AiReplyChannel, aiReplyLimitOf } from '@/modules/hdt/pref';
import { currentMonth, monthSpendTx, publicAnswerSpendTx } from '../core/runs';
import { HdaError } from '../error';
import { type CandidateConfig, candidateConfig, candidateConfigSchemas } from '../candidates/run';
import { AI_DAILY_LIMIT_MAX, AI_DAILY_LIMIT_SETTING, AI_KB_PUBLIC_BUDGET_SETTING, AI_MODELS, AI_PURPOSES, AI_SETTINGS, CANDIDATE_SETTINGS, type AiCutoffReason, type AiModel, type AiPurpose, TRIAGE_FIELDS } from '../pref';
import { aiOrgCutoffs, aiPublicCutoffs } from '../schema';
import { RESTRICTED_TOPICS } from '../topics';
import { type AiConfig, aiConfig, aiConfigSchemas } from './config';
import { aiDailyLimit, aiModelsFor, kbPublicBudgetUsd } from './run';

// Модуль hda, слой api: настройки AI (план M5, решение 13; план M5b, задача 1, FR-ADM-09, FR-AI-17). Меняет только
// администратор портала со входом не старше 15 минут, каждое изменение пишется в журнал аудита той же транзакцией
// (writeSettingTx). После смены модели администратор видит предупреждение прогнать проверочный набор (15.6).

export { HdaError, isHdaError } from '../error';

/**
 * Ошибка значения с именем поля формы (HDA2, У2): первое замечание схемы. Путь списка темы "тема, язык, номер слова"
 * даёт имя поля "тема.язык", как у поля на экране.
 */
function invalidInput(error: z.ZodError): HdaError {
  const path = error.issues[0]?.path.filter((part): part is string => typeof part === 'string') ?? [];
  return new HdaError('invalid_input', path.length > 0 ? path.slice(0, 2).join('.') : null);
}

export async function aiDailyLimitSetting(ctx: StaffContext): Promise<number> {
  requireAdmin(ctx);
  return aiDailyLimit();
}

export async function saveAiDailyLimit(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const parsed = z.strictObject({ limit: z.coerce.number().int().min(0).max(AI_DAILY_LIMIT_MAX) }).safeParse(input);
  if (!parsed.success) throw new HdaError('invalid_input');
  await withActor(ctx.actor, (tx) => writeSettingTx(tx, AI_DAILY_LIMIT_SETTING, parsed.data.limit));
}

export type AiCutoffView = { cutoffId: string; orgId: string | null; orgName: string | null; reason: AiCutoffReason; createdOn: Date };
export type AiSettingsView = AiConfig & {
  /** Модель каждой цели с учётом окружения фонового процесса. */
  effectiveModels: Record<AiPurpose, string>;
  spentUsd: number;
  cutoffs: AiCutoffView[];
};

/** Экран /agent/settings/ai: значения, модели по целям, расход за месяц и действующие отключения. */
export async function aiSettingsView(ctx: StaffContext): Promise<AiSettingsView> {
  requireAdmin(ctx);
  const config = await aiConfig();
  const effectiveModels = await aiModelsFor(AI_PURPOSES);
  const { spentUsd, cutoffs } = await withActor(ctx.actor, async (tx) => {
    const spend = await monthSpendTx(tx);
    const orgRows = await tx
      .select({ cutoffId: aiOrgCutoffs.cutoffId, orgId: aiOrgCutoffs.orgId, reason: aiOrgCutoffs.reason, createdOn: aiOrgCutoffs.createdOn })
      .from(aiOrgCutoffs)
      .where(and(eq(aiOrgCutoffs.month, currentMonth), isNull(aiOrgCutoffs.liftedOn)));
    // Отметка посетителей в своей таблице (миграция 0217, решение 0239); на экране она строка с причиной kb_public.
    const publicRows = await tx
      .select({ cutoffId: aiPublicCutoffs.cutoffId, createdOn: aiPublicCutoffs.createdOn })
      .from(aiPublicCutoffs)
      .where(and(eq(aiPublicCutoffs.month, currentMonth), isNull(aiPublicCutoffs.liftedOn)));
    const rows = [...orgRows, ...publicRows.map((r) => ({ ...r, orgId: null, reason: 'kb_public' as const }))];
    const facts = await orgFactsTx(tx, rows.flatMap((r) => (r.orgId ? [r.orgId] : [])));
    return {
      spentUsd: Math.round(spend.total * 100) / 100,
      cutoffs: rows.map((r) => ({ ...r, orgName: r.orgId ? (facts.get(r.orgId)?.name ?? null) : null })),
    };
  });
  return { ...config, effectiveModels, spentUsd, cutoffs };
}

const flag = z.union([z.literal('on'), z.literal('true'), z.literal(true)]).optional();
const generalInput = z.strictObject({
  enabled: flag,
  triageEnabled: flag,
  newOrgDefault: flag,
  minScore: z.coerce.number().pipe(aiConfigSchemas.minScore),
  monthlyBudgetUsd: z.coerce.number().pipe(aiConfigSchemas.monthlyBudgetUsd),
  userDailyLimit: z.coerce.number().pipe(aiConfigSchemas.userDailyLimit),
  orgDailyLimit: z.coerce.number().pipe(aiConfigSchemas.orgDailyLimit),
  // Доля в процентах на экране, в настройке дробью.
  cutoffPercent: z.coerce.number().int().min(1).max(100),
  triageFieldsOff: z.array(z.enum(TRIAGE_FIELDS)).max(TRIAGE_FIELDS.length).default([]),
});

/** Переключатели, порог, пределы и отключённые поля разбора: одна запись журнала на каждое изменённое значение. */
export async function saveAiSettings(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const parsed = generalInput.safeParse(input);
  if (!parsed.success) throw invalidInput(parsed.error);
  const d = parsed.data;
  const current = await aiConfig();
  const next: Omit<AiConfig, 'models' | 'restrictedTopics' | FreeKey> = {
    enabled: d.enabled !== undefined,
    triageEnabled: d.triageEnabled !== undefined,
    newOrgDefault: d.newOrgDefault !== undefined,
    minScore: d.minScore,
    monthlyBudgetUsd: d.monthlyBudgetUsd,
    userDailyLimit: d.userDailyLimit,
    orgDailyLimit: d.orgDailyLimit,
    cutoffShare: d.cutoffPercent / 100,
    triageFieldsOff: [...new Set(d.triageFieldsOff)],
  };
  await withActor(ctx.actor, async (tx) => {
    // Темы правятся своей формой: здесь их нет.
    for (const key of Object.keys(next) as (keyof typeof next)[])
      if (JSON.stringify(current[key]) !== JSON.stringify(next[key])) await writeSettingTx(tx, AI_SETTINGS[key], next[key]);
  });
}

type FreeKey = 'freeMode' | 'readActions' | 'freeShare' | 'freeDailyLimit';

const freeInput = z.strictObject({
  // Режим свободных ответов (решение 0450) и действия чтения (HG1-6, решение 0451).
  freeMode: aiConfigSchemas.freeMode,
  readActions: flag,
  // Доля тени в процентах на экране, в настройке дробью; общий суточный предел вызовов тени (HDA2, М2).
  freePercent: z.coerce.number().int().min(0).max(100),
  freeDailyLimit: z.coerce.number().pipe(aiConfigSchemas.freeDailyLimit),
});

/** Вкладка "Свободные ответы" (HDA2, М2, решение 0568): одна запись журнала на каждое изменённое значение. */
export async function saveAiFreeSettings(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const parsed = freeInput.safeParse(input);
  if (!parsed.success) throw invalidInput(parsed.error);
  const d = parsed.data;
  const current = await aiConfig();
  const next: Pick<AiConfig, FreeKey> = { freeMode: d.freeMode, readActions: d.readActions !== undefined, freeShare: d.freePercent / 100, freeDailyLimit: d.freeDailyLimit };
  await withActor(ctx.actor, async (tx) => {
    for (const key of Object.keys(next) as FreeKey[]) if (JSON.stringify(current[key]) !== JSON.stringify(next[key])) await writeSettingTx(tx, AI_SETTINGS[key], next[key]);
  });
}

const modelsInput = z.strictObject(Object.fromEntries(AI_PURPOSES.map((p) => [p, z.enum(AI_MODELS)])) as Record<AiPurpose, z.ZodEnum<{ [K in AiModel]: K }>>);

/** Модель каждой цели из закрытого списка (решение 1). Возвращает, изменилась ли хоть одна: тогда экран просит прогнать набор 15.6. */
export async function saveAiModels(ctx: StaffContext, input: unknown): Promise<{ changed: boolean }> {
  requireFreshAdmin(ctx);
  const parsed = modelsInput.safeParse(input);
  if (!parsed.success) throw invalidInput(parsed.error);
  const before = await aiModelsFor(AI_PURPOSES);
  const changed = AI_PURPOSES.some((p) => parsed.data[p] !== before[p]);
  if (changed) await withActor(ctx.actor, (tx) => writeSettingTx(tx, AI_SETTINGS.models, parsed.data));
  return { changed };
}

/** Снять отключение организации (или всех) до конца месяца: администратор со свежим входом, запись в журнал. */
export async function liftAiCutoff(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const parsed = z.strictObject({ cutoffId: z.uuid() }).safeParse(input);
  if (!parsed.success) throw new HdaError('invalid_input');
  await withActor(ctx.actor, async (tx) => {
    const lifted = { liftedOn: new Date(), liftedBy: ctx.actor.userId };
    const [orgRow] = await tx
      .update(aiOrgCutoffs)
      .set(lifted)
      .where(and(eq(aiOrgCutoffs.cutoffId, parsed.data.cutoffId), isNull(aiOrgCutoffs.liftedOn)))
      .returning({ orgId: aiOrgCutoffs.orgId, reason: aiOrgCutoffs.reason });
    // Отметка посетителей (миграция 0217): тот же идентификатор uuidv7 не встречается в двух таблицах.
    const [publicRow] = orgRow
      ? []
      : await tx
          .update(aiPublicCutoffs)
          .set(lifted)
          .where(and(eq(aiPublicCutoffs.cutoffId, parsed.data.cutoffId), isNull(aiPublicCutoffs.liftedOn)))
          .returning({ cutoffId: aiPublicCutoffs.cutoffId });
    const row = orgRow ?? (publicRow ? { orgId: null, reason: 'kb_public' as const } : undefined);
    if (!row) throw new HdaError('invalid_input');
    await writeAudit(tx, { action: 'settings.changed', objectType: 'setting', objectId: 'ai.cutoff', ...(row.orgId ? { orgId: row.orgId } : {}), diff: { lifted: parsed.data.cutoffId, reason: row.reason } });
  });
}

/** Строки поля "по одному в строке" в список: пустые и повторы отбрасываются. */
const lines = (value: unknown) => [...new Set(String(value ?? '').split(/\r?\n|,/).map((w) => w.trim()).filter(Boolean))];

/**
 * Обязательные темы (решение 17): у каждой из семи тем списки слов и сочетаний на русском, узбекском и английском.
 * Узбекский пишется латиницей или кириллицей: поиск находит обе письменности. Пустой список темы допускается: тогда
 * тему находит только флаг модели. Запись в журнал аудита.
 */
export async function saveRestrictedTopics(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  if (!input || typeof input !== 'object') throw new HdaError('invalid_input');
  const raw = input as Record<string, unknown>;
  const lists = Object.fromEntries(RESTRICTED_TOPICS.map((t) => [t, { ru: lines(raw[`${t}.ru`]), uz: lines(raw[`${t}.uz`]), en: lines(raw[`${t}.en`]) }]));
  const parsed = aiConfigSchemas.restrictedTopics.safeParse(lists);
  if (!parsed.success) throw invalidInput(parsed.error);
  await withActor(ctx.actor, (tx) => writeSettingTx(tx, AI_SETTINGS.restrictedTopics, parsed.data));
}

// --- Предел ответов Теза по виду канала (веха C4, ТЗ 19.10; ответ владельца 0269, п. 4) ---

/** Пределы по каналам для экрана: 1..3, по умолчанию 3. */
export async function aiReplyLimits(ctx: StaffContext): Promise<Record<AiReplyChannel, number>> {
  requireAdmin(ctx);
  const setting = await readSetting(AI_REPLY_LIMITS_SETTING);
  return Object.fromEntries(AI_REPLY_CHANNELS.map((c) => [c, aiReplyLimitOf(setting, c)])) as Record<AiReplyChannel, number>;
}

const replyLimitsInput = z.strictObject(
  Object.fromEntries(AI_REPLY_CHANNELS.map((c) => [c, z.coerce.number().int().min(1).max(AI_REPLY_LIMIT)])) as Record<AiReplyChannel, z.ZodCoercedNumber>,
);

/** Сохранить пределы по каналам. Запись настройки идёт в журнал аудита общим путём настроек. */
export async function saveAiReplyLimits(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const parsed = replyLimitsInput.safeParse(input);
  if (!parsed.success) throw invalidInput(parsed.error);
  await withActor(ctx.actor, (tx) => writeSettingTx(tx, AI_REPLY_LIMITS_SETTING, parsed.data));
}

// --- Кандидаты в решения (план M5c, задача 9, решения 26, 28) ---

const candidateInput = z.strictObject({
  enabled: flag,
  dailyLimit: z.coerce.number().pipe(candidateConfigSchemas.dailyLimit),
  // Пороги на экране в процентах, в настройке дробью.
  publishedPercent: z.coerce.number().min(50).max(100),
  mergePercent: z.coerce.number().min(50).max(100),
});

/** Настройки кандидатов для экрана администратора. */
export async function candidateSettingsView(ctx: StaffContext): Promise<CandidateConfig> {
  requireAdmin(ctx);
  return candidateConfig();
}

/** Выключатель, дневной предел и пороги склейки кандидатов: только администратор со свежим входом, журнал аудита. */
export async function saveCandidateSettings(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const parsed = candidateInput.safeParse(input);
  if (!parsed.success) throw invalidInput(parsed.error);
  const d = parsed.data;
  const next: CandidateConfig = { enabled: d.enabled !== undefined, dailyLimit: d.dailyLimit, publishedSimilarity: d.publishedPercent / 100, mergeSimilarity: d.mergePercent / 100 };
  const current = await candidateConfig();
  await withActor(ctx.actor, async (tx) => {
    for (const key of Object.keys(next) as (keyof CandidateConfig)[]) if (current[key] !== next[key]) await writeSettingTx(tx, CANDIDATE_SETTINGS[key], next[key]);
  });
}

// --- Ответ AI по справке (веха K4, поток Д; решение 0238) ---

/** Наибольший месячный предел расходов посетителей, как у чтения настройки (kbPublicBudgetUsd). */
const KB_PUBLIC_BUDGET_MAX = 100_000;

const kbAnswerInput = z.strictObject({
  enabled: flag,
  // Уточняющий вопрос на расплывчатый запрос (решение 0510): на production включается после прогона eval:kb с ключом.
  clarify: flag,
  publicBudgetUsd: z.coerce.number().min(0).max(KB_PUBLIC_BUDGET_MAX),
});

export type KbAnswerSettingsView = { enabled: boolean; clarify: boolean; publicBudgetUsd: number; publicSpentUsd: number };

/** Экран настроек ответа AI по справке: включение, месячный предел посетителей и их расход за текущий месяц. */
export async function kbAnswerSettingsView(ctx: StaffContext): Promise<KbAnswerSettingsView> {
  requireAdmin(ctx);
  const [enabled, clarify, publicBudgetUsd, spent] = await Promise.all([
    readSetting(KB_ANSWER_ENABLED_SETTING),
    readSetting(KB_ANSWER_CLARIFY_SETTING),
    kbPublicBudgetUsd(),
    withActor(ctx.actor, (tx) => publicAnswerSpendTx(tx)),
  ]);
  return { enabled: enabled === true, clarify: clarify === true, publicBudgetUsd, publicSpentUsd: Math.round(spent * 100) / 100 };
}

/**
 * Включение ответа AI по справке (kb.answer_enabled) и месячный предел расходов посетителей (ai.kb_public_budget_usd):
 * только администратор со свежим входом. Каждое изменённое значение пишет запись журнала аудита той же транзакцией
 * (writeSettingTx); без изменений записей нет. Снятая отметка выключает ответ и для клиентов, и для посетителей.
 */
export async function saveKbAnswerSettings(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const parsed = kbAnswerInput.safeParse(input);
  if (!parsed.success) throw invalidInput(parsed.error);
  const current = await kbAnswerSettingsView(ctx);
  const enabled = parsed.data.enabled !== undefined;
  const clarify = parsed.data.clarify !== undefined;
  const budget = parsed.data.publicBudgetUsd;
  await withActor(ctx.actor, async (tx) => {
    if (budget !== current.publicBudgetUsd) await writeSettingTx(tx, AI_KB_PUBLIC_BUDGET_SETTING, budget);
    if (enabled !== current.enabled) await writeSettingTx(tx, KB_ANSWER_ENABLED_SETTING, enabled);
    if (clarify !== current.clarify) await writeSettingTx(tx, KB_ANSWER_CLARIFY_SETTING, clarify);
  });
}
