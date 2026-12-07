import 'server-only';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { cleanupCallMediaTx } from '../core/recordings';
import { runTranscription, type TranscriptionAttempt, type TranscriptionResult } from '../core/transcripts';

// Модуль hdh, слой api: задачи фонового процесса для записей и расшифровки (веха C7; план C7, решения 7, 8; решение
// 0273). channel.transcribe расшифровывает одну строку (в задаче только её идентификатор); ночной шаг очистки удаляет
// ссылки на записи и расшифровки старше срока telephony.keep_days.

const jobData = z.object({ transcriptId: z.uuid() });

/**
 * Задача channel.transcribe. attempt: номер попытки и предел повторов pg-boss; без них попытка считается последней.
 * Сбой сервиса до последней попытки бросает ошибку: pg-boss повторит задачу.
 */
export async function runTranscriptionJob(system: SystemActor, data: unknown, attempt?: TranscriptionAttempt): Promise<TranscriptionResult> {
  const { transcriptId } = jobData.parse(data);
  return runTranscription(system, transcriptId, attempt ?? { retryCount: 0, retryLimit: 0 });
}

/** Ночная очистка ссылок и расшифровок старше срока (шаг maintenance.cleanup). Число удалённых строк. */
export async function cleanupCallMedia(system: SystemActor, now: Date): Promise<number> {
  return cleanupCallMediaTx(system, now);
}
