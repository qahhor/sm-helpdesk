import { afterEach, expect, test, vi } from 'vitest';
import type { Tx } from '@/db/client';
import * as db from '@/db/with-actor';
import { setLogSinkForTests } from '@/lib/log';
import * as limits from '@/modules/hdc/rate-limit';
import { createStubSearch, setSearchForTests, setSearchKeysForTests } from '@/modules/hdc/testing';
import * as signatures from '@/modules/hdk/api/signature-text';
import { searchSolutions, selectClientSuggestions } from '@/modules/hdk/api/suggest';
import * as search from '@/modules/hdk/core/search';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';

afterEach(() => {
  vi.restoreAllMocks();
  setSearchForTests(null);
  setSearchKeysForTests(null);
  setEmbedderForTests(null);
  setLogSinkForTests(null);
});

test('отказ Typesense ведёт к SQL в обеих оценках, только рабочая подсказка пишет счётчик и событие', async () => {
  const actor = { type: 'client', orgRole: 'client_user', userId: crypto.randomUUID(), orgId: crypto.randomUUID() } as const;
  const input = { text: 'акт сверки', locale: 'ru', moduleId: null } as const;
  const reader = createStubSearch();
  reader.failWith('timeout');
  const request = vi.spyOn(reader, 'searchIds');
  setSearchForTests(reader);
  setSearchKeysForTests({ client: 'stub-client-search-key', staff: 'stub-staff-search-key' });
  setEmbedderForTests(createStubEmbedder());
  const log = vi.fn();
  setLogSinkForTests(log);
  const counter = vi.spyOn(limits, 'consumeRateLimit').mockResolvedValue({ allowed: true, retryAfterSec: 0 });
  vi.spyOn(signatures, 'resolveErrorSignature').mockResolvedValue(null);
  const transactions = vi.spyOn(db, 'withActor').mockImplementation((_, run) => run({} as Tx));
  const sql = vi.spyOn(search, 'hybridSearchTx').mockResolvedValue([]);

  await selectClientSuggestions(actor, input);
  await searchSolutions(actor, { ...input, signature: null, audiences: ['clients'] }, 'preview');
  expect(request).toHaveBeenCalledTimes(2);
  expect(transactions.mock.calls.map(([ctx]) => ctx)).toEqual([actor, actor]);
  expect(counter).not.toHaveBeenCalled();
  expect(log).not.toHaveBeenCalled();

  await selectClientSuggestions(actor, input, 'live');
  expect(request).toHaveBeenCalledTimes(3);
  expect(sql.mock.calls.map(([, query]) => query.words)).toEqual([undefined, undefined, undefined]);
  expect(counter.mock.calls.map(([code]) => code)).toEqual(['ops:search-fallbacks']);
  expect(log).toHaveBeenCalledExactlyOnceWith('warn', 'search.fallback', expect.objectContaining({ reason: 'timeout' }));
});
