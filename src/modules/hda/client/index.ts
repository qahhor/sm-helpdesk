import 'server-only';
import { type AiEnv, EnvError, parseAiEnv } from '@/env';
import { AI_MODELS } from '../pref';
import { createAnthropicClient } from './anthropic';
import { StubAiClient } from './stub';
import type { AiClient } from './types';

// Модуль hda: выбор клиента модели по окружению фонового процесса (план M5, решения 3 и 4). Ключ читается здесь и
// только при первом вызове: портал этот файл не вызывает, вызовы модели делают задачи фонового процесса.
// Нет ключа: null, решения работают без AI (черновик из темы обращения, перевод пишет сотрудник).

let override: { client: AiClient | null } | null = null;
let cached: { client: AiClient | null } | undefined;

export function getAiClient(): AiClient | null {
  if (override) return override.client;
  if (!cached) {
    const env = parseAiEnv(process.env);
    cached = {
      client: env.mode === 'anthropic' ? createAnthropicClient({ apiKey: env.apiKey }) : env.mode === 'stub' ? new StubAiClient() : null,
    };
  }
  return cached.client;
}

/** Модели уровней из окружения фонового процесса (AI_MODEL_FAST, AI_MODEL_QUALITY): значения по умолчанию, настройка сильнее. */
export function aiEnvModels(): Partial<Record<'fast' | 'quality', string>> {
  if (override) return {};
  const env = parseAiEnv(process.env);
  return env.mode === 'anthropic' ? env.models : {};
}

/**
 * Модели уровней из окружения только из закрытого списка AI_MODELS (план MR3, задача Н): фоновый процесс с опечаткой
 * в модели не запускается. Иначе каждый вызов получал бы http_404, а все обращения уходили бы людям.
 */
export function checkAiEnvModels(env: AiEnv): void {
  if (env.mode !== 'anthropic') return;
  const known: readonly string[] = AI_MODELS;
  const names = { fast: 'AI_MODEL_FAST', quality: 'AI_MODEL_QUALITY' } as const;
  const problems = (Object.keys(names) as (keyof typeof names)[])
    .filter((tier) => env.models[tier] !== undefined && !known.includes(env.models[tier]!))
    .map((tier) => ({ name: names[tier], reason: `модели нет в списке ${AI_MODELS.join(', ')}` }));
  if (problems.length > 0) throw new EnvError(problems);
}

/** Тесты подменяют клиента (null: модели нет). Вызов без аргумента возвращает выбор по окружению. */
export function setAiClientForTests(client?: AiClient | null): void {
  override = client === undefined ? null : { client };
  cached = undefined;
}

export type { AiClient, AiRequest, AiResult, AiUsage } from './types';
export { AiResponseError, AiUnavailableError } from './types';
