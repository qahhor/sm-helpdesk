import 'server-only';
import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { getStorage, readSettingTx, writeAudit } from '@/modules/hdc/api';
import { voiceAttachmentFor } from '@/modules/hdt/api/voice';
import { getPbx } from '../pbx';
import { RECORDING_SETTING, TRANSCRIPTION_SETTING, TRANSCRIPT_SUMMARY_MAX, TRANSCRIPT_TEXT_MAX, TRANSCRIPTION_USAGE_CATEGORY, VOICE_AUTO_MAX_BYTES, VOICE_AUTO_SOURCES, type TranscriptFailure, type TranscriptQuality, type TranscriptState } from '../pref';
import { calls, callRecordings, callTranscripts, channelMessageRefs, channelThreads, channelUsage, ticketChannelLinks } from '../schema';
import { getTranscriber, type TranscribeOutcome, type TranscribeSource, type TranscriptLanguage } from '../transcriber';
import { recordingConfig, transcriptionUrl, validRecording } from './recordings';
import { monthOf } from './usage';

// Модуль hdh, слой core: машинная расшифровка звонков и голосовых вложений (веха C7; ТЗ 19.11, CH-50, CH-30; план
// C7, решения 5-9; ответы владельца 0272, пункты 2-4; решение 0273).
//
// Запрос ставит сотрудник линии ("Расшифровать"): строка pending от его имени и запись call.transcript_requested в
// одной транзакции; повторное нажатие второй строки не создаёт, неудачную расшифровку возвращает в pending. Задача
// channel.transcribe фонового процесса берёт звук потоком (запись у АТС по ссылке или голосовое вложение из
// хранилища) и передаёт его прямо в сервис расшифровки. Звук нигде не сохраняется: ни на диск, ни в хранилище, ни в
// базу; поток закрывается при любом исходе. Текст и итог пишутся только в hdh_call_transcripts: в переписку
// обращения, события, уведомления и поиск они не попадают (C-I8: внутренние заметки читает AI-сотрудник).

export type TranscriptSource = { callId: string } | { attachmentId: string };

export type TranscriptRow = typeof callTranscripts.$inferSelect;

const whereSource = (source: TranscriptSource) => ('callId' in source ? eq(callTranscripts.callId, source.callId) : eq(callTranscripts.attachmentId, source.attachmentId));

export function liveTranscript(days: number) {
  return and(
    sql`(${callTranscripts.callId} is null or exists(select 1 from hdh_calls m where m.call_id=${callTranscripts.callId} and not m.cc1_media_blocked))`,
    gt(callTranscripts.deleteAfter, sql`now()`),
    gt(callTranscripts.createdOn, sql`now() - make_interval(days => ${days})`),
  );
}

/** Строка расшифровки источника под актором вызывающего (сотрудник читает по политике базы). */
export async function transcriptRow(actor: StaffActor | SystemActor, source: TranscriptSource): Promise<TranscriptRow | null> {
  const { keepDays } = await recordingConfig();
  const [row] = await withActor(actor, (tx) => tx.select().from(callTranscripts).where(and(whereSource(source), liveTranscript(keepDays))).limit(1));
  return row ?? null;
}

/** Состояния расшифровок звонков одной выборкой (список "Звонки"). */
export async function transcriptStatesOf(actor: StaffActor, callIds: string[], days: number): Promise<Map<string, TranscriptState>> {
  if (callIds.length === 0) return new Map();
  const rows = await withActor(actor, (tx) => tx.select({ callId: callTranscripts.callId, state: callTranscripts.state }).from(callTranscripts).where(and(inArray(callTranscripts.callId, callIds), liveTranscript(days))));
  return new Map(rows.flatMap((row) => (row.callId ? [[row.callId, row.state] as const] : [])));
}

/** Состояния расшифровок голосовых вложений одной выборкой (лента обращения, VC1-1). */
export async function voiceTranscriptStatesOf(actor: StaffActor, attachmentIds: string[], days: number): Promise<Map<string, TranscriptState>> {
  if (attachmentIds.length === 0) return new Map();
  const rows = await withActor(actor, (tx) =>
    tx.select({ attachmentId: callTranscripts.attachmentId, state: callTranscripts.state }).from(callTranscripts).where(and(inArray(callTranscripts.attachmentId, attachmentIds), liveTranscript(days))),
  );
  return new Map(rows.flatMap((row) => (row.attachmentId ? [[row.attachmentId, row.state] as const] : [])));
}

