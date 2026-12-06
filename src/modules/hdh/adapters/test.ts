import 'server-only';
import { createHash, timingSafeEqual } from 'node:crypto';
import * as z from 'zod';
import { getEnv } from '@/env';
import type { ChannelAccount, ChannelAdapter, InboundEvent, OutboundMessage, SendResult } from '../adapter';

// Модуль hdh: заглушка канала (веха C0, план C0, решение 2; ТЗ 19.15 "у каждого адаптера заглушка"). Аккаунт вида
// test изображает мессенджер с кнопками, отметками "прочитано" и пределом файла 1 МБ. Работает только при
// HUB_TEST_CHANNEL=1 (в production не включается, src/env.ts) или в тестах. Секрет вебхука в заголовке
// x-hub-test-secret сравнивается с TEST_CHANNEL_SECRET за постоянное время. Отправленное копится в памяти процесса:
// тесты читают его через src/modules/hdh/testing.ts, браузерный тест видит строку очереди и её отметки в базе.

const id = z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_.:-]+$/);

/** Событие заглушки. Вид события задаёт первое найденное поле: delivery, button, command, file, иначе текст. */
export const testEvent = z
  .object({
    id: z.string().trim().min(1).max(200),
    messageId: id.optional(),
    at: z.iso.datetime({ offset: true }),
    chat: z.object({ id, kind: z.enum(['private', 'group']).default('private') }),
    from: z.object({ id, name: z.string().max(200).optional(), phone: z.string().regex(/^\+[0-9]{5,20}$/).optional() }),
    text: z.string().max(20_000).optional(),
    replyTo: id.optional(),
    command: z.object({ name: z.string().regex(/^[a-z]{1,32}$/), arg: z.string().max(100).optional() }).optional(),
    button: z.string().max(64).optional(),
    file: z.object({ id, name: z.string().max(255).optional(), size: z.number().int().min(0).optional(), mime: z.string().max(100).optional() }).optional(),
    voice: z.object({ id, size: z.number().int().min(0).optional() }).optional(),
    delivery: z.object({ messageId: id, status: z.enum(['sent', 'delivered', 'read', 'failed']), reason: z.string().max(200).optional() }).optional(),
  })
  .strict();
export type TestEvent = z.infer<typeof testEvent>;

/** Отправленное сообщение заглушки. */
export type TestSent = { accountId: string; externalMessageId: string; out: OutboundMessage };

type Box = {
  sent: TestSent[];
  files: Map<string, { data: Uint8Array; mime: string | null }>;
  results: SendResult[];
  /** Разрешение и секрет теста (src/modules/hdh/testing.ts). null: берутся из окружения. */
  allowed: boolean | null;
  secret: string | null;
};
const shared = globalThis as typeof globalThis & { __hubTestChannel?: Box };
export function testChannelBox(): Box {
  shared.__hubTestChannel ??= { sent: [], files: new Map(), results: [], allowed: null, secret: null };
  return shared.__hubTestChannel;
}

/** Заглушка включена: HUB_TEST_CHANNEL=1 или разрешение теста. */
export function testChannelEnabled(): boolean {
  const box = testChannelBox();
  return box.allowed ?? getEnv().HUB_TEST_CHANNEL === '1';
}

function secret(): string | null {
  return testChannelBox().secret ?? getEnv().TEST_CHANNEL_SECRET ?? null;
}

const digest = (value: string) => createHash('sha256').update(value).digest();

function kindOf(event: TestEvent): InboundEvent['kind'] {
  if (event.delivery) return 'delivery';
  if (event.button !== undefined) return 'button';
  if (event.command) return 'command';
  if (event.voice) return 'voice';
  if (event.file) return 'file';
  return 'text';
}

export const testAdapter: ChannelAdapter = {
  kind: 'test',
  capabilities: { buttons: true, readReceipts: true, maxFileMb: 1 },
  // Подпись заглушки в заголовке, тело для неё не нужно.
  async verifyWebhook(req: Request): Promise<boolean> {
    const expected = secret();
    const given = req.headers.get('x-hub-test-secret');
    if (!testChannelEnabled() || !expected || !given) return false;
    return timingSafeEqual(digest(given), digest(expected));
  },
  eventId(raw: unknown): string | null {
    const parsed = testEvent.safeParse(raw);
    return parsed.success ? parsed.data.id : null;
  },
  parse(raw: unknown): InboundEvent[] {
    const parsed = testEvent.safeParse(raw);
    if (!parsed.success) return [];
    const e = parsed.data;
    const file = e.voice ? { externalFileId: e.voice.id, name: 'voice.ogg', mime: 'audio/ogg', ...(e.voice.size !== undefined ? { size: e.voice.size } : {}) } : e.file ? { externalFileId: e.file.id, ...(e.file.name ? { name: e.file.name } : {}), ...(e.file.size !== undefined ? { size: e.file.size } : {}), ...(e.file.mime ? { mime: e.file.mime } : {}) } : undefined;
    return [
      {
        externalEventId: e.id,
        externalMessageId: e.messageId ?? e.id.slice(0, 100),
        threadExternalId: e.chat.id,
        threadKind: e.chat.kind,
        sender: { externalId: e.from.id, ...(e.from.name ? { displayName: e.from.name } : {}), ...(e.from.phone ? { phone: e.from.phone } : {}) },
        kind: kindOf(e),
        ...(e.text !== undefined ? { text: e.text } : {}),
        ...(file ? { file } : {}),
        ...(e.replyTo ? { replyToExternalId: e.replyTo } : {}),
        ...(e.command ? { command: { name: e.command.name, ...(e.command.arg !== undefined ? { arg: e.command.arg } : {}) } } : {}),
        ...(e.button !== undefined ? { button: { data: e.button } } : {}),
        ...(e.delivery ? { delivery: { externalMessageId: e.delivery.messageId, status: e.delivery.status, ...(e.delivery.reason ? { reason: e.delivery.reason } : {}) } } : {}),
        occurredAt: new Date(e.at),
      },
    ];
  },
  async send(account: ChannelAccount, out: OutboundMessage): Promise<SendResult> {
    const box = testChannelBox();
    const scripted = box.results.shift();
    if (scripted && scripted.kind !== 'sent') return scripted;
    // Ключ повторной отправки даёт тот же внешний идентификатор: повтор строки очереди не создаёт второго сообщения.
    const externalMessageId = `out-${out.idempotencyKey}`;
    if (!box.sent.some((s) => s.externalMessageId === externalMessageId)) box.sent.push({ accountId: account.accountId, externalMessageId, out });
    return { kind: 'sent', externalMessageId };
  },
  async fetchFile(_account: ChannelAccount, externalFileId: string, maxBytes: number) {
    const file = testChannelBox().files.get(externalFileId);
    if (!file || file.data.byteLength > maxBytes) return null;
    return file;
  },
};
