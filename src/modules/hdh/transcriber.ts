import 'server-only';

// Модуль hdh: сервис машинной расшифровки звонков и голосовых сообщений (веха C7; ТЗ 19.11, CH-50, CH-30; решение
// 0273; план VC1, решение 0445). Интерфейс, настоящая реализация и заглушка (CLAUDE.md "внешний сервис").
//
// Источник один: поток байт и тип содержимого. Портал получает запись у АТС или голосовое вложение из хранилища потоком
// только на время передачи и нигде его не сохраняет: ни на диск, ни в хранилище, ни в базу. Поток закрывает вызывающий
// (core/transcripts.ts) при любом исходе.
//
// Ответ: текст и необязательный краткий итог. Оба машинные: страница показывает их с пометкой "машинная расшифровка",
// только сотрудникам.
//
// Сервис выбирается окружением (решение 0445): TRANSCRIBER=gemini включает Gemini API, без переменной расшифровки нет.
// Владелец 12.12.2026 снял KotibAI ("Kotib ai не нужен, можем через claude или Gemini"); Claude API звук не принимает,
// поэтому Gemini. Переменная TRANSCRIBER общая (портал по ней показывает кнопку), ключ GEMINI_API_KEY только в
// .env.worker: расшифровывает фоновый процесс (задача channel.transcribe).

export type TranscriptLanguage = 'ru' | 'uz' | 'en';

export type TranscribeSource = {
  /** Звук. Реализация читает его не больше одного раза; закрывает его вызывающий. */
  body: ReadableStream<Uint8Array>;
  /** Тип содержимого: audio/ogg, audio/mpeg и подобные. */
  contentType: string;
};

/**
 * not_connected: сервис не подключён (окончательно, без повторов); failed: сбой сервиса (повтор по правилам очереди);
 * too_large: звук больше предела сервиса (окончательно).
 */
export type TranscribeOutcome =
  | { ok: true; text: string; summary: string | null; language: string | null; durationS: number | null }
  | { ok: false; reason: 'not_connected' | 'failed' | 'too_large' };

export interface Transcriber {
  /** Подключён ли сервис: без этого кнопки "Расшифровать" нет. */
  readonly enabled: boolean;
  /** Код сервиса в строке расшифровки (hdh_call_transcripts.provider). */
  readonly provider: string;
  /** Расшифровка звука. Кроме звука и кода языка сервис ничего не получает: ни имени, ни номера, ни обращения. */
  transcribe(source: TranscribeSource, opts: { language: TranscriptLanguage | null }): Promise<TranscribeOutcome>;
}

/** Выключенный сервис: кнопки "Расшифровать" нет, запросы отклоняются кодом transcriber_off. */
export function createOff(): Transcriber {
  return {
    enabled: false,
    provider: 'none',
    async transcribe() {
      return { ok: false, reason: 'not_connected' };
    },
  };
}

/** Код языка подсказки для Gemini (BCP-47): язык клиента портала. */
const GEMINI_LANGUAGE: Record<TranscriptLanguage, string> = { ru: 'ru-RU', uz: 'uz-UZ', en: 'en-US' };

/** Тип содержимого для Gemini: MP4 со звуком из Safari Gemini принимает как M4A, остальные как есть. */
const geminiMime = (contentType: string): string => {
  const base = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  return base === 'audio/mp4' || base === 'audio/x-m4a' ? 'audio/m4a' : base;
};

/** Предел звука для расшифровки, байт: час разговора в MP3 128 кбит/с около 58 МБ. */
export const GEMINI_MAX_BYTES = 80_000_000;
const GEMINI_TIMEOUT_MS = 120_000;

class GeminiHttpError extends Error {
  constructor(readonly status: number) {
    super(`hdh: Gemini ответил ${status}`);
    this.name = 'GeminiHttpError';
  }
}

/** Читает звук целиком в память процесса (не на диск). Больше предела: null, поток закрыт. */
async function readAll(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/** Текст ответа interactions: все текстовые части всех шагов (документация Gemini API, раздел Transcribe). */
function outputText(json: unknown): string | null {
  const steps = (json as { steps?: unknown })?.steps;
  if (!Array.isArray(steps)) return null;
  const parts: string[] = [];
  for (const step of steps) {
    const content = (step as { content?: unknown })?.content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      const text = (part as { text?: unknown })?.text;
      if (typeof text === 'string') parts.push(text);
    }
  }
  return parts.length > 0 ? parts.join('\n').trim() : null;
}

export type GeminiOptions = {
  /** Ключ API; null у процесса без ключа (портал): тогда "не подключён" без сетевых запросов. */
  apiKey: string | null;
  model: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  maxBytes?: number;
};

/**
 * Gemini API (решение 0445): модель расшифровки, языки узбекский и русский с автоопределением. Шаги: загрузка звука в
 * Files API (resumable, ключ в заголовке x-goog-api-key), запрос interactions с подсказкой языка, удаление файла сразу
 * после ответа при любом исходе (иначе Google хранит его 48 часов). Сервис получает только звук и код языка: ни имени,
 * ни номера, ни обращения. 401 и 403: ключ неверен ("не подключён", без повторов); 413: too_large; остальное: повтор.
 */
