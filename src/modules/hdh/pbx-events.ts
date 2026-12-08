import * as z from 'zod';

// Модуль hdh: события АТС OnlinePBX в общем виде (веха C6; ТЗ 19.4 "параметры OnlinePBX", 19.11; план C6, решение 2;
// решение 0271). Поля из открытых описаний интеграций: event, uuid, direction, caller, callee, date, в завершении
// call_duration и dialog_duration. Формат тела не подтверждён (вопрос 31): разбирается JSON и форма. Ссылка на запись
// (download_url) в общий вид не входит: при включённой записи (веха C7) её берёт recordingUrlOf, и в сырое событие она
// ложится только зашифрованной (поле recording), откуда разбор переносит её в hdh_call_recordings.

export type PbxEventKind = 'start' | 'ringing' | 'answered' | 'missed' | 'end';

/** Событие звонка после разбора; так оно и хранится в сыром событии канала. */
export type PbxEvent = {
  kind: PbxEventKind;
  callId: string;
  direction: 'in' | 'out';
  clientNumber: string | null;
  extension: string | null;
  /** Время события по АТС, секунды Unix. */
  at: number;
  /** Длительность звонка и разговора в секундах (завершение). */
  callS: number | null;
  dialogS: number | null;
};

const KIND: Record<string, PbxEventKind> = {
  'call-start': 'start',
  'call-user-start': 'ringing',
  'call-answered': 'answered',
  'call-transfer-answered': 'answered',
  'call-missed': 'missed',
  'call-end': 'end',
};

const text = z.union([z.string().max(200), z.number()]).transform(String).optional();
const body = z.object({
  event: z.string().max(40),
  uuid: z.string().regex(/^[A-Za-z0-9_.:-]{1,100}$/),
  direction: z.string().max(20).optional(),
  caller: text,
  callee: text,
  date: text,
  call_duration: text,
  dialog_duration: text,
});

/**
 * Номер клиента в международном виде. Короткий номер (до 6 цифр) это внутренний номер, не клиент. Девять цифр:
 * местный номер Узбекистана без кода страны (предположение до сверки на тестовом номере).
 */
export function clientNumberOf(value: string | undefined): string | null {
  const digits = (value ?? '').replace(/[^0-9]/g, '');
  if (digits.length <= 6) return null;
  const full = digits.length === 9 ? `998${digits}` : digits;
  return /^[0-9]{8,15}$/.test(full) ? `+${full}` : null;
}

/** Внутренний номер сотрудника: от 1 до 6 цифр. */
export function extensionOf(value: string | undefined): string | null {
  const digits = (value ?? '').trim();
  return /^[0-9]{1,6}$/.test(digits) ? digits : null;
}

const directionOf = (value: string | undefined): 'in' | 'out' | null => {
  const v = (value ?? '').toLowerCase();
  if (v === 'in' || v === 'inbound' || v === 'incoming') return 'in';
  if (v === 'out' || v === 'outbound' || v === 'outgoing') return 'out';
  return null;
};

const seconds = (value: string | undefined): number | null => {
  if (value === undefined || !/^[0-9]{1,6}$/.test(value.trim())) return null;
  const n = Number(value);
  return n <= 86_400 ? n : null;
};

const timeOf = (value: string | undefined, now: number): number => {
  if (value && /^[0-9]{9,11}$/.test(value.trim())) return Number(value);
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? now : Math.floor(parsed / 1000);
};

/**
 * Тело вебхука АТС в общий вид. null: не событие звонка (вид не из шести, внутренний звонок между сотрудниками,
 * неверные поля). now: секунды Unix на случай события без времени.
 */
