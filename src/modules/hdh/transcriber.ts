import 'server-only';

// Модуль hdh: сервис машинной расшифровки звонков и голосовых сообщений (веха C7; ТЗ 19.11, CH-50, CH-30; план C7,
// решение 5; ответы владельца 0272, пункты 2-4; решение 0273). Интерфейс, настоящая реализация и заглушка (CLAUDE.md
// "внешний сервис").
//
// Источник один: поток байт и тип содержимого (ответ владельца 3, "отправляем файл"). Портал получает запись у АТС
// или голосовое вложение из хранилища потоком только на время передачи и нигде его не сохраняет: ни на диск, ни в
// хранилище, ни в базу. Поток закрывает вызывающий (core/transcripts.ts) при любом исходе.
//
// Ответ: текст и необязательный краткий итог разговора (ответ владельца 4: итог делает сервис расшифровки, а не AI
// портала). Оба машинные: страница показывает их с пометкой "машинная расшифровка", только сотрудникам.
//
// Настоящая реализация - KotibAI через его MCP. Описание MCP владелец пришлёт позже (решение 0272, "Открыто"), поэтому
// до него она отвечает "не подключён" и не делает ни одного сетевого запроса; ключей и адресов в окружении нет.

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

/**
 * KotibAI. До описания его MCP и согласования отвечает "не подключён" без сетевых запросов и не читает поток
 * (ответ владельца 0272, пункт 2). Когда описание придёт, здесь появится вызов инструмента MCP KotibAI с передачей
 * файла; адрес добавляется в перечень исходящих адресов (docs/security/policies.md) отдельным согласованием.
 */
export function createKotibAi(): Transcriber {
  return {
    enabled: false,
    provider: 'kotibai',
    async transcribe() {
      return { ok: false, reason: 'not_connected' };
    },
  };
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
  if (!shared.__hubTranscriber) shared.__hubTranscriber = createKotibAi();
  return shared.__hubTranscriber;
}

/** Подменяет сервис в тестах. null возвращает настоящую реализацию. */
export function setTranscriberForTests(transcriber: Transcriber | null): void {
  shared.__hubTestTranscriber = transcriber;
}
