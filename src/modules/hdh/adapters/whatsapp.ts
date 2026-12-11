import 'server-only';
import * as z from 'zod';
import { logEvent } from '@/lib/log';
import { noProtoKeys } from '@/lib/no-proto';
import type { ChannelAccount, ChannelAdapter, InboundEvent, OutboundMessage, SendResult } from '../adapter';
import { whatsappFor } from '../core/whatsapp-clients';
import { type WaSendBody, WhatsAppError } from '../whatsapp';

// Модуль hdh: адаптер WhatsApp Cloud API (веха C5; ТЗ 19.8, CH-03, CH-31, CH-17, CH-18; решение 0270, сверка с
// документацией Meta). Тело вебхука делится на отдельные события: сообщения (ключ "m:<wamid>") и состояния доставки
// (ключ "s:<wamid>:<состояние>"). Отправитель называется номером WhatsApp (wa_id): номер подтверждён самим WhatsApp,
// поэтому он идёт в общую сверку номера (CH-15). Кнопки ответа: не больше 3, подпись до 20 знаков; ссылка на портал
// строкой текста. Вне суточного окна свободный текст отклоняется ошибкой 131047: она становится причиной
// window_closed, строка очереди не повторяется. Файлы ответа канал не отправляет: они остаются в портале.

const FILE_MAX_MB = 25;
const TEXT_MAX = 4096;
const BUTTON_BODY_MAX = 1024;
const BUTTON_TITLE_MAX = 20;
const BUTTONS_MAX = 3;

const waId = z.string().regex(/^[0-9]{5,20}$/);
const media = z.object({ id: z.string().min(1).max(200), mime_type: z.string().max(100).optional(), filename: z.string().max(255).optional() });
const message = z.object({
  from: waId,
  id: z.string().min(1).max(200),
  timestamp: z.string().regex(/^[0-9]{1,12}$/),
  type: z.string().max(32),
  text: z.object({ body: z.string().max(TEXT_MAX * 2) }).optional(),
  interactive: z
    .object({
      type: z.string().max(32),
      button_reply: z.object({ id: z.string().max(256), title: z.string().max(100).optional() }).optional(),
      list_reply: z.object({ id: z.string().max(200), title: z.string().max(100).optional() }).optional(),
    })
    .optional(),
  button: z.object({ payload: z.string().max(256).optional(), text: z.string().max(256).optional() }).optional(),
  image: media.optional(),
  document: media.optional(),
  audio: media.extend({ voice: z.boolean().optional() }).optional(),
  video: media.optional(),
  context: z.object({ id: z.string().max(200).optional() }).optional(),
});
const status = z.object({
  id: z.string().min(1).max(200),
  status: z.enum(['sent', 'delivered', 'read', 'failed']),
  timestamp: z.string().regex(/^[0-9]{1,12}$/),
  recipient_id: z.string().max(40).optional(),
  errors: z.array(z.object({ code: z.number().optional(), title: z.string().max(300).optional() })).optional(),
  pricing: z.object({ billable: z.boolean().optional(), category: z.string().max(40).optional() }).optional(),
});

/** Одно событие после деления тела: сообщение с отправителем или состояние доставки. */
const single = z.discriminatedUnion('wa', [
  z.object({ wa: z.literal('message'), phoneNumberId: z.string().max(40), name: z.string().max(200).optional(), message }),
  z.object({ wa: z.literal('status'), phoneNumberId: z.string().max(40), status }),
]);
type Single = z.infer<typeof single>;

const body = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({
              field: z.string().max(64),
              value: z
                .object({
                  metadata: z.object({ phone_number_id: z.string().max(40) }).optional(),
                  contacts: z.array(z.object({ wa_id: z.string().max(40), profile: z.object({ name: z.string().max(200).optional() }).optional() })).optional(),
                  messages: z.array(noProtoKeys(z.unknown())).optional(),
                  statuses: z.array(noProtoKeys(z.unknown())).optional(),
                }),
            }),
          )
          .max(100),
      }),
    )
    .max(100),
});

/**
 * Тело вебхука на отдельные события. Неизвестные виды и поля без сообщений пропускаются; события другого номера
 * (phone_number_id не номер аккаунта) не берутся: ни сообщения, ни учёт платных доставок.
 */
