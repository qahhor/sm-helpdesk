import * as z from 'zod';

// Модуль hdh: события АТС OnlinePBX в общем виде (веха C6; ТЗ 19.4 "параметры OnlinePBX", 19.11; план C6, решение 2;
// решение 0271). Поля из открытых описаний интеграций: event, uuid, direction, caller, callee, date, в завершении
// call_duration и dialog_duration. Формат тела не подтверждён (вопрос 31): разбирается JSON и форма. Ссылка на запись
// (download_url) и прочие поля не берутся: записей в C6 нет (CH-45, CH-49 в C7), в базу попадает только этот вид.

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

/** Ключ события для приёма ровно один раз: звонок, вид и внутренний номер (дозвон идёт на несколько номеров). */
export const pbxEventKey = (ev: PbxEvent) => `c:${ev.callId}:${ev.kind}${(ev.kind === 'ringing' || ev.kind === 'answered') && ev.extension ? `:${ev.extension}` : ''}`;
