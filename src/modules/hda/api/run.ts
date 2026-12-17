import 'server-only';
import type { Tx } from '@/db/client';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { env } from '@/env';
import { logEvent } from '@/lib/log';
import { readSetting } from '@/modules/hdc/api';
import { aiEnvModels, getAiClient } from '../client';
import { STUB_MODEL } from '../client/stub';
import { type AiRequest, AiResponseError, AiUnavailableError, type AiUsage } from '../client/types';
import { activeCutoffTx, callsTodayTx, firstLineCallsTodayTx, freeAnswerCallsAllTodayTx, freeAnswerCallsTodayTx, insertRunTx, lockSpendTx, type PriorRun, priorRunTx, releaseReservationTx, reserveSpendTx } from '../core/runs';
import { AI_DAILY_LIMIT_DEFAULT, AI_DAILY_LIMIT_MAX, AI_DAILY_LIMIT_SETTING, AI_KB_PUBLIC_BUDGET_DEFAULT_USD, AI_KB_PUBLIC_BUDGET_SETTING, AI_BUDGET_WARN_SHARE, AI_CACHED_PURPOSES, AI_CLIENT_PURPOSES, AI_FREE_ANSWER_ORG_DAILY_LIMIT, AI_NO_THINKING_PURPOSES, AI_USER_HOURLY_LIMIT, AI_USER_HOURLY_PURPOSES, AI_USER_LIMIT_PURPOSES, AI_SETTINGS, type AiPurpose, modelForPurpose } from '../pref';
import { costUsd, echoesSystemPrompt, inputHash } from '../util';
import { type AiConfig, aiConfig } from './config';

// Модуль hda, слой api: один вызов модели с учётом (план M5, задача 5, решения 2, 3, 13; план M5b, задача 1, решения 1,
// 2, 11, 12). Порядок:
//   1. нет клиента (нет ключа): unavailable, модель не вызывается, строки журнала нет;
//   2. пределы: месячный предел расходов на все цели (или отключение всех задачей ai.budget) с резервом оценки вызова
//      под блокировкой (план MR3, задача Д: параллельные вызовы не проходят проверку вместе); у первой линии и разбора
//      отключение организации, предел 20 в час на пользователя (ТЗ 14.5) и суточные пределы на пользователя и организацию, у остальных целей суточный предел 300.
//      Исчерпан: limited, строка журнала без модели и токенов;
//   3. повтор того же входа в организации за 24 часа: repeated, модель не вызывается, вызывающий повторяет прошлый выбор;
//   4. вызов вне транзакции базы модели, выбранной по цели (настройка ai.models, окружение, значение по умолчанию),
//      затем строка журнала: модель из ответа, токены, стоимость по цене этой модели, время, итог, без текста.
// Ответ, в котором есть восемь слов подряд из системной подсказки, считается ответом не по правилам (prompt_echo).
// Сбой модели (нет ответа, ответ не прошёл схему, отказ) записывается и бросается дальше: вызывающий решает, что делать
// (задача повторяет вызов, первая линия передаёт обращение сотруднику). Отказ модели не ломает ни одной страницы.

export type LimitKind = 'budget' | 'cutoff' | 'user' | 'org' | 'daily';
export type AiRunOutcome<T> =
  | { status: 'ok'; value: T; runId: string; model: string }
  | { status: 'limited'; limit: LimitKind }
  | { status: 'unavailable' }
  | { status: 'repeated'; runId: string; prior: PriorRun };

export type RunInput<T> = Omit<AiRequest<T>, 'model'> & {
  purpose: AiPurpose;
  orgId: string | null;
  refId: string | null;
  ticketId?: string | null;
  /** Чей предел расходует вызов: автор текста у первой линии, разбора и благодарности, сотрудник у перевода сообщения. */
  userId?: string | null;
  /** Повтор не вызывает модель (решение 12): ищется по HMAC данных запроса в организации. */
  detectRepeat?: boolean;
  /** Что ещё, кроме данных, делает вход другим для повтора (первая линия: приоритет, независимая проверка M5b, I1). */
  repeatKey?: string;
  /** Можно ли повторить прошлый выбор (первая линия: не после "Не помогло", HDA2, Б3). Нет: обычный вызов модели. */
  repeatUsable?: (prior: PriorRun) => Promise<boolean>;
};

/** Суточный предел вызовов из настройки администратора; нет настройки или она неверна: 300 (решение 13). */
export async function aiDailyLimit(): Promise<number> {
  const value = await readSetting(AI_DAILY_LIMIT_SETTING);
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= AI_DAILY_LIMIT_MAX ? value : AI_DAILY_LIMIT_DEFAULT;
}