export function splitWhatsAppBody(raw: unknown, ownPhoneNumberId: string | null): Single[] {
  const parsed = body.safeParse(raw);
  if (!parsed.success || !ownPhoneNumberId) return [];
  const out: Single[] = [];
  for (const entry of parsed.data.entry)
    for (const change of entry.changes) {
      if (change.field !== 'messages') continue;
      const phoneNumberId = change.value.metadata?.phone_number_id ?? '';
      if (phoneNumberId !== ownPhoneNumberId) continue;
      for (const item of change.value.messages ?? []) {
        const m = message.safeParse(item);
        if (!m.success) continue;
        const name = change.value.contacts?.find((c) => c.wa_id === m.data.from)?.profile?.name;
        out.push({ wa: 'message', phoneNumberId, ...(name ? { name } : {}), message: m.data });
      }
      for (const item of change.value.statuses ?? []) {
        const st = status.safeParse(item);
        if (st.success) out.push({ wa: 'status', phoneNumberId, status: st.data });
      }
    }
  return out;
}

const at = (seconds: string) => new Date(Number(seconds) * 1000);

export function parseWhatsAppEvent(raw: unknown): InboundEvent[] {
  const parsed = single.safeParse(raw);
  if (!parsed.success) return [];
  const ev = parsed.data;
  if (ev.wa === 'status') {
    const s = ev.status;
    const reason = s.errors?.[0]?.code ? String(s.errors[0].code) : undefined;
    return [
      {
        externalEventId: `s:${s.id}:${s.status}`,
        threadExternalId: s.recipient_id ?? '',
        threadKind: 'private',
        sender: { externalId: s.recipient_id ?? '' },
        kind: 'delivery',
        delivery: {
          externalMessageId: s.id,
          status: s.status,
          ...(reason ? { reason } : {}),
          ...(s.pricing?.billable !== undefined ? { billable: s.pricing.billable } : {}),
          ...(s.pricing?.category ? { category: s.pricing.category } : {}),
        },
        occurredAt: at(s.timestamp),
      },
    ];
  }
  const m = ev.message;
  const base = {
    externalEventId: `m:${m.id}`,
    externalMessageId: m.id,
    threadExternalId: m.from,
    threadKind: 'private' as const,
    // Номер WhatsApp подтверждён самим мессенджером: идёт в сверку с номерами пользователей (CH-15, C-T4).
    sender: { externalId: m.from, phone: `+${m.from}`, ...(ev.name ? { displayName: ev.name } : {}) },
    ...(m.context?.id ? { replyToExternalId: m.context.id } : {}),
    occurredAt: at(m.timestamp),
  };
  if (m.type === 'text' && m.text) return [{ ...base, kind: 'text', text: m.text.body }];
  const reply = m.interactive?.button_reply?.id ?? m.interactive?.list_reply?.id ?? m.button?.payload;
  if (m.type === 'interactive' || m.type === 'button') return reply ? [{ ...base, kind: 'button', button: { data: reply } }] : [];
  const file = m.image ?? m.document ?? m.video ?? m.audio;
  if (file && ['image', 'document', 'video', 'audio'].includes(m.type)) {
    const voice = m.type === 'audio' && m.audio?.voice === true;
    return [
      {
        ...base,
        kind: voice ? 'voice' : 'file',
        file: { externalFileId: file.id, ...(file.filename ? { name: file.filename } : {}), ...(file.mime_type ? { mime: file.mime_type } : {}) },
      },
    ];
  }
  return [];
}

const cut = (text: string, max: number) => (Array.from(text).length > max ? `${Array.from(text).slice(0, max - 1).join('')}…` : text);

