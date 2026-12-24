import { channel } from 'node:diagnostics_channel';
import { expect, test, vi } from 'vitest';
import type { Tx } from '@/db/client';
import * as db from '@/db/with-actor';
import * as hdc from '@/modules/hdc/api';
import { similarIdeas } from '@/modules/hdi/api/similar';
import * as suggest from '@/modules/hdk/api/suggest';
import * as words from '@/modules/hdk/core/word-search';

test('профиль похожих идей разделяет слова, вектор, гибридный поиск и карточки без передачи текста', async () => {
  vi.useFakeTimers();
  const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  const stages = channel('hdi.similar.stage');
  const events: unknown[] = [];
  const record = (event: unknown) => { events.push(event); };
  const actor = { type: 'client', orgRole: 'client_user', userId: crypto.randomUUID(), orgId: crypto.randomUUID() } as const;
  const tx = { async execute() { await delay(3); return { rows: [] }; } } as unknown as Tx;
  stages.subscribe(record);
  try {
    vi.spyOn(hdc, 'consumeRateLimit').mockResolvedValue({ allowed: true, retryAfterSec: 0 });
    vi.spyOn(db, 'withActor').mockImplementation((_actor, fn) => fn(tx));
    vi.spyOn(words, 'typesenseWords').mockImplementation(async () => { await delay(5); return null; });
    vi.spyOn(suggest, 'queryVector').mockImplementation(async () => { await delay(8); return null; });
    const pending = similarIdeas({ actor }, { text: 'данные не для журнала', locale: 'ru' });
    await vi.runAllTimersAsync();
    expect(await pending).toEqual([]);
    // Слова и вектор независимы, поэтому время поиска равно 8 + 3, без прибавки 5.
    expect(events).toEqual([
      { stage: 'typesenseWords', ms: 5 }, { stage: 'queryVector', ms: 8 }, { stage: 'hybridIdeaSearchTx', ms: 3 },
      { stage: 'searchIdeaDocuments', ms: 11 }, { stage: 'ideaCardsTx', ms: 0 },
    ]);
  } finally {
    stages.unsubscribe(record);
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});
