import { afterEach, expect, test, vi } from 'vitest';
import { createGemini, getTranscriber, MemoryTranscriber, setTranscriberForTests, transcriberFromEnv } from '@/modules/hdh/transcriber';

// Веха C7, поток А (CH-50; решение 0273): интерфейс сервиса расшифровки. Источник один: поток байт и тип содержимого.
// Ответ: текст и необязательный итог. VC1 (решение 0445): KotibAI снят владельцем, настоящая реализация - Gemini.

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

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

/** Поддельный Gemini API: загрузка файла, расшифровка, удаление. Запоминает запросы. */
function fakeGemini(opts: { transcribeStatus?: number; text?: string; uploadStatus?: number } = {}) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = init?.body instanceof Uint8Array ? `bytes:${init.body.byteLength}` : typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    calls.push({ url, method: init?.method ?? 'GET', headers, body });
    if (url.endsWith('/upload/v1beta/files'))
      return new Response('{}', { status: opts.uploadStatus ?? 200, headers: { 'x-goog-upload-url': 'https://gemini.test/upload/session-1' } });
    if (url === 'https://gemini.test/upload/session-1') return Response.json({ file: { name: 'files/abc', uri: 'https://gemini.test/v1beta/files/abc', state: 'ACTIVE' } });
    if (url.endsWith('/v1beta/interactions')) {
      if (opts.transcribeStatus && opts.transcribeStatus !== 200) return new Response('{}', { status: opts.transcribeStatus });
      return Response.json({ steps: [{ content: [{ type: 'text', text: opts.text ?? 'Salom, chek chiqmayapti.' }] }] });
    }
    if (url.endsWith('/v1beta/files/abc') && init?.method === 'DELETE') return new Response('{}');
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

test('Gemini: файл загружается, расшифровывается с подсказкой языка и сразу удаляется; ключ только в заголовке', async () => {
  const fake = fakeGemini();
  const gemini = createGemini({ apiKey: 'gm-secret-key-0123456789', model: 'gemini-3.5-transcribe', baseUrl: 'https://gemini.test', fetchImpl: fake.fetchImpl });
  expect(gemini.enabled).toBe(true);
  expect(gemini.provider).toBe('gemini');
  const out = await gemini.transcribe({ body: streamOf(bytes(10), bytes(5)).body, contentType: 'audio/mp4' }, { language: 'uz' });
  expect(out).toEqual({ ok: true, text: 'Salom, chek chiqmayapti.', summary: null, language: 'uz', durationS: null });
  expect(fake.calls.map((c) => [c.method, c.url])).toEqual([
    ['POST', 'https://gemini.test/upload/v1beta/files'],
    ['POST', 'https://gemini.test/upload/session-1'],
    ['POST', 'https://gemini.test/v1beta/interactions'],
    ['DELETE', 'https://gemini.test/v1beta/files/abc'],
  ]);
  // Звук и тип содержимого: MP4 из Safari уходит как M4A; только звук, без имени и обращения.
  expect(fake.calls[0]?.headers['x-goog-upload-header-content-type']).toBe('audio/m4a');
  expect(fake.calls[0]?.headers['x-goog-upload-header-content-length']).toBe('15');
  expect(fake.calls[0]?.body).toEqual({ file: { display_name: 'voice' } });
  expect(fake.calls[1]?.body).toBe('bytes:15');
  expect(fake.calls[2]?.body).toEqual({
    model: 'gemini-3.5-transcribe',
    input: [{ type: 'audio', uri: 'https://gemini.test/v1beta/files/abc', mime_type: 'audio/m4a' }],
    generation_config: { transcription_config: { language_codes: ['uz-UZ'] } },
  });
  for (const c of fake.calls) {
    expect(c.headers['x-goog-api-key']).toBe('gm-secret-key-0123456789');
    expect(c.url).not.toContain('gm-secret');
  }
});

test('Gemini: без языка сервис определяет сам; сбой сервиса - повтор, неверный ключ - не подключён, файл всё равно удаляется', async () => {
  const auto = fakeGemini();
  const make = (fake: ReturnType<typeof fakeGemini>) => createGemini({ apiKey: 'gm-secret-key-0123456789', model: 'gemini-3.5-transcribe', baseUrl: 'https://gemini.test', fetchImpl: fake.fetchImpl });
  expect(await make(auto).transcribe({ body: streamOf(bytes(4)).body, contentType: 'audio/ogg' }, { language: null })).toMatchObject({ ok: true, language: null });
  expect(auto.calls[2]?.body).toEqual({ model: 'gemini-3.5-transcribe', input: [{ type: 'audio', uri: 'https://gemini.test/v1beta/files/abc', mime_type: 'audio/ogg' }] });

  const busy = fakeGemini({ transcribeStatus: 503 });
  expect(await make(busy).transcribe({ body: streamOf(bytes(4)).body, contentType: 'audio/ogg' }, { language: 'ru' })).toEqual({ ok: false, reason: 'failed' });
  expect(busy.calls.at(-1)?.method).toBe('DELETE');

  const denied = fakeGemini({ uploadStatus: 403 });
  expect(await make(denied).transcribe({ body: streamOf(bytes(4)).body, contentType: 'audio/ogg' }, { language: 'ru' })).toEqual({ ok: false, reason: 'not_connected' });
  expect(denied.calls).toHaveLength(1);
});

test('Gemini: звук больше предела не отправляется, поток закрывается', async () => {
  const fake = fakeGemini();
  const gemini = createGemini({ apiKey: 'gm-secret-key-0123456789', model: 'gemini-3.5-transcribe', baseUrl: 'https://gemini.test', fetchImpl: fake.fetchImpl, maxBytes: 8 });
  const source = streamOf(bytes(5), bytes(5), bytes(5));
  expect(await gemini.transcribe({ body: source.body, contentType: 'audio/ogg' }, { language: null })).toEqual({ ok: false, reason: 'too_large' });
  expect(source.cancelled()).toBe(true);
  expect(fake.calls).toHaveLength(0);
});

test('Gemini без ключа у процесса (портал): кнопка есть, но сам процесс не расшифровывает и в сеть не ходит', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  const gemini = createGemini({ apiKey: null, model: 'gemini-3.5-transcribe' });
  expect(gemini.enabled).toBe(true);
  expect(await gemini.transcribe({ body: streamOf(bytes(4)).body, contentType: 'audio/ogg' }, { language: 'ru' })).toEqual({ ok: false, reason: 'not_connected' });
  expect(fetchSpy).not.toHaveBeenCalled();
});

test('выбор сервиса по окружению: по умолчанию выключен, TRANSCRIBER=gemini включает', () => {
  expect(transcriberFromEnv({}).enabled).toBe(false);
  expect(transcriberFromEnv({}).provider).toBe('none');
  const g = transcriberFromEnv({ TRANSCRIBER: 'gemini', GEMINI_API_KEY: 'gm-secret-key-0123456789' });
  expect([g.enabled, g.provider]).toEqual([true, 'gemini']);
});

test('по умолчанию процесс без сервиса; подмена в тестах и возврат', () => {
  expect(getTranscriber().enabled).toBe(false);
  const memory = new MemoryTranscriber();
  setTranscriberForTests(memory);
  expect(getTranscriber()).toBe(memory);
  setTranscriberForTests(null);
  expect(getTranscriber().enabled).toBe(false);
});
