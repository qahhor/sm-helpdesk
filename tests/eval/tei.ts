import { configuredTeiUrl, type EmbeddingProvider } from '@/modules/hdk/embeddings';
import { teiRevision } from './vectors';

export async function confirmModel(provider: EmbeddingProvider) {
  const url = configuredTeiUrl(provider);
  if (!url || provider.name !== 'tei' || provider.dimensions !== 1024)
    throw new Error('Для приёмки нужен локальный TEI с BGE-M3');
  try {
    const response = await fetch(new URL('/info', url), { signal: AbortSignal.timeout(5000), redirect: 'error' });
    if (response.ok) return teiRevision(await response.json());
  } catch {
    // Ошибки сети и разбора могут содержать адрес сервиса.
  }
  throw new Error('TEI недоступен или не подтвердил версию BGE-M3');
}