export function parsePbxBody(raw: unknown, now: number): PbxEvent | null {
  const parsed = body.safeParse(raw);
  if (!parsed.success) return null;
  const b = parsed.data;
  const kind = KIND[b.event];
  const direction = directionOf(b.direction);
  if (!kind || !direction) return null;
  const client = direction === 'in' ? b.caller : b.callee;
  const staff = direction === 'in' ? b.callee : b.caller;
  return {
    kind,
    callId: b.uuid,
    direction,
    clientNumber: clientNumberOf(client),
    extension: extensionOf(staff),
    at: timeOf(b.date, now),
    callS: seconds(b.call_duration),
    dialogS: seconds(b.dialog_duration),
  };
}

/**
 * Звонок из журнала АТС (веха C7, поток Д, пункт 2; решение 0277) в полях события АТС: uuid, direction, caller,
 * callee, date (начало звонка, секунды Unix), call_duration и dialog_duration (секунды), download_url. Настоящая
 * реализация PbxApi приводит ответ метода истории звонков к этому виду, разбор дальше общий с вебхуком.
 */
export type PbxCallRecord = {
  uuid: string;
  direction: string;
  caller: string;
  callee: string;
  date: number;
  call_duration: number;
  dialog_duration: number;
  download_url?: string;
};

/**
 * Звонок из журнала АТС в событие завершения тем же разбором, что тело вебхука call-end (CH-10: у сверки нет своей
 * логики звонка). Время события: начало плюс длительность звонка. null: не событие звонка (внутренний, неверные поля).
 */
export function pbxEventOfRecord(record: PbxCallRecord, now: number): PbxEvent | null {
  const { uuid, direction, caller, callee, date, call_duration, dialog_duration } = record;
  if (!Number.isInteger(date) || !Number.isInteger(call_duration) || call_duration < 0) return null;
  return parsePbxBody({ event: 'call-end', uuid, direction, caller, callee, date: date + call_duration, call_duration, dialog_duration }, now);
}

/** Тело запроса АТС: JSON или форма. null: не разобрать. */
export function pbxBodyOf(text: string, contentType: string | null): unknown {
  if ((contentType ?? '').includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(text));
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return /^[A-Za-z0-9_%.+=&-]*$/.test(text) && text.includes('=') ? Object.fromEntries(new URLSearchParams(text)) : null;
  }
}

/** Сохранённое событие обратно в общий вид (сырое событие канала, разбор фоновой задачей). */
const stored = z.object({
  kind: z.enum(['start', 'ringing', 'answered', 'missed', 'end']),
  callId: z.string().regex(/^[A-Za-z0-9_.:-]{1,100}$/),
  direction: z.enum(['in', 'out']),
  clientNumber: z.string().regex(/^\+[0-9]{5,20}$/).nullable(),
  extension: z.string().regex(/^[0-9]{1,10}$/).nullable(),
  at: z.number().int().nonnegative(),
  callS: z.number().int().nonnegative().nullable(),
  dialogS: z.number().int().nonnegative().nullable(),
});

export function storedPbxEvent(raw: unknown): PbxEvent | null {
  const parsed = stored.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/**
 * Ссылка на запись из тела события завершения (веха C7, CH-45; план C7, решения 2, 4): только https, без имени и
 * пароля в адресе, не длиннее 2000 знаков. null: ссылки нет или она негодная. Узел проверяется при выдаче (C7-I9).
 */
export function recordingUrlOf(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = (raw as Record<string, unknown>).download_url;
  if (typeof value !== 'string' || value.length > 2000) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && !url.username && !url.password && url.hostname ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Зашифрованная ссылка на запись в сохранённом событии (поле recording, веха C7). null: её нет. */
export function sealedRecordingOf(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = (raw as Record<string, unknown>).recording;
  return typeof value === 'string' && /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value) && value.length <= 4000 ? value : null;
}

/** Ключ события для приёма ровно один раз: звонок, вид и внутренний номер (дозвон идёт на несколько номеров). */
export const pbxEventKey = (ev: PbxEvent) => `c:${ev.callId}:${ev.kind}${(ev.kind === 'ringing' || ev.kind === 'answered') && ev.extension ? `:${ev.extension}` : ''}`;
