import 'server-only';
import { eq, inArray } from 'drizzle-orm';
import { cache } from 'react';
import * as z from 'zod';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { enqueue, FRESH_SIGN_IN_SEC, isFresh, isOwnNavigation, type StaffContext, writeAudit, writeSettingTx } from '@/modules/hdc/api';
import { type ClientContext, currentClient, currentStaff } from '@/modules/hdu/api';
import { ticketNumbers } from '@/modules/hdt/api/calls';
import { voiceAttachmentFor, voiceAttachmentIdsOf } from '@/modules/hdt/api/voice';
import { callById } from '../core/calls';
import { forgetPersonTx, forgetVoiceTx, hasRecording, HOST_PATTERN, listenUrl, recordingConfig } from '../core/recordings';
import { rateTranscriptTx, readTranscriptTx, requestTranscriptionTx, transcriptRow, transcriptStatesOf, type TranscriptSource, voiceTranscriptStatesOf } from '../core/transcripts';
import { HdhError } from '../error';
import {
  KEEP_DAYS_MAX,
  KEEP_DAYS_MIN,
  KEEP_DAYS_SETTING,
  RECORDING_HOSTS_MAX,
  RECORDING_HOSTS_SETTING,
  RECORDING_REASON_MAX,
  RECORDING_REASON_MIN,
  RECORDING_SETTING,
  TRANSCRIPT_QUALITIES,
  TRANSCRIPTION_SETTING,
  VOICE_AUTO_SETTING,
  type TranscriptFailure,
  type TranscriptQuality,
  type TranscriptState,
} from '../pref';
import { callRecordings, calls } from '../schema';
import { getTranscriber } from '../transcriber';

export type { TranscriptQuality, TranscriptState } from '../pref';

// Модуль hdh, слой api: записи разговоров и машинная расшифровка (веха C7; ТЗ 19.11, 19.16, CH-45, CH-49, CH-50,
// CH-30, C-T11; план C7, решения 1-9; ответы владельца 0272; решение 0273).
//
// - Настройки: запись и расшифровка по умолчанию выключены; включает администратор со свежим входом и основанием
//   (номер и дата заключения юриста), каждое включение и выключение в журнале аудита. Звонок расшифровывается только
//   при включённой записи; голосовое сообщение (CH-30) - при включённой расшифровке.
// - Прослушивание GET /api/calls/{id}/recording: сотрудник линии, перенаправление на узел АТС, аудит каждого раза.
// - Расшифровка по нажатию сотрудника линии, фоновой задачей; текст и итог только сотрудникам линий, каждое открытие
//   текста в журнале аудита. AI-помощнику и серверу MCP ничего из этого не отдаётся (C-I8).

const LINE_ROLES: readonly StaffActor['staffRole'][] = ['agent_l1', 'agent_l2', 'care', 'admin', 'sales'];
const SYSTEM: SystemActor = { type: 'system', job: 'channel.transcribe' };

type AnyContext = { actor?: { type: string } } | null | undefined;

const isLine = (ctx: AnyContext): ctx is StaffContext => ctx?.actor?.type === 'staff' && LINE_ROLES.includes((ctx as StaffContext).actor.staffRole);

function requireLine(ctx: AnyContext): StaffActor {
  if (!isLine(ctx)) throw new HdhError('forbidden');
  return ctx.actor;
}

function requireFreshAdmin(ctx: StaffContext): StaffActor {
  if (ctx?.actor?.type !== 'staff' || ctx.actor.staffRole !== 'admin') throw new HdhError('forbidden');
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdhError('stale_session');
  return ctx.actor;
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdhError('invalid_input');
  return parsed.data;
}

// --- Настройки (администратор) ---

export type RecordingSettingsView = { recording: boolean; transcription: boolean; voiceAuto: boolean; keepDays: number; hosts: string[]; transcriber: boolean };

/** Настройки записи и расшифровки для экрана "Настройки > Каналы". Только администратор. */
export async function recordingSettings(ctx: StaffContext): Promise<RecordingSettingsView> {
  if (ctx?.actor?.type !== 'staff' || ctx.actor.staffRole !== 'admin') throw new HdhError('forbidden');
  const cfg = await recordingConfig();
  return { ...cfg, transcriber: getTranscriber().enabled };
}