/** Модель цели по настройке ai.models и окружению фонового процесса (решение 1). */
export async function aiModelFor(purpose: AiPurpose): Promise<string> {
  const setting = await readSetting(AI_SETTINGS.models);
  return modelForPurpose(purpose, setting && typeof setting === 'object' ? (setting as Record<string, unknown>) : {}, aiEnvModels());
}

/** Модели нескольких целей одним чтением настройки (проверка качества, Q3). */
export async function aiModelsFor<P extends AiPurpose>(purposes: readonly P[]): Promise<Record<P, string>> {
  const setting = await readSetting(AI_SETTINGS.models);
  const models = setting && typeof setting === 'object' ? (setting as Record<string, unknown>) : {};
  const env = aiEnvModels();
  return Object.fromEntries(purposes.map((p) => [p, modelForPurpose(p, models, env)] as const)) as Record<P, string>;
}

/**
 * Месячный предел ответов справки посетителям из настройки администратора; нет настройки или она неверна: 100
 * долларов (решение ТЗ 81).
 */
export async function kbPublicBudgetUsd(): Promise<number> {
  const value = await readSetting(AI_KB_PUBLIC_BUDGET_SETTING);
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100_000 ? value : AI_KB_PUBLIC_BUDGET_DEFAULT_USD;
}

/**
 * Оценка стоимости вызова для резерва (план MR3, задача Д): вход по длине текста (знак на три, с запасом против
 * настоящего счёта токенов), выход по пределу токенов цели. Цена модели из pref.ts.
 */
export function estimateCallUsd(model: string, input: { system: string; data: string; maxTokens: number }): number {
  return costUsd(model, { inputTokens: Math.ceil((input.system.length + input.data.length) / 3), outputTokens: input.maxTokens });
}

/**
 * Какой предел исчерпан для этого вызова (решение 11); иначе резерв оценки вызова в счётчике месяца (план MR3,
 * задача Д): проверка расхода и резерв одной транзакцией под блокировкой.
 */
