import 'server-only';
import { and, eq, gt, inArray, lte, lt, or, sql } from 'drizzle-orm';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { deleteInBatches, readSettings, writeAudit } from '@/modules/hdc/api';
import { getSecretBox } from '@/security/secret-box';
import type { ChannelAccount } from '../adapter';
import { pbxApiFor } from './pbx-client';
import { type PbxEvent, recordingUrlOf, sealedRecordingOf, storedPbxEvent } from '../pbx-events';
import { KEEP_DAYS_DEFAULT, KEEP_DAYS_MAX, KEEP_DAYS_MIN, RECORDING_HOSTS_MAX, RECORDING_HOSTS_SETTING, RECORDING_SETTING, KEEP_DAYS_SETTING, TRANSCRIPTION_SETTING, VOICE_AUTO_SETTING } from '../pref';
import { callRecordings, calls, callTranscripts, channelAccounts, channelInbound } from '../schema';

// Модуль hdh, слой core: ссылки на записи разговоров (веха C7; ТЗ 19.11, CH-45, CH-49, C-T11; план C7, решения 1-4,
// 8; решения 0272, 0273).
//
// Поток ссылки. Вебхук АТС при включённой настройке telephony.recording шифрует download_url события call-end и
// кладёт в сырое событие только шифр (поле recording). Разбор события переносит шифр в hdh_call_recordings и в той же
// транзакции стирает его из сырого события. При выключенной настройке ссылка отбрасывается сразу, как в C6.
//
// Прослушивание: сотрудник линии получает перенаправление на ссылку АТС (свежую по uuid, если АТС это умеет, иначе
// сохранённую), только на домен АТС или узел из настройки telephony.recording_hosts, с записью аудита
// call.recording_listened в той же транзакции, что читает ссылку. Звук портал не скачивает и не проигрывает.

/** voiceAuto: голосовые из каналов расшифровываются сами (VC1-3); всегда false при выключенной расшифровке. */
export type RecordingConfig = { recording: boolean; transcription: boolean; voiceAuto: boolean; keepDays: number; hosts: string[] };

/** Имя узла: буквы, цифры, дефисы, хотя бы одна точка. */
export const HOST_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Настройки записи и расшифровки одной выборкой. Читать до транзакции: настройки читает система. */
export async function recordingConfig(): Promise<RecordingConfig> {
  const values = await readSettings([RECORDING_SETTING, TRANSCRIPTION_SETTING, VOICE_AUTO_SETTING, KEEP_DAYS_SETTING, RECORDING_HOSTS_SETTING]);
  const keep = values.get(KEEP_DAYS_SETTING);
  const hosts = values.get(RECORDING_HOSTS_SETTING);
  return {
    recording: values.get(RECORDING_SETTING) === true,
    transcription: values.get(TRANSCRIPTION_SETTING) === true,
    voiceAuto: values.get(TRANSCRIPTION_SETTING) === true && values.get(VOICE_AUTO_SETTING) === true,
    keepDays: typeof keep === 'number' && Number.isInteger(keep) && keep >= KEEP_DAYS_MIN && keep <= KEEP_DAYS_MAX ? keep : KEEP_DAYS_DEFAULT,
    hosts: Array.isArray(hosts) ? hosts.filter((h): h is string => typeof h === 'string' && HOST_PATTERN.test(h)).slice(0, RECORDING_HOSTS_MAX) : [],
  };
}

/** Контекст шифра: ссылка, перенесённая к другому звонку, не расшифруется. */
const contextOf = (accountId: string, externalCallId: string) => `hdh_call_recordings:${accountId}:${externalCallId}`;

export function sealRecordingUrl(url: string, accountId: string, externalCallId: string): string {
  return getSecretBox().seal(url, contextOf(accountId, externalCallId));
}

export function openRecordingUrl(sealed: string, accountId: string, externalCallId: string): string | null {
  try {
    return getSecretBox().open(sealed, contextOf(accountId, externalCallId));
  } catch {
    return null;
  }
}

/**
 * Узел ссылки разрешён (C7-I9): https, порт по умолчанию, без имени и пароля, узел ровно домен АТС или узел из
 * настройки. Поддомены и похожие имена не проходят: поддельное событие не делает портал открытым перенаправлением.
 */
export function hostAllowed(value: string, domain: string, hosts: readonly string[]): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return (domain !== '' && host === domain.toLowerCase()) || hosts.includes(host);
}

const domainOf = (config: Record<string, unknown>) => (typeof config.domain === 'string' ? config.domain : '');

/**
 * Событие АТС перед записью в сырое событие (вебхук). Завершение со ссылкой при включённой записи получает шифр
 * ссылки в поле recording; иначе событие как в C6, ссылка отбрасывается.
 */
