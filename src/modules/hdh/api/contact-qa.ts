import 'server-only';
import { and, eq, gte, isNotNull } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { readSetting, readSettingTx, type StaffContext, writeAudit } from '@/modules/hdc/api';
import { timelineSources } from '@/modules/hdt/api/timeline';
import { calls, callRecordings, callTranscripts } from '../schema';
import { recordingConfig, validRecording } from '../core/recordings';
import { liveTranscript } from '../core/transcripts';
import { requireLine } from './guards';

function recorded(tx: Tx, callId: string, orgId: string, to: number, days: number, agentId?: string) {
  return tx
    .select({ duration: calls.durationS })
    .from(calls)
    .innerJoin(callRecordings, eq(callRecordings.callId, calls.callId))
    .where(
      and(
        eq(calls.callId, callId),
        eq(calls.orgId, orgId),
        isNotNull(calls.answeredOn),
        isNotNull(calls.endedOn),
        agentId ? eq(calls.staffUserId, agentId) : undefined,
        gte(calls.durationS, to),
        validRecording(callId, days),
      ),
    )
    .limit(1);
}

/** Участник передачи уже проверен по контакту. Только при явной ручной разметке можно учитывать второго оператора. */
export async function reviewRecordingCheck(ctx: StaffContext) {
  const admin = requireLine(ctx).staffRole === 'admin';
  const { keepDays } = await recordingConfig();
  return async (
    tx: Tx,
    callId: string,
    orgId: string,
    agentId: string,
    to: number,
    confirmedTransfer: boolean,
    attributed: boolean,
  ) => {
    if (!admin || !attributed) return false;
    if ((await readSettingTx(tx, 'telephony.recording')) !== true) return false;
    const [row] = await recorded(tx, callId, orgId, to, keepDays, confirmedTransfer ? undefined : agentId).for('share', { of: calls });
    return !!row;
  };
}

/** Не отдаём адрес провайдера. Само прослушивание повторно проверяет права и регистрирует маршрут записи. */
export async function reviewMedia(ctx: StaffContext, input: unknown) {
  const detail = await reviewMediaDetail(ctx, input);
  return detail && 'duration' in detail ? detail : null;
}

export async function reviewMediaDetail(ctx: StaffContext, input: unknown) {
  const actor = requireLine(ctx);
  const parsed = z.strictObject({ callId: z.uuid(), orgId: z.uuid() }).safeParse(input);
  if (actor.staffRole !== 'admin' || !parsed.success) return null;
  const { callId, orgId } = parsed.data;
  const cfg = await recordingConfig();
  // Повторная проверка области CC1 защищает открытую карточку при отзыве доступа.
  if (!(await timelineSources(ctx, orgId))?.verify) return null;
  if (!cfg.recording) return { reason: 'recordingDisabled' } as const;
  const showText = cfg.transcription && (await readSetting('cc1.transcription')) === true;
  return withActor(actor, async (tx) => {
    const [call] = await recorded(tx, callId, orgId, 1, cfg.keepDays);
    if (!call) {
      const [row] = await tx.select({ id: callRecordings.recordingId, answered: calls.answeredOn, ended: calls.endedOn })
        .from(calls).leftJoin(callRecordings, eq(calls.callId, callRecordings.callId))
        .where(and(eq(calls.orgId, orgId), eq(calls.callId, callId)));
      if (!row) return null;
      if (!row.answered || !row.ended) return { reason: 'incomplete' } as const;
      return { reason: row.id ? 'expired' : 'missing' } as const;
    }
    const [transcript] = showText
      ? await tx
          .select({ text: callTranscripts.body, language: callTranscripts.language, failure: callTranscripts.failure, state: callTranscripts.state })
          .from(callTranscripts)
          .where(
            and(
              eq(callTranscripts.callId, callId),
              liveTranscript(cfg.keepDays),
            ),
          )
          .limit(1)
      : [];
    const complete = transcript?.state === 'done' ? transcript : undefined;
    if (complete?.text) await writeAudit(tx, { action: 'call.transcript_read', objectType: 'call', objectId: callId, orgId });
    return { duration: call.duration, transcript: complete, tooLong: transcript?.failure === 'too_large' };
  });
}