/**
 * Запрос "Расшифровать" (план C7, решение 7). Новая строка pending или возврат неудачной в pending - с записью
 * call.transcript_requested в той же транзакции. Строка уже ждёт или готова: как есть, без записи. queued: нужна задача.
 */
export async function requestTranscriptionTx(
  actor: StaffActor,
  source: TranscriptSource,
  opts: { provider: string; keepDays: number; orgId: string | null },
): Promise<{ transcriptId: string; state: TranscriptState; queued: boolean }> {
  const objectType: 'call' | 'attachment' = 'callId' in source ? 'call' : 'attachment';
  const objectId = 'callId' in source ? source.callId : source.attachmentId;
  const audit = { action: 'call.transcript_requested' as const, objectType, objectId, ...(opts.orgId ? { orgId: opts.orgId } : {}) };
  return withActor(actor, async (tx) => {
    const [existing] = await tx.select({ transcriptId: callTranscripts.transcriptId, state: callTranscripts.state }).from(callTranscripts).where(whereSource(source)).limit(1);
    if (existing) {
      if (existing.state !== 'failed') return { transcriptId: existing.transcriptId, state: existing.state, queued: existing.state === 'pending' };
      const retried = await tx
        .update(callTranscripts)
        .set({ state: 'pending', failure: null, requestedBy: actor.userId })
        .where(and(eq(callTranscripts.transcriptId, existing.transcriptId), eq(callTranscripts.state, 'failed')))
        .returning({ transcriptId: callTranscripts.transcriptId });
      if (retried.length > 0) await writeAudit(tx, { ...audit, diff: { retry: true } });
      return { transcriptId: existing.transcriptId, state: 'pending', queued: true };
    }
    const [created] = await tx
      .insert(callTranscripts)
      .values({
        ...('callId' in source ? { callId: source.callId } : { attachmentId: source.attachmentId }),
        provider: opts.provider,
        state: 'pending',
        requestedBy: actor.userId,
        deleteAfter: sql`now() + make_interval(days => ${opts.keepDays})`,
      })
      .onConflictDoNothing()
      .returning({ transcriptId: callTranscripts.transcriptId });
    if (!created) {
      // Коллега нажал одновременно: его строка.
      const [row] = await tx.select({ transcriptId: callTranscripts.transcriptId, state: callTranscripts.state }).from(callTranscripts).where(whereSource(source)).limit(1);
      if (!row) throw new Error('hdh: расшифровка не записана');
      return { transcriptId: row.transcriptId, state: row.state, queued: row.state === 'pending' };
    }
    await writeAudit(tx, audit);
    return { transcriptId: created.transcriptId, state: 'pending', queued: true };
  });
}

/** Текст расшифровки сотруднику (решение 6): готовая строка и запись call.transcript_read в той же транзакции. */
export async function readTranscriptTx(actor: StaffActor, source: TranscriptSource, orgId: string | null): Promise<TranscriptRow | null> {
  const { keepDays } = await recordingConfig();
  return withActor(actor, async (tx) => {
    const [row] = await tx.select().from(callTranscripts).where(and(whereSource(source), liveTranscript(keepDays))).limit(1);
    if (!row) return null;
    if (row.state === 'done')
      await writeAudit(tx, {
        action: 'call.transcript_read',
        objectType: 'callId' in source ? 'call' : 'attachment',
        objectId: 'callId' in source ? source.callId : source.attachmentId,
        ...(orgId ? { orgId } : {}),
      });
    return row;
  });
}

/**
 * Отметка качества готовой расшифровки (VC1-2, решение 0442): "Верно" или "Есть ошибки" от имени сотрудника, запись
 * call.transcript_rated в той же транзакции. Расшифровка не готова или её нет: false. Та же отметка повторно: true без
 * записи в журнал.
 */
