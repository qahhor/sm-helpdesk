import { afterEach, expect, test, vi } from 'vitest';
import { createKotibAi, getTranscriber, MemoryTranscriber, setTranscriberForTests } from '@/modules/hdh/transcriber';

// Веха C7, поток А (CH-50; ответы владельца 0272, пункты 2-4; решение 0273): интерфейс сервиса расшифровки.
// Источник один: поток байт и тип содержимого. Ответ: текст и необязательный итог. Настоящая реализация KotibAI до
// описания его MCP отвечает "не подключён" и ни одного сетевого запроса не делает.

const bytes = (n: number) => new Uint8Array(n).fill(7);

function streamOf(...chunks: Uint8Array[]): { body: ReadableStream<Uint8Array>; cancelled: () => boolean } {
  let cancelled = false;
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks[i++];
      if (next) controller.enqueue(next);
      else controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  return { body, cancelled: () => cancelled };
}

afterEach(() => {
  setTranscriberForTests(null);
  vi.restoreAllMocks();
});

test('заглушка: читает поток целиком, отдаёт заданный текст и итог, считает вызовы', async () => {
  const memory = new MemoryTranscriber();
  memory.text = 'Здравствуйте, у меня не печатается чек.';
  memory.summary = 'Клиент сообщил о проблеме с печатью чека.';
  memory.durationS = 42;
  const source = streamOf(bytes(10), bytes(5));
  const out = await memory.transcribe({ body: source.body, contentType: 'audio/ogg' }, { language: 'ru' });
  expect(out).toEqual({ ok: true, text: memory.text, summary: memory.summary, language: 'ru', durationS: 42 });
  expect(memory.calls).toEqual([{ contentType: 'audio/ogg', bytes: 15, language: 'ru' }]);
});

test('заглушка: отказ по требованию и предел размера', async () => {
  const memory = new MemoryTranscriber();
  memory.failWith = 'failed';
  expect(await memory.transcribe({ body: streamOf(bytes(3)).body, contentType: 'audio/mpeg' }, { language: null })).toEqual({ ok: false, reason: 'failed' });
  memory.failWith = null;
  memory.maxBytes = 4;
  expect(await memory.transcribe({ body: streamOf(bytes(3), bytes(3)).body, contentType: 'audio/mpeg' }, { language: null })).toEqual({ ok: false, reason: 'too_large' });
});

test('настоящая реализация: "не подключён", без сетевых запросов и без чтения потока', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  const real = createKotibAi();
  expect(real.enabled).toBe(false);
  expect(real.provider).toBe('kotibai');
  const source = streamOf(bytes(8));
  const reader = source.body.getReader();
  const out = await real.transcribe({ body: new ReadableStream({ pull: async (c) => { const r = await reader.read(); if (r.done) c.close(); else c.enqueue(r.value); } }), contentType: 'audio/ogg' }, { language: 'uz' });
  expect(out).toEqual({ ok: false, reason: 'not_connected' });
  expect(fetchSpy).not.toHaveBeenCalled();
});

test('по умолчанию процесс берёт настоящую реализацию; подмена в тестах и возврат', () => {
  expect(getTranscriber().provider).toBe('kotibai');
  expect(getTranscriber().enabled).toBe(false);
  const memory = new MemoryTranscriber();
  setTranscriberForTests(memory);
  expect(getTranscriber()).toBe(memory);
  setTranscriberForTests(null);
  expect(getTranscriber().provider).toBe('kotibai');
});