async function exhausted(
  system: SystemActor,
  input: { purpose: AiPurpose; orgId: string | null; userId: string | null; estimateUsd: number },
  known?: AiConfig,
): Promise<{ limit: LimitKind } | { reservationId: string }> {
  // Ответ посетителю (веха K4, решение 14 плана K4): только свой месячный предел, общий предел и отключения помощника
  // его не касаются. Частоту держит точка входа.
  if (input.purpose === 'kb_answer_public') {
    const budget = await kbPublicBudgetUsd();
    return withActor(system, (tx) => reserveSpendTx(tx, { scope: 'public', orgId: null, estimateUsd: input.estimateUsd, budgetUsd: budget, orgShare: null }));
  }
  const config = known ?? (await aiConfig());
  // Доля организации проверяется сразу у целей, которые отключение организации останавливает (первая линия, разбор,
  // ответ по справке), и только от 80% общего предела, как у задачи ai.budget.
  const orgShare = { limitUsd: config.monthlyBudgetUsd * config.cutoffShare, fromTotalUsd: config.monthlyBudgetUsd * AI_BUDGET_WARN_SHARE };
  const reserve = (tx: Tx, share: boolean) =>
    reserveSpendTx(tx, { scope: 'assistant', orgId: input.orgId, purpose: input.purpose, userId: input.userId, estimateUsd: input.estimateUsd, budgetUsd: config.monthlyBudgetUsd, orgShare: share ? orgShare : null });
  // Ответ клиенту по справке: общий месячный предел и отключения, без суточных пределов (частоту 20 в час держит
  // точка входа).
  if (input.purpose === 'kb_answer')
    return withActor(system, async (tx) => {
      const cutoff = await activeCutoffTx(tx, input.orgId);
      if (cutoff === 'all') return { limit: 'budget' as const };
      if (cutoff === 'org') return { limit: 'cutoff' as const };
      return reserve(tx, true);
    });
  // Тень свободных ответов (решение 0450): отключения и доля организации, свой суточный предел на организацию, без
  // общего предела 300 и пределов клиента (HDA1, решение 0564).
  if (input.purpose === 'free_answer')
    return withActor(system, async (tx) => {
      // Подсчёт и резерв под одной блокировкой: идущие вызовы тени тоже в счёте (HDA2, К1).
      await lockSpendTx(tx, 'assistant');
      const cutoff = await activeCutoffTx(tx, input.orgId);
      if (cutoff === 'all') return { limit: 'budget' as const };
      if (cutoff === 'org') return { limit: 'cutoff' as const };
      if (input.orgId && (await freeAnswerCallsTodayTx(tx, input.orgId)) >= AI_FREE_ANSWER_ORG_DAILY_LIMIT) return { limit: 'org' as const };
      // Общий суточный предел тени (HDA2, М2, ответ владельца на вопрос 7): 600 по умолчанию, настройка.
      if ((await freeAnswerCallsAllTodayTx(tx)) >= config.freeDailyLimit) return { limit: 'daily' as const };
      return reserve(tx, true);
    });
  // Перевод строк интерфейса из консоли (HDA1, часть В, решение 0564): месячный предел и отключение всех, без суточного
  // предела 300. Один запуск это до полутора сотен пачек: в пределе 300 он останавливался бы на середине и до конца
  // суток оставлял сотрудников без черновиков и переводов (проверка HDA1 16.12).
  if (input.purpose === 'ui_translation')
    return withActor(system, async (tx) => ((await activeCutoffTx(tx, input.orgId)) === 'all' ? { limit: 'budget' as const } : reserve(tx, false)));
  const firstLine = AI_USER_LIMIT_PURPOSES.includes(input.purpose);
  // Суточный предел читается до транзакции (проверка качества, Q11): чтение настройки открывает свою транзакцию.
  const dailyLimit = firstLine ? 0 : await aiDailyLimit();
  return withActor(system, async (tx) => {
    // Подсчёт пределов и резерв под одной блокировкой: открытые резервы идущих вызовов в счёте (HDA2, К1, решение 0568).
    await lockSpendTx(tx, 'assistant');
    const cutoff = await activeCutoffTx(tx, input.orgId);
    if (cutoff === 'all') return { limit: 'budget' as const };
    // Отключённая организация не попадает во вход модели ни одной целью: черновик решения, кандидат, переводы по её
    // данным тоже (HDA2, Б9). Цели без организации отключение организации не касается.
    if (cutoff === 'org') return { limit: 'cutoff' as const };
    if (!firstLine) return (await callsTodayTx(tx)) >= dailyLimit ? { limit: 'daily' as const } : reserve(tx, false);
    const used = await firstLineCallsTodayTx(tx, input);
    // 20 в час на пользователя (ТЗ 14.5) и дополнительный суточный предел из настройки (решение 11 плана M5b).
    // Перевод сообщения в часовой предел не входит: его запускает сотрудник (решение 0168).
    const hourly = AI_USER_HOURLY_PURPOSES.includes(input.purpose) && used.userHour >= AI_USER_HOURLY_LIMIT;
    if (input.userId && (hourly || used.user >= config.userDailyLimit)) return { limit: 'user' as const };
    // Предел организации только у целей клиента: переводы и сводка сотрудника его не тратят и в него не упираются.
    if (input.orgId && AI_CLIENT_PURPOSES.includes(input.purpose) && used.org >= config.orgDailyLimit) return { limit: 'org' as const };
    return reserve(tx, true);
  });
}

/** Итог вызова для черновиков и переводов (M5): без повтора и подробностей предела. */
export type RunOutcome<T> = { status: 'ok'; value: T } | { status: 'limited' } | { status: 'unavailable' };

/** Вызов для целей M5 и M7: тот же учёт и пределы, итог в прежнем виде. */
export async function runAi<T>(system: SystemActor, input: Omit<RunInput<T>, 'detectRepeat'>): Promise<RunOutcome<T>> {
  const outcome = await callAi<T>(system, input);
  if (outcome.status === 'ok') return { status: 'ok', value: outcome.value };
  if (outcome.status === 'repeated') throw new Error('hda: повтор без detectRepeat');
  return outcome.status === 'limited' ? { status: 'limited' } : { status: 'unavailable' };
}