const settingsInput = z
  .object({
    recording: z.boolean(),
    transcription: z.boolean(),
    // Голосовые из каналов расшифровываются сами (VC1-3, решение 0443); без расшифровки не действует.
    voiceAuto: z.boolean().default(false),
    reason: z.string().max(RECORDING_REASON_MAX).transform((v) => v.trim()),
    // Отметка "предупреждение о записи настроено в АТС" (веха CA, задача Б8; решение 0296, ответ 10).
    warningConfigured: z.boolean().default(false),
    keepDays: z.coerce.number().int().min(KEEP_DAYS_MIN).max(KEEP_DAYS_MAX),
    hosts: z
      .string()
      .max(1000)
      .transform((v) =>
        v
          .split(/[\s,;]+/)
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean),
      )
      .pipe(z.array(z.string().regex(HOST_PATTERN).max(253)).max(RECORDING_HOSTS_MAX)),
  })
  .strict();

/**
 * Сохранение настроек записи (план C7, решение 1; ответ владельца 0272, п. 1). Включение записи или расшифровки
 * требует основания; выключение - нет (остановить можно сразу). Смена каждой из двух настроек: своя запись аудита с
 * основанием в той же транзакции. Срок и узлы записи - общей записью settings.changed.
 */
export async function saveRecordingSettings(ctx: StaffContext, input: unknown): Promise<void> {
  const actor = requireFreshAdmin(ctx);
  const data = parse(settingsInput, input);
  const current = await recordingConfig();
  const voiceAuto = data.transcription && data.voiceAuto;
  const enabling = (data.recording && !current.recording) || (data.transcription && !current.transcription) || (voiceAuto && !current.voiceAuto);
  if (enabling && [...data.reason].length < RECORDING_REASON_MIN) throw new HdhError('reason_required');
  // Запись включается только с отметкой, что голосовое предупреждение о записи настроено в АТС (решение 0312).
  if (data.recording && !current.recording && !data.warningConfigured) throw new HdhError('warning_required');
  const hosts = [...new Set(data.hosts)];
  await withActor(actor, async (tx) => {
    const reason = data.reason ? { reason: data.reason } : {};
    if (data.recording !== current.recording) {
      await writeSettingTx(tx, RECORDING_SETTING, data.recording, { audit: false });
      await writeAudit(tx, { action: 'channel.recording_changed', objectType: 'setting', objectId: RECORDING_SETTING, diff: { on: data.recording, ...reason, ...(data.recording ? { warningConfigured: true } : {}) } });
    }
    if (data.transcription !== current.transcription) {
      await writeSettingTx(tx, TRANSCRIPTION_SETTING, data.transcription, { audit: false });
      await writeAudit(tx, { action: 'channel.transcription_changed', objectType: 'setting', objectId: TRANSCRIPTION_SETTING, diff: { on: data.transcription, ...reason } });
    }
    if (voiceAuto !== current.voiceAuto) {
      await writeSettingTx(tx, VOICE_AUTO_SETTING, voiceAuto, { audit: false });
      await writeAudit(tx, { action: 'channel.voice_auto_changed', objectType: 'setting', objectId: VOICE_AUTO_SETTING, diff: { on: voiceAuto, ...reason } });
    }
    if (data.keepDays !== current.keepDays) await writeSettingTx(tx, KEEP_DAYS_SETTING, data.keepDays);
    if (hosts.join(',') !== current.hosts.join(',')) await writeSettingTx(tx, RECORDING_HOSTS_SETTING, hosts);
  });
}

/** Что показывать сотруднику линии: кнопки прослушивания и расшифровки (при выключенных настройках - ничего, как в C6). */
export type MediaAccess = { recording: boolean; transcription: boolean; transcriber: boolean };

/**
 * Под кешем запроса (React cache, план IMP2, решение 5): макет рабочего места и страница обращения читают одни и те же
 * настройки записи один раз за запрос. Это настройки портала, не данные клиентов; между запросами кеш не живёт.
 */