export async function withRecording(accountId: string, ev: PbxEvent, body: unknown): Promise<PbxEvent | (PbxEvent & { recording: string })> {
  if (ev.kind !== 'end') return ev;
  const url = recordingUrlOf(body);
  if (!url) return ev;
  const { recording } = await recordingConfig();
  return recording ? { ...ev, recording: sealRecordingUrl(url, accountId, ev.callId) } : ev;
}

/**
 * Разбор события АТС после звонка (задача channel.inbound): шифр ссылки из сырого события в hdh_call_recordings (при
 * включённой записи и найденном звонке) и стирание его из сырого события - одной транзакцией. Повтор строки не
 * добавляет. Ссылки нет: ничего не делается.
 */
export async function keepRecording(system: SystemActor, account: Pick<ChannelAccount, 'accountId'>, row: { inboundId: string; raw: unknown }): Promise<void> {
  const sealed = sealedRecordingOf(row.raw);
  if (!sealed) return;
  const ev = storedPbxEvent(row.raw);
  const cfg = await recordingConfig();
  const stored = await withActor(system, async (tx) => {
    let kept = false;
    if (cfg.recording && ev && openRecordingUrl(sealed, account.accountId, ev.callId) !== null) {
      const [call] = await tx
        .select({ callId: calls.callId })
        .from(calls)
        .where(and(eq(calls.accountId, account.accountId), eq(calls.externalCallId, ev.callId)))
        .limit(1);
      if (call) {
        const inserted = await tx
          .insert(callRecordings)
          .values({ callId: call.callId, sealedUrl: sealed, deleteAfter: sql`now() + make_interval(days => ${cfg.keepDays})` })
          .onConflictDoNothing({ target: callRecordings.callId })
          .returning({ recordingId: callRecordings.recordingId });
        kept = inserted.length > 0;
      }
    }
    await tx
      .update(channelInbound)
      .set({ raw: sql`${channelInbound.raw} - 'recording'` })
      .where(eq(channelInbound.inboundId, row.inboundId));
    return kept;
  });
  // Ни ссылки, ни номера в журнале работы: только аккаунт и итог.
  logEvent('info', 'channel.pbx_recording', { accountId: account.accountId, kept: stored });
}

/** Ночная очистка может ещё не пройти. Проверяем оба срока непосредственно при чтении. */
export function validRecording(callId: string | string[], days: number) {
  return and(
    typeof callId === 'string' ? eq(callRecordings.callId, callId) : inArray(callRecordings.callId, callId),
    sql`exists (select 1 from hdh_calls m where m.call_id=${callRecordings.callId} and not m.cc1_media_blocked)`,
    gt(callRecordings.deleteAfter, sql`now()`),
    gt(callRecordings.receivedOn, sql`now() - make_interval(days => ${days})`),
  );
}

/** Звонок с записью глазами сотрудника: аккаунт, идентификатор АТС, организация, домен АТС. null: нет звонка или записи. */
async function recordedCallOf(
  actor: StaffActor | SystemActor,
  callId: string,
): Promise<{ callId: string; accountId: string; externalCallId: string; orgId: string | null; domain: string; account: { accountId: string; kind: 'pbx'; secretRef: string | null; config: Record<string, unknown> } } | null> {
  const { keepDays } = await recordingConfig();
  const [row] = await withActor(actor, (tx) =>
    tx
      .select({ callId: calls.callId, accountId: calls.accountId, externalCallId: calls.externalCallId, orgId: calls.orgId, config: channelAccounts.config, secretRef: channelAccounts.secretRef })
      .from(calls)
      .innerJoin(callRecordings, eq(callRecordings.callId, calls.callId))
      .innerJoin(channelAccounts, eq(channelAccounts.accountId, calls.accountId))
      .where(validRecording(callId, keepDays))
      .limit(1),
  );
  return row
    ? {
        callId: row.callId,
        accountId: row.accountId,
        externalCallId: row.externalCallId,
        orgId: row.orgId,
        domain: domainOf(row.config),
        account: { accountId: row.accountId, kind: 'pbx', secretRef: row.secretRef, config: row.config },
      }
    : null;
}

/** Есть ли у звонка сохранённая ссылка на запись (под актором вызывающего). */
export async function hasRecording(actor: StaffActor | SystemActor, callId: string): Promise<boolean> {
  return (await recordedCallOf(actor, callId)) !== null;
}

/** Свежая ссылка от АТС по uuid, если АТС это умеет (решение 4). Сбой АТС: null, берётся сохранённая. */
async function freshLink(call: { domain: string; externalCallId: string; account: Parameters<typeof pbxApiFor>[0] }): Promise<string | null> {
  const { domain, externalCallId } = call;
  const api = await pbxApiFor(call.account);
  if (!api.enabled) return null;
  try {
    const answer = await api.recordingLink(domain, externalCallId);
    return answer.ok ? answer.url : null;
  } catch {
    return null;
  }
}