/** Вызов модели с учётом, пределами и повтором (план M5b, задача 1). */
export async function callAi<T>(system: SystemActor, input: RunInput<T>): Promise<AiRunOutcome<T>> {
  const client = getAiClient();
  if (!client) return { status: 'unavailable' };
  const base = { orgId: input.orgId, refId: input.refId, purpose: input.purpose, ticketId: input.ticketId ?? null, userId: input.userId ?? null };
  const none = { model: null, inputTokens: 0, outputTokens: 0, costUsd: 0, latencyMs: 0, errorCode: null };
  const model = await aiModelFor(input.purpose);
  // Повтор того же входа проверяется до пределов (HDA2, М10): он бесплатен, и исчерпанный предел не должен превращать
  // его в передачу ai_limit. Отключения при этом действуют: повтор у отключённой организации тоже limited.
  const hash = input.detectRepeat && input.orgId ? inputHash(input.repeatKey ? `${input.repeatKey}\n${input.data}` : input.data, env.ENCRYPTION_KEY) : null;
  if (hash && input.orgId) {
    const orgId = input.orgId;
    const prior = await withActor(system, async (tx) => ((await activeCutoffTx(tx, orgId)) === null ? priorRunTx(tx, { orgId, purpose: input.purpose, inputHash: hash }) : null));
    if (prior && (!input.repeatUsable || (await input.repeatUsable(prior)))) {
      const runId = await withActor(system, (tx) => insertRunTx(tx, { ...base, ...none, outcome: 'repeated', inputHash: hash }));
      return { status: 'repeated', runId, prior };
    }
  }
  const checked = await exhausted(system, { purpose: input.purpose, orgId: input.orgId, userId: input.userId ?? null, estimateUsd: estimateCallUsd(model, input) });
  if ('limit' in checked) {
    const limit = checked.limit;
    // Код предела в строке журнала: задача ai.budget видит отказы по бюджету (HDA2, Б2).
    await withActor(system, (tx) => insertRunTx(tx, { ...base, ...none, outcome: 'limited', errorCode: limit }));
    logEvent('warn', 'ai.limited', { purpose: input.purpose, limit });
    return { status: 'limited', limit };
  }
  const { reservationId } = checked;
  // Строка журнала и снятие резерва одной транзакцией: стоимость в счётчик добавляет триггер на hda_runs.
  const settle = (row: Parameters<typeof insertRunTx>[1]) =>
    withActor(system, async (tx) => {
      await releaseReservationTx(tx, reservationId);
      return insertRunTx(tx, row);
    });
  // Заглушка считается по цене выбранной модели: учёт расходов проверяется и без ключа.
  const priced = (answered: string, usage: AiUsage) => costUsd(answered === STUB_MODEL ? model : answered, usage);
  // В журнале вход целиком: без кеша, записанный и прочитанный кеш (HDA2, М8); стоимость считает их по своим ценам.
  const tokens = (usage: AiUsage) => ({ inputTokens: usage.inputTokens + (usage.cacheWriteTokens ?? 0) + (usage.cacheReadTokens ?? 0), outputTokens: usage.outputTokens });
  const started = Date.now();
  let answered: Awaited<ReturnType<typeof client.complete<T>>> | null = null;
  try {
    const result = await client.complete({
      model,
      system: input.system,
      data: input.data,
      schema: input.schema,
      maxTokens: input.maxTokens,
      ...(input.structured ? { structured: true } : {}),
      ...(input.effort ? { effort: input.effort } : {}),
      ...(input.timeoutMs ? { timeoutMs: input.timeoutMs } : {}),
      ...(AI_CACHED_PURPOSES.includes(input.purpose) ? { cache: true } : {}),
      ...(AI_NO_THINKING_PURPOSES.includes(input.purpose) ? { thinking: 'off' as const } : {}),
    });
    // Ответ, повторяющий системную подсказку, не принимается (волна 7, S-T): токены потрачены и записаны, как у
    // ответа не по схеме.
    if (echoesSystemPrompt(result.value, input.system)) throw new AiResponseError('prompt_echo', result.model, result.usage);
    answered = result;
  } catch (error) {
    const latencyMs = Date.now() - started;
    if (error instanceof AiResponseError)
      await settle({ ...base, model: error.model, ...tokens(error.usage), costUsd: priced(error.model, error.usage), latencyMs, outcome: 'invalid_response', errorCode: error.code });
    else await settle({ ...base, ...none, latencyMs, outcome: 'failed', errorCode: error instanceof AiUnavailableError ? error.code : 'unexpected' });
    logEvent('warn', 'ai.failed', { purpose: input.purpose, code: error instanceof AiResponseError || error instanceof AiUnavailableError ? error.code : 'unexpected' });
    throw error;
  }
  // Запись удачного вызова вне ветки сбоев (HDA2, К9): сбой записи не превращает оплаченный ответ в failed с нулевой
  // стоимостью и не передаёт обращение. Одна повторная попытка; не удалась: ошибка дальше, резерв держит деньги в
  // счёте до снятия задачей ai.budget.
  const row = { ...base, model: answered.model, ...tokens(answered.usage), costUsd: priced(answered.model, answered.usage), latencyMs: Date.now() - started, outcome: 'ok' as const, errorCode: null, inputHash: hash };
  let runId: string;
  try {
    runId = await settle(row);
  } catch (error) {
    logEvent('warn', 'ai.settle_retry', { purpose: input.purpose, code: error instanceof Error ? error.name : 'unexpected' });
    runId = await settle(row);
  }
  return { status: 'ok', value: answered.value, runId, model: answered.model };
}