export async function rateTranscriptTx(actor: StaffActor, source: TranscriptSource, quality: TranscriptQuality, orgId: string | null, now: Date = new Date()): Promise<boolean> {
  const { keepDays } = await recordingConfig();
  return withActor(actor, async (tx) => {
    const [row] = await tx.select({ transcriptId: callTranscripts.transcriptId, state: callTranscripts.state, quality: callTranscripts.quality }).from(callTranscripts).where(and(whereSource(source), liveTranscript(keepDays))).limit(1);
    if (!row || row.state !== 'done') return false;
    if (row.quality === quality) return true;
    const updated = await tx
      .update(callTranscripts)
      .set({ quality, qualityBy: actor.userId, qualityOn: now })
      .where(and(eq(callTranscripts.transcriptId, row.transcriptId), eq(callTranscripts.state, 'done')))
      .returning({ transcriptId: callTranscripts.transcriptId });
    if (updated.length === 0) return false;
    await writeAudit(tx, {
      action: 'call.transcript_rated',
      objectType: 'callId' in source ? 'call' : 'attachment',
      objectId: 'callId' in source ? source.callId : source.attachmentId,
      diff: { from: row.quality, to: quality },
      ...(orgId ? { orgId } : {}),
    });
    return true;
  });
}

export type AutoTranscribeResult = 'queued' | 'exists' | 'off' | 'skipped';

/**
 * Авто-расшифровка голосового из канала после проверки антивирусом (VC1-3, решение 0443). Только при включённых
 * расшифровке и настройке telephony.voice_auto и подключённом сервисе; только чистое голосовое из Telegram, WhatsApp
 * или чата сайта не больше 20 МБ. Строка pending от системы (requested_by пусто) и запись call.transcript_requested с
 * пометкой auto в одной транзакции. Строка уже есть (повторная проверка, сотрудник успел нажать): exists без записи.
 */
export async function autoTranscribeVoiceTx(system: SystemActor, attachmentId: string): Promise<{ result: AutoTranscribeResult; transcriptId?: string }> {
  const cfg = await recordingConfig();
  if (!cfg.voiceAuto) return { result: 'off' };
  const transcriber = getTranscriber();
  if (!transcriber.enabled) return { result: 'off' };
  const voice = await voiceAttachmentFor(system, attachmentId);
  if (!voice || !voice.source || !VOICE_AUTO_SOURCES.includes(voice.source) || voice.size > VOICE_AUTO_MAX_BYTES) return { result: 'skipped' };
  return withActor(system, async (tx) => {
    const [created] = await tx
      .insert(callTranscripts)
      .values({ attachmentId, provider: transcriber.provider, state: 'pending', requestedBy: null, deleteAfter: sql`now() + make_interval(days => ${cfg.keepDays})` })
      .onConflictDoNothing()
      .returning({ transcriptId: callTranscripts.transcriptId });
    if (!created) return { result: 'exists' as const };
    await writeAudit(tx, { action: 'call.transcript_requested', objectType: 'attachment', objectId: attachmentId, orgId: voice.orgId, diff: { auto: true } });
    return { result: 'queued' as const, transcriptId: created.transcriptId };
  });
}

/** Язык обращения как подсказка сервису: ru, uz или en; иначе сервис берёт свой язык по умолчанию. */
const hintOf = (locale: string | null): TranscriptLanguage | null => (locale === 'ru' || locale === 'uz' || locale === 'en' ? locale : null);

export type TranscriptionAttempt = { retryCount: number; retryLimit: number };
export type TranscriptionResult = 'done' | 'failed' | 'skipped';

/** Сбой, после которого задача повторяется по правилам очереди (pg-boss): строка остаётся pending. */
export class TranscriptionRetry extends Error {
  constructor() {
    super('hdh: расшифровка не получилась, повтор по правилам очереди');
    this.name = 'TranscriptionRetry';
  }
}

async function markFailed(system: SystemActor, transcriptId: string, failure: TranscriptFailure): Promise<'failed'> {
  await withActor(system, (tx) =>
    tx
      .update(callTranscripts)
      .set({ state: 'failed', failure })
      .where(and(eq(callTranscripts.transcriptId, transcriptId), eq(callTranscripts.state, 'pending'))),
  );
  logEvent('info', 'channel.transcript_failed', { transcriptId, failure });
  return 'failed';
}

/**
 * Аккаунт канала голосового сообщения (для учёта секунд): по ссылке на сообщение канала, а у голосового, которым
 * открыто обращение (вложение без сообщения), по диалогу обращения (проверка C7, С2).
 */
