import { afterEach, expect, test } from 'vitest';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { apiFlow } from './helpers/api-docs';

// План HDK3, часть В: большая спецификация одной транзакцией на действие. Предел 200 методов проверен отдельным замером (отчёт HDK3).

afterEach(() => setJobQueueForTests(null));

test('60 методов загружаются, согласуются и публикуются', async () => {
  setJobQueueForTests(new MemoryJobQueue());
  const { release } = await apiFlow();

  expect(await release('1.0', Array.from({ length: 60 }, (_, i) => ({ path: `/method${i}`, summary: `Метод номер ${i}`, tag: `Группа ${i % 10}` })))).toMatchObject({ status: 'published', methods: 60, updated: 61 });
}, 240_000);