/**
 * Ссылка для прослушивания (CH-49, C-T11). Настройка выключена, звонка или записи нет, ссылка не открывается или ведёт
 * на чужой узел: null без записи аудита. Иначе запись call.recording_listened в той же транзакции, что читает ссылку.
 */
export async function listenUrl(actor: StaffActor, callId: string): Promise<string | null> {
  if (!(await recordingConfig()).recording) return null;
  const call = await recordedCallOf(actor, callId);
  if (!call) return null;
  const fresh = await freshLink(call);
  const cfg = await recordingConfig();
  if (!cfg.recording) return null;
  return withActor(actor, async (tx) => {
    const [rec] = await tx.select({ sealedUrl: callRecordings.sealedUrl }).from(callRecordings).where(validRecording(callId, cfg.keepDays)).limit(1);
    if (!rec) return null;
    const url = fresh ?? openRecordingUrl(rec.sealedUrl, call.accountId, call.externalCallId);
    if (!url || !hostAllowed(url, call.domain, cfg.hosts)) {
      logEvent('warn', 'channel.recording_denied', { callId, reason: url ? 'host' : 'sealed' });
      return null;
    }
    await writeAudit(tx, { action: 'call.recording_listened', objectType: 'call', objectId: callId, ...(call.orgId ? { orgId: call.orgId } : {}), diff: { fresh: fresh !== null } });
    return url;
  });
}

/** Ссылка для передачи записи в сервис расшифровки (фоновая задача): та же проверка узла, без аудита (не человек). */
export async function transcriptionUrl(system: SystemActor, callId: string, hosts: readonly string[]): Promise<string | null> {
  const call = await recordedCallOf(system, callId);
  if (!call) return null;
  const fresh = await freshLink(call);
  const cfg = await recordingConfig();
  if (!cfg.recording || !cfg.transcription) return null;
  const [rec] = await withActor(system, (tx) => tx.select({ sealedUrl: callRecordings.sealedUrl }).from(callRecordings).where(validRecording(callId, cfg.keepDays)).limit(1));
  if (!rec) return null;
  const url = fresh ?? openRecordingUrl(rec.sealedUrl, call.accountId, call.externalCallId);
  return url && hostAllowed(url, call.domain, hosts) && hostAllowed(url, call.domain, cfg.hosts) ? url : null;
}

/**
 * Ночная очистка (план C7, решение 8): ссылки и расшифровки старше срока. Срок из настройки применяется и к прежним
 * строкам: сокращение срока удаляет их в ту же ночь. Возвращает число удалённых строк.
 */
export async function cleanupCallMediaTx(system: SystemActor, now: Date): Promise<number> {
  const { keepDays } = await recordingConfig();
  const border = new Date(now.getTime() - keepDays * 86_400_000);
  // Пачками своими короткими транзакциями (HDH1, М4; решение 0600): сокращение срока не удаляет всё одной транзакцией.
  const recordings = await deleteInBatches(system, { table: callRecordings, id: callRecordings.recordingId, where: or(lte(callRecordings.deleteAfter, now), lt(callRecordings.receivedOn, border)) });
  const transcripts = await deleteInBatches(system, { table: callTranscripts, id: callTranscripts.transcriptId, where: or(lte(callTranscripts.deleteAfter, now), lt(callTranscripts.createdOn, border)) });
  return recordings + transcripts;
}

/**
 * Обезличивание человека (ТЗ 14.6; план C7, решение 8): ссылки и расшифровки его звонков (подсказка по номеру) и
 * расшифровки его голосовых вложений удаляются сразу, одной транзакцией системы.
 */
export async function forgetPersonTx(system: SystemActor, userId: string, voiceIds: readonly string[]): Promise<{ recordings: number; transcripts: number }> {
  return withActor(system, async (tx) => {
    const own = tx.select({ callId: calls.callId }).from(calls).where(eq(calls.userId, userId));
    const recordings = await tx.delete(callRecordings).where(inArray(callRecordings.callId, own)).returning({ id: callRecordings.recordingId });
    const byCall = await tx.delete(callTranscripts).where(inArray(callTranscripts.callId, own)).returning({ id: callTranscripts.transcriptId });
    const byVoice = voiceIds.length > 0 ? await tx.delete(callTranscripts).where(inArray(callTranscripts.attachmentId, [...voiceIds])).returning({ id: callTranscripts.transcriptId }) : [];
    return { recordings: recordings.length, transcripts: byCall.length + byVoice.length };
  });
}

/** Отвязка канала: расшифровки голосовых вложений этого человека из этого канала. */
export async function forgetVoiceTx(system: SystemActor, voiceIds: readonly string[]): Promise<number> {
  if (voiceIds.length === 0) return 0;
  const removed = await withActor(system, (tx) => tx.delete(callTranscripts).where(inArray(callTranscripts.attachmentId, [...voiceIds])).returning({ id: callTranscripts.transcriptId }));
  return removed.length;
}
