import 'server-only';
import { env } from '@/env';
import { createStubEmbedder } from './stub';
import { createTeiEmbedder } from './tei';
import type { EmbeddingProvider } from './types';

// Выбор реализации векторов по окружению (план M5, решение 6): EMBEDDINGS=tei и EMBEDDINGS_URL, иначе заглушка.

let override: EmbeddingProvider | null = null;
let real: EmbeddingProvider | undefined;
let teiUrl: string | undefined;

export function getEmbedder(): EmbeddingProvider {
  if (override) return override;
  if (!real) {
    teiUrl = env.EMBEDDINGS === 'tei' ? env.EMBEDDINGS_URL : undefined;
    real = teiUrl ? createTeiEmbedder({ url: teiUrl }) : createStubEmbedder();
  }
  return real;
}

/** Для проверки /info годится только адрес, с которым создан штатный клиент /embed. */
export function configuredTeiUrl(provider: EmbeddingProvider): string | undefined {
  return !override && provider === real ? teiUrl : undefined;
}

/** Тесты подменяют реализацию (null возвращает настоящую). */
export function setEmbedderForTests(provider: EmbeddingProvider | null): void {
  override = provider;
}

export { EMBEDDING_DIMENSIONS, type EmbeddingProvider, EmbeddingUnavailableError } from './types';