async function accountOfVoice(system: SystemActor, voice: { messageId: string | null; ticketId: string | null }): Promise<string | null> {
  const { messageId, ticketId } = voice;
  if (messageId) {
    const [row] = await withActor(system, (tx) =>
      tx
        .select({ accountId: channelThreads.accountId })
        .from(channelMessageRefs)
        .innerJoin(channelThreads, eq(channelThreads.threadId, channelMessageRefs.threadId))
        .where(eq(channelMessageRefs.messageId, messageId))
        .limit(1),
    );
    return row?.accountId ?? null;
  }
  if (!ticketId) return null;
  const [row] = await withActor(system, (tx) =>
    tx
      .select({ accountId: channelThreads.accountId })
      .from(ticketChannelLinks)
      .innerJoin(channelThreads, eq(channelThreads.threadId, ticketChannelLinks.threadId))
      .where(eq(ticketChannelLinks.ticketId, ticketId))
      .orderBy(asc(ticketChannelLinks.createdOn))
      .limit(1),
  );
  return row?.accountId ?? null;
}

type Opened = { source: TranscribeSource; accountId: string | null; language: TranscriptLanguage | null } | { failure: TranscriptFailure } | 'retry';

/** Звук источника потоком: запись у АТС по ссылке или голосовое вложение из хранилища. */
async function openSource(system: SystemActor, row: TranscriptRow, hosts: readonly string[]): Promise<Opened> {
  if (row.callId) {
    const url = await transcriptionUrl(system, row.callId, hosts);
    if (!url) return { failure: 'unavailable' };
    const callId = row.callId;
    const [call] = await withActor(system, (tx) => tx.select({ accountId: calls.accountId }).from(calls).where(eq(calls.callId, callId)).limit(1));
    let opened: Awaited<ReturnType<ReturnType<typeof getPbx>['openRecording']>>;
    try {
      opened = await getPbx().openRecording(url);
    } catch {
      return 'retry';
    }
    if (!opened.ok) return opened.reason === 'unsupported' ? { failure: 'unavailable' } : 'retry';
    return { source: { body: opened.body, contentType: opened.contentType }, accountId: call?.accountId ?? null, language: null };
  }
  if (!row.attachmentId) return { failure: 'unavailable' };
  const voice = await voiceAttachmentFor(system, row.attachmentId);
  if (!voice) return { failure: 'unavailable' };
  let stream: { body: ReadableStream<Uint8Array> };
  try {
    stream = await getStorage().stream(voice.storageKey);
  } catch (error) {
    return error instanceof Error && error.name === 'StorageObjectMissingError' ? { failure: 'unavailable' } : 'retry';
  }
  return { source: { body: stream.body, contentType: voice.mime }, accountId: await accountOfVoice(system, voice), language: hintOf(voice.locale) };
}

/** Закрывает поток звука, что бы с ним ни случилось: прочитан, оборван или не тронут. */
async function closeQuietly(body: ReadableStream<Uint8Array>): Promise<void> {
  try {
    if (!body.locked) await body.cancel();
  } catch {
    // Поток уже закрыт или оборван: закрывать нечего.
  }
}

const clampText = (value: string, max: number) => [...value].slice(0, max).join('');

/**
 * Задача channel.transcribe (план C7, решение 7). Строка не ждёт: skipped. Настройка выключена, сервис не подключён,
 * звук недоступен или больше предела: failed без повторов. Сбой сервиса или передачи: TranscriptionRetry, пока не
 * последняя попытка, затем failed. Готово: текст, итог, язык и длительность, секунды в учёте одной транзакцией.
 */