export const mediaAccess = cache(async (ctx: StaffContext): Promise<MediaAccess> => {
  if (!isLine(ctx)) return { recording: false, transcription: false, transcriber: false };
  const cfg = await recordingConfig();
  return { recording: cfg.recording, transcription: cfg.transcription, transcriber: getTranscriber().enabled };
});

// --- Прослушивание (ТЗ 19.16) ---

const notFound = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });

/**
 * Ответ GET /api/calls/{id}/recording. Сессии нет, клиент, AI-сотрудник, сотрудник вне линий, негодный идентификатор,
 * запись выключена, у звонка нет записи, ссылка ведёт на чужой узел, переход не самого сотрудника (чужой сайт,
 * предзагрузка): одинаковое 404 без записи аудита. Иначе 303 на ссылку АТС без кеша и без адреса страницы портала.
 */
export async function recordingResponse(ctx: AnyContext, id: unknown, headers: Headers): Promise<Response> {
  if (!isOwnNavigation(headers) || !isLine(ctx)) return notFound();
  const callId = z.uuid().safeParse(id);
  if (!callId.success) return notFound();
  const url = await listenUrl(ctx.actor, callId.data);
  if (!url) return notFound();
  return new Response(null, { status: 303, headers: { Location: url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}

/** Обработчик маршрута: сессия клиента (тогда отказ) или сотрудника. */
export async function handleRecordingRequest(request: Request, id: string): Promise<Response> {
  const client = await currentClient();
  return recordingResponse(client ?? (await currentStaff()), id, request.headers);
}

// --- Расшифровка ---

const sourceInput = z.union([z.object({ callId: z.uuid() }).strict(), z.object({ attachmentId: z.uuid() }).strict()]);

/** Источник проверен для сотрудника: звонок с записью или чистое голосовое вложение. Организация для журнала. */
async function checkedSource(actor: StaffActor, source: TranscriptSource, cfg: { recording: boolean }): Promise<{ orgId: string | null }> {
  if ('callId' in source) {
    const call = await callById(actor, source.callId);
    if (!call) throw new HdhError('not_found');
    if (!cfg.recording) throw new HdhError('recording_off');
    if (!(await hasRecording(actor, source.callId))) throw new HdhError('no_recording');
    return { orgId: call.orgId };
  }
  const voice = await voiceAttachmentFor(actor, source.attachmentId);
  if (!voice) throw new HdhError('no_recording');
  return { orgId: voice.orgId };
}

/**
 * "Расшифровать" (CH-50, CH-30; план C7, решение 7): только сотрудник линии, при включённой расшифровке и
 * подключённом сервисе. Строка pending и запись аудита одной транзакцией, затем задача channel.transcribe.
 */
export async function requestTranscription(ctx: AnyContext, input: unknown): Promise<{ transcriptId: string; state: TranscriptState }> {
  const actor = requireLine(ctx);
  const source = parse(sourceInput, input);
  const cfg = await recordingConfig();
  if (!cfg.transcription) throw new HdhError('transcription_off');
  const transcriber = getTranscriber();
  if (!transcriber.enabled) throw new HdhError('transcriber_off');
  const { orgId } = await checkedSource(actor, source, cfg);
  const result = await requestTranscriptionTx(actor, source, { provider: transcriber.provider, keepDays: cfg.keepDays, orgId });
  if (result.queued) await enqueue('channel.transcribe', { transcriptId: result.transcriptId });
  return { transcriptId: result.transcriptId, state: result.state };
}

/** Состояние расшифровки без текста и без записи аудита (кнопки и пометки на страницах). Нет строки: null. */
export async function transcriptOf(ctx: AnyContext, input: unknown): Promise<{ transcriptId: string; state: TranscriptState; failure: TranscriptFailure | null } | null> {
  const actor = requireLine(ctx);
  const row = await transcriptRow(actor, parse(sourceInput, input));
  return row ? { transcriptId: row.transcriptId, state: row.state, failure: row.failure } : null;
}

export type TranscriptText = {
  state: TranscriptState;
  failure: TranscriptFailure | null;
  /** Текст и итог только у готовой расшифровки; всегда машинные. */
  text: string | null;
  summary: string | null;
  language: string | null;
  durationS: number | null;
  machine: true;
  /** Отметка качества (VC1-2): своя или коллеги, последняя. */
  quality: TranscriptQuality | null;
};

/** Текст расшифровки сотруднику линии ("Показать расшифровку"): каждое открытие готового текста в журнале аудита. */
export async function readTranscript(ctx: AnyContext, input: unknown): Promise<TranscriptText | null> {
  const actor = requireLine(ctx);
  const source = parse(sourceInput, input);
  let orgId: string | null = null;
  if ('callId' in source) orgId = (await callById(actor, source.callId))?.orgId ?? null;
  else orgId = (await voiceAttachmentFor(actor, source.attachmentId))?.orgId ?? null;
  const row = await readTranscriptTx(actor, source, orgId);
  if (!row) return null;
  const done = row.state === 'done';
  return { state: row.state, failure: row.failure, text: done ? row.body : null, summary: done ? row.summary : null, language: row.language, durationS: row.durationS, machine: true, quality: row.quality ?? null };
}

const rateInput = z.object({ source: sourceInput, quality: z.enum(TRANSCRIPT_QUALITIES) }).strict();

/**
 * "Верно" или "Есть ошибки" под текстом расшифровки (VC1-2, решение 0442): сотрудник линии, готовая расшифровка.
 * Отметка ставится и при выключенной потом расшифровке: она о прошлом тексте. Нет готовой: not_found.
 */
export async function rateTranscript(ctx: AnyContext, input: unknown): Promise<void> {
  const actor = requireLine(ctx);
  const { source, quality } = parse(rateInput, input);
  const orgId = 'callId' in source ? ((await callById(actor, source.callId))?.orgId ?? null) : ((await voiceAttachmentFor(actor, source.attachmentId))?.orgId ?? null);
  if (!(await rateTranscriptTx(actor, source, quality, orgId))) throw new HdhError('not_found');
}

/**
 * Состояния расшифровок голосовых вложений для ленты обращения (VC1-1, решение 0441): без текста и без записи
 * аудита. Сотрудник вне линий или расшифровка выключена: пусто.
 */
export async function voiceTranscriptStates(ctx: StaffContext, attachmentIds: unknown): Promise<Map<string, TranscriptState>> {
  if (!isLine(ctx)) return new Map();
  const ids = z.array(z.uuid()).max(200).safeParse(attachmentIds);
  if (!ids.success || ids.data.length === 0) return new Map();
  if (!(await recordingConfig()).transcription) return new Map();
  return voiceTranscriptStatesOf(ctx.actor, ids.data);
}

export type CallMediaView = { recording: boolean; transcript: TranscriptState | null };

/** Признаки "запись есть" и состояние расшифровки для списка звонков. Ссылок нет. Настройки выключены: пусто. */
export async function callMediaOf(ctx: StaffContext, callIds: string[]): Promise<Map<string, CallMediaView>> {
  if (!isLine(ctx) || callIds.length === 0) return new Map();
  const ids = parse(z.array(z.uuid()).max(200), callIds);
  const cfg = await recordingConfig();
  if (!cfg.recording && !cfg.transcription) return new Map();
  const actor = ctx.actor;
  const recorded = await withActor(actor, (tx) => tx.select({ callId: callRecordings.callId }).from(callRecordings).where(inArray(callRecordings.callId, ids)));
  const states = await transcriptStatesOf(actor, ids);
  const out = new Map<string, CallMediaView>();
  for (const id of ids) {
    const recording = cfg.recording && recorded.some((r) => r.callId === id);
    const transcript = states.get(id) ?? null;
    if (recording || transcript) out.set(id, { recording, transcript });
  }
  return out;
}

export type TicketCallMedia = { callId: string; direction: 'in' | 'out'; startedOn: Date; durationS: number | null; recording: boolean; transcript: TranscriptState | null };

/** Звонки обращения с записью или расшифровкой (блок на странице обращения). Настройки выключены: пусто. */
export async function ticketCallMedia(ctx: StaffContext, ticketId: unknown): Promise<TicketCallMedia[]> {
  if (!isLine(ctx)) return [];
  const id = z.uuid().safeParse(ticketId);
  if (!id.success) return [];
  const rows = await withActor(ctx.actor, (tx) =>
    tx.select({ callId: calls.callId, direction: calls.direction, startedOn: calls.startedOn, durationS: calls.durationS }).from(calls).where(eq(calls.ticketId, id.data)).limit(50),
  );
  const media = await callMediaOf(ctx, rows.map((r) => r.callId));
  return rows.flatMap((r) => {
    const m = media.get(r.callId);
    return m ? [{ ...r, ...m }] : [];
  });
}

export type CallMediaCard = {
  callId: string;
  direction: 'in' | 'out';
  status: 'ringing' | 'answered' | 'missed' | 'ended';
  startedOn: Date;
  durationS: number | null;
  ticketNumber: number | null;
  /** Есть ли запись, которую можно прослушать (запись включена и ссылка сохранена). */
  recording: boolean;
};

/** Звонок для страницы "Запись и расшифровка" (сотрудник линии). Номера клиента здесь нет. Нет звонка: null. */
export async function callForMedia(ctx: StaffContext, callId: unknown): Promise<CallMediaCard | null> {
  const actor = requireLine(ctx);
  const id = z.uuid().safeParse(callId);
  if (!id.success) return null;
  const call = await callById(actor, id.data);
  if (!call) return null;
  const cfg = await recordingConfig();
  const numbers = call.ticketId ? await ticketNumbers(actor, [call.ticketId]) : new Map<string, number>();
  return {
    callId: call.callId,
    direction: call.direction,
    status: call.status,
    startedOn: call.startedOn,
    durationS: call.durationS,
    ticketNumber: call.ticketId ? (numbers.get(call.ticketId) ?? null) : null,
    recording: cfg.recording && (await hasRecording(actor, call.callId)),
  };
}

/** Голосовое вложение для страницы расшифровки: чистый звук и номер обращения. Иначе null. */
export async function voiceForMedia(ctx: StaffContext, attachmentId: unknown): Promise<{ attachmentId: string; ticketNumber: number | null } | null> {
  const actor = requireLine(ctx);
  const id = z.uuid().safeParse(attachmentId);
  if (!id.success) return null;
  const voice = await voiceAttachmentFor(actor, id.data);
  if (!voice) return null;
  const numbers = voice.ticketId ? await ticketNumbers(actor, [voice.ticketId]) : new Map<string, number>();
  return { attachmentId: voice.attachmentId, ticketNumber: voice.ticketId ? (numbers.get(voice.ticketId) ?? null) : null };
}

// --- Удаление (ТЗ 14.6; план C7, решение 8) ---

/**
 * Обезличивание человека: ссылки и расшифровки его звонков и расшифровки его голосовых сообщений удаляются сразу.
 * Администратор со свежим входом, как само обезличивание (hdu anonymizeAccount); вызывается сразу после него.
 */
export async function forgetPersonCallTraces(ctx: StaffContext, input: unknown): Promise<{ recordings: number; transcripts: number }> {
  requireFreshAdmin(ctx);
  const { userId } = parse(z.object({ userId: z.uuid() }).strict(), input);
  const voiceIds = await voiceAttachmentIdsOf(SYSTEM, { userId, source: null });
  return forgetPersonTx(SYSTEM, userId, voiceIds);
}

/** Клиент отвязал канал: расшифровки его голосовых сообщений из этого канала удаляются. userId только из актора. */
export async function forgetOwnVoiceTranscripts(ctx: ClientContext, kind: 'telegram' | 'whatsapp'): Promise<number> {
  if (ctx?.actor?.type !== 'client') throw new HdhError('forbidden');
  const source = parse(z.enum(['telegram', 'whatsapp']), kind);
  const voiceIds = await voiceAttachmentIdsOf(SYSTEM, { userId: ctx.actor.userId, source });
  return forgetVoiceTx(SYSTEM, voiceIds);
}