/** Тело отправки: шаблон, сообщение с кнопками (до трёх) или текст. Ссылка на портал строкой текста. */
export function whatsappBody(out: OutboundMessage): WaSendBody {
  const to = out.threadExternalId;
  if (out.template)
    return {
      to,
      type: 'template',
      template: {
        name: out.template.name,
        language: { code: out.template.language },
        ...(out.template.params.length > 0 ? { components: [{ type: 'body', parameters: out.template.params.map((text) => ({ type: 'text', text })) }] } : {}),
      },
    };
  // Ссылка на портал строкой в конце: при обрезке длинного ответа режется текст, а не ссылка.
  const tail = out.link ? `\n\n${out.link.text}: ${out.link.url}` : '';
  const withLink = (max: number) => `${cut(out.text, Math.max(max - Array.from(tail).length, 1))}${tail}`;
  const buttons = (out.buttons ?? []).slice(0, BUTTONS_MAX);
  if (buttons.length > 0)
    return {
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: withLink(BUTTON_BODY_MAX) },
        action: { buttons: buttons.map((b) => ({ type: 'reply', reply: { id: b.data, title: cut(b.text, BUTTON_TITLE_MAX) } })) },
      },
      ...(out.replyToExternalId ? { context: { message_id: out.replyToExternalId } } : {}),
    };
  return { to, type: 'text', text: { body: withLink(TEXT_MAX), preview_url: false }, ...(out.replyToExternalId ? { context: { message_id: out.replyToExternalId } } : {}) };
}

const phoneNumberIdOf = (account: ChannelAccount): string | null => (typeof account.config.phoneNumberId === 'string' && /^[0-9]{1,40}$/.test(account.config.phoneNumberId) ? account.config.phoneNumberId : null);

/** Код окна (131047) и пределов частоты (130429, 131056; HTTP 429). */
function resultOf(error: unknown): SendResult {
  if (error instanceof WhatsAppError) {
    if (error.code === 131047) return { kind: 'blocked', reason: 'window_closed' };
    if (error.status === 429 || error.code === 130429 || error.code === 131056) return { kind: 'retry', retryAfterMs: 5_000 };
    return { kind: 'error', reason: error.message };
  }
  return { kind: 'error', reason: error instanceof Error ? error.name : 'error' };
}

export const whatsappAdapter: ChannelAdapter = {
  kind: 'whatsapp_number',
  capabilities: { buttons: true, readReceipts: true, maxFileMb: FILE_MAX_MB, replyWindowHours: 24 },
  // Подпись X-Hub-Signature-256 по сырому телу секретом приложения (решение 0270, п. 2; C-T1).
  async verifyWebhook(req: Request, account: ChannelAccount, raw: string): Promise<boolean> {
    const api = await whatsappFor(account);
    return api.enabled && api.checkSignature(raw, req.headers.get('x-hub-signature-256'));
  },
  split: (raw, account) => splitWhatsAppBody(raw, phoneNumberIdOf(account)),
  async confirm(params: URLSearchParams, account: ChannelAccount): Promise<string | null> {
    const challenge = params.get('hub.challenge');
    if (params.get('hub.mode') !== 'subscribe' || !challenge || !/^[0-9A-Za-z_-]{1,100}$/.test(challenge)) return null;
    return (await whatsappFor(account)).checkVerifyToken(params.get('hub.verify_token')) ? challenge : null;
  },
  eventId(raw: unknown): string | null {
    return parseWhatsAppEvent(raw)[0]?.externalEventId ?? null;
  },
  parse: parseWhatsAppEvent,
  async send(account: ChannelAccount, out: OutboundMessage): Promise<SendResult> {
    const api = await whatsappFor(account);
    const phoneNumberId = phoneNumberIdOf(account);
    if (!api.enabled || !phoneNumberId) return { kind: 'error', reason: 'whatsapp_off' };
    if (out.files && out.files.length > 0) logEvent('info', 'channel.files_in_portal', { accountId: account.accountId, files: out.files.length });
    try {
      const sent = await api.send(phoneNumberId, whatsappBody(out));
      return { kind: 'sent', externalMessageId: sent.messageId };
    } catch (error) {
      return resultOf(error);
    }
  },
  // Больше предела или медиа уже нет (7 дней): null. Сеть и 5xx: ошибка, задача разбора повторится.
  async fetchFile(account: ChannelAccount, externalFileId: string, maxBytes: number) {
    const api = await whatsappFor(account);
    const info = await api.media(externalFileId);
    if (!info || (info.size !== null && info.size > maxBytes)) return null;
    const data = await api.download(info.url, maxBytes);
    return data ? { data, mime: info.mime } : null;
  },
};