export async function runTranscription(system: SystemActor, transcriptId: string, attempt: TranscriptionAttempt, now: Date = new Date()): Promise<TranscriptionResult> {
  const [row] = await withActor(system, (tx) => tx.select().from(callTranscripts).where(eq(callTranscripts.transcriptId, transcriptId)).limit(1));
  if (!row || row.state !== 'pending') return 'skipped';
  const cfg = await recordingConfig();
  if (row.deleteAfter.getTime() <= Date.now() || row.createdOn.getTime() + cfg.keepDays * 86400000 <= Date.now())
    return markFailed(system, transcriptId, 'unavailable');
  if (!cfg.transcription || (row.callId && !cfg.recording)) return markFailed(system, transcriptId, 'disabled');
  const transcriber = getTranscriber();
  if (!transcriber.enabled) return markFailed(system, transcriptId, 'not_connected');
  const last = attempt.retryCount >= attempt.retryLimit;
  const retryOrFail = async (): Promise<TranscriptionResult> => {
    if (!last) throw new TranscriptionRetry();
    return markFailed(system, transcriptId, 'failed');
  };
  const opened = await openSource(system, row, cfg.hosts);
  if (opened === 'retry') return retryOrFail();
  if ('failure' in opened) return markFailed(system, transcriptId, opened.failure);
  // Пока открывали поток, сотрудник мог отозвать разрешение или удалить материал.
  const stillAllowed = async () => {
    const current = await recordingConfig();
    if (!current.transcription || (row.callId && !current.recording)) return false;
    return withActor(system, async (tx) => {
      const [active] = await tx.select({ id: callTranscripts.transcriptId }).from(callTranscripts)
        .where(and(eq(callTranscripts.transcriptId, transcriptId), eq(callTranscripts.state, 'pending'),
          liveTranscript(current.keepDays)));
      if (!active || !row.callId) return !!active;
      const [recording] = await tx.select({ id: callRecordings.recordingId }).from(callRecordings)
        .where(validRecording(row.callId, current.keepDays));
      return !!recording;
    });
  };
  let outcome: TranscribeOutcome;
  try {
    if (!(await stillAllowed())) return markFailed(system, transcriptId, 'disabled');
    outcome = await transcriber.transcribe(opened.source, { language: opened.language });
  } catch {
    // Обрыв посреди передачи: звук нигде не остался, повтор возьмёт его заново.
    outcome = { ok: false, reason: 'failed' };
  } finally {
    await closeQuietly(opened.source.body);
  }
  if (!(await stillAllowed())) return markFailed(system, transcriptId, 'disabled');
  if (!outcome.ok) return outcome.reason === 'failed' ? retryOrFail() : markFailed(system, transcriptId, outcome.reason === 'too_large' ? 'too_large' : 'not_connected');
  const seconds = outcome.durationS !== null && Number.isInteger(outcome.durationS) && outcome.durationS >= 0 && outcome.durationS <= 86_400 ? outcome.durationS : null;
  const language = outcome.language && /^[a-z]{2,3}$/.test(outcome.language) ? outcome.language : null;
  const accountId = opened.accountId;
  const saved = await withActor(system, async (tx) => {
    if ((await readSettingTx(tx, TRANSCRIPTION_SETTING)) !== true ||
        (row.callId && (await readSettingTx(tx, RECORDING_SETTING)) !== true)) return false;
    const done = await tx
      .update(callTranscripts)
      .set({
        state: 'done',
        body: clampText(outcome.text, TRANSCRIPT_TEXT_MAX),
        summary: outcome.summary ? clampText(outcome.summary, TRANSCRIPT_SUMMARY_MAX) : null,
        language,
        durationS: seconds,
        provider: transcriber.provider,
        failure: null,
      })
      .where(and(eq(callTranscripts.transcriptId, transcriptId), eq(callTranscripts.state, 'pending'), sql`(${callTranscripts.callId} is null or exists(select 1 from hdh_calls m where m.call_id=${callTranscripts.callId} and not m.cc1_media_blocked))`,
    gt(callTranscripts.deleteAfter, sql`now()`)))
      .returning({ transcriptId: callTranscripts.transcriptId });
    // Секунды расшифрованного звука (план C7, решение 7): без оценки стоимости, цена сервиса неизвестна.
    if (done.length > 0 && accountId && seconds)
      await tx
        .insert(channelUsage)
        .values({ accountId, month: monthOf(now), category: TRANSCRIPTION_USAGE_CATEGORY, count: seconds, estCost: '0' })
        .onConflictDoUpdate({ target: [channelUsage.accountId, channelUsage.month, channelUsage.category], set: { count: sql`${channelUsage.count} + ${seconds}` } });
    return done.length > 0;
  });
  if (!saved) return markFailed(system, transcriptId, 'disabled');
  // Ни текста, ни итога в журнале работы.
  logEvent('info', 'channel.transcript_done', { transcriptId, seconds });
  return 'done';
}
