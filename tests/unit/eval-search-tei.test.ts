import { expect, test, vi } from 'vitest';
import { getEmbedder, setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { confirmModel } from '../eval/tei';

vi.mock('@/env', () => ({ env: { EMBEDDINGS: 'tei', EMBEDDINGS_URL: 'http://tei:8080' } }));

test('доступный /info не даёт допуск подменённому клиенту с именем tei и размерностью 1024', async () => {
  const model_sha = 'a'.repeat(40);
  const send = vi.fn(async () => Response.json({ model_id: 'BAAI/bge-m3', model_sha }));
  vi.stubGlobal('fetch', send);
  try {
    expect(await confirmModel(getEmbedder())).toBe(model_sha);
    expect(send).toHaveBeenCalledWith(new URL('http://tei:8080/info'), expect.objectContaining({ redirect: 'error' }));
    setEmbedderForTests({ ...createStubEmbedder(), name: 'tei' });
    await expect(confirmModel(getEmbedder())).rejects.toThrow(/TEI/);
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    setEmbedderForTests(null);
    vi.unstubAllGlobals();
  }
});