export function createGemini(opts: GeminiOptions): Transcriber {
  const base = (opts.baseUrl ?? 'https://generativelanguage.googleapis.com').replace(/\/$/, '');
  const fetchImpl = opts.fetchImpl ?? fetch;
  const maxBytes = opts.maxBytes ?? GEMINI_MAX_BYTES;
  return {
    enabled: true,
    provider: 'gemini',
    async transcribe(source, { language }) {
      if (!opts.apiKey) return { ok: false, reason: 'not_connected' };
      const key = opts.apiKey;
      const audio = await readAll(source.body, maxBytes);
      if (!audio) return { ok: false, reason: 'too_large' };
      const mime = geminiMime(source.contentType);
      const call = async (url: string, init: RequestInit): Promise<Response> => {
        const response = await fetchImpl(url, { ...init, headers: { ...(init.headers as Record<string, string>), 'x-goog-api-key': key }, signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS) });
        if (!response.ok) throw new GeminiHttpError(response.status);
        return response;
      };
      let fileName: string | null = null;
      try {
        const start = await call(`${base}/upload/v1beta/files`, {
          method: 'POST',
          headers: {
            'X-Goog-Upload-Protocol': 'resumable',
            'X-Goog-Upload-Command': 'start',
            'X-Goog-Upload-Header-Content-Length': String(audio.byteLength),
            'X-Goog-Upload-Header-Content-Type': mime,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ file: { display_name: 'voice' } }),
        });
        const uploadUrl = start.headers.get('x-goog-upload-url');
        if (!uploadUrl || !uploadUrl.startsWith('https://')) return { ok: false, reason: 'failed' };
        const uploaded = (await (await call(uploadUrl, { method: 'POST', headers: { 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' }, body: audio })).json()) as {
          file?: { name?: unknown; uri?: unknown };
        };
        const name = uploaded.file?.name;
        const uri = uploaded.file?.uri;
        if (typeof name !== 'string' || !/^files\/[A-Za-z0-9_-]{1,100}$/.test(name) || typeof uri !== 'string') return { ok: false, reason: 'failed' };
        fileName = name;
        const body = {
          model: opts.model,
          input: [{ type: 'audio', uri, mime_type: mime }],
          ...(language ? { generation_config: { transcription_config: { language_codes: [GEMINI_LANGUAGE[language]] } } } : {}),
        };
        const result = await call(`${base}/v1beta/interactions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const text = outputText(await result.json());
        if (text === null) return { ok: false, reason: 'failed' };
        return { ok: true, text, summary: null, language, durationS: null };
      } catch (error) {
        if (error instanceof GeminiHttpError && (error.status === 401 || error.status === 403)) return { ok: false, reason: 'not_connected' };
        if (error instanceof GeminiHttpError && error.status === 413) return { ok: false, reason: 'too_large' };
        return { ok: false, reason: 'failed' };
      } finally {
        if (fileName) await fetchImpl(`${base}/v1beta/${fileName}`, { method: 'DELETE', headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS) }).catch(() => undefined);
      }
    },
  };
}

/** Модель Gemini для расшифровки по умолчанию (документация Gemini API, раздел Transcribe, 12.12.2026). */
export const GEMINI_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';

/** Сервис по окружению процесса (решение 0445): TRANSCRIBER=gemini или выключен. Ключ читает только тот, у кого он есть. */
export function transcriberFromEnv(source: Record<string, string | undefined>): Transcriber {
  if (source.TRANSCRIBER !== 'gemini') return createOff();
  const key = source.GEMINI_API_KEY?.trim();
  const model = source.GEMINI_TRANSCRIBE_MODEL?.trim();
  return createGemini({
    apiKey: key && /^[\x21-\x7e]{16,256}$/.test(key) ? key : null,
    model: model && /^[a-z0-9][a-z0-9.-]{1,99}$/.test(model) ? model : GEMINI_TRANSCRIBE_MODEL,
    ...(source.GEMINI_API_URL ? { baseUrl: source.GEMINI_API_URL } : {}),
  });
}

/** Заглушка для тестов и стенда: читает поток целиком, отдаёт заданный текст, отказ по требованию, считает вызовы. */
export class MemoryTranscriber implements Transcriber {
  readonly enabled = true;
  readonly provider = 'memory';
  text = 'Машинная расшифровка заглушки.';
  summary: string | null = null;
  durationS: number | null = 30;
  /** Следующие вызовы отказывают с этой причиной. */
  failWith: 'failed' | 'too_large' | null = null;
  /** Предел размера звука, байт. */
  maxBytes = 50_000_000;
  readonly calls: { contentType: string; bytes: number; language: TranscriptLanguage | null }[] = [];

  async transcribe(source: TranscribeSource, opts: { language: TranscriptLanguage | null }): Promise<TranscribeOutcome> {
    if (this.failWith === 'failed') return { ok: false, reason: 'failed' };
    let size = 0;
    const reader = source.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > this.maxBytes || this.failWith === 'too_large') {
          await reader.cancel();
          return { ok: false, reason: 'too_large' };
        }
      }
    } finally {
      reader.releaseLock();
    }
    this.calls.push({ contentType: source.contentType, bytes: size, language: opts.language });
    return { ok: true, text: this.text, summary: this.summary, language: opts.language, durationS: this.durationS };
  }
}

const shared = globalThis as typeof globalThis & { __hubTranscriber?: Transcriber; __hubTestTranscriber?: Transcriber | null };

/** Сервис расшифровки процесса. */
export function getTranscriber(): Transcriber {
  if (shared.__hubTestTranscriber) return shared.__hubTestTranscriber;
  if (!shared.__hubTranscriber) shared.__hubTranscriber = transcriberFromEnv(process.env);
  return shared.__hubTranscriber;
}

/** Подменяет сервис в тестах. null возвращает настоящую реализацию. */
export function setTranscriberForTests(transcriber: Transcriber | null): void {
  shared.__hubTestTranscriber = transcriber;
}
