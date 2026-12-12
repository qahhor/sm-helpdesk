import { createHmac, timingSafeEqual } from 'node:crypto';

// Ссылка оценки из письма (FR-TK-11, UX-C-07). В письме о закрытии обращения автор видит пять ссылок с оценками.
// Ссылка несёт номер обращения, автора и подпись: без входа в портал по ней можно только поставить оценку этому
// обращению. Срока у ссылки нет: оценка ставится один раз. Ключ подписи общий с адресами ответа, но подписывается
// другая строка (приставка "csat:"): подпись адреса ответа, которую видно в пересланном письме, ссылкой не станет.

const TOKEN = /^([1-9]\d{0,14})\.([0-9a-f]{32})\.([0-9a-f]{32})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const sign = (number: number, userHex: string, secret: string) => createHmac('sha256', secret).update(`csat:${number}:${userHex}`).digest('hex').slice(0, 32);

export function csatToken(number: number, userId: string, secret: string): string {
  if (!UUID.test(userId) || !Number.isSafeInteger(number) || number <= 0) throw new Error('ссылка оценки: неверные данные');
  const userHex = userId.replaceAll('-', '');
  return `${number}.${userHex}.${sign(number, userHex, secret)}`;
}

/** Номер обращения и автор из ссылки. Порча формата или подпись не этим ключом: null. */
export function parseCsatToken(token: string, secrets: readonly string[]): { number: number; userId: string } | null {
  const match = TOKEN.exec(token);
  if (!match) return null;
  const [, digits, userHex, signature] = match as unknown as [string, string, string, string];
  const number = Number(digits);
  const given = Buffer.from(signature, 'hex');
  const valid = secrets.some((secret) => timingSafeEqual(given, Buffer.from(sign(number, userHex, secret), 'hex')));
  if (!valid) return null;
  return { number, userId: `${userHex.slice(0, 8)}-${userHex.slice(8, 12)}-${userHex.slice(12, 16)}-${userHex.slice(16, 20)}-${userHex.slice(20)}` };
}

/**
 * Скрывает ссылки оценки в тексте письма. Клиент может переслать письмо о закрытии в поддержку: без этого подпись
 * попала бы в текст обращения, и сотрудник мог бы поставить оценку за автора (итоговая проверка волны 3).
 */
export function maskCsatLinks(text: string): string {
  return text.replace(/rate\?t=\d{1,15}\.[0-9a-f]{32}\.[0-9a-f]{32}(?:&(?:amp;)?score=\d)?/g, 'rate');
}

// --- Кнопки оценки в Telegram (план SQ1, шаг SQ1-2, решение 0422) ---
// Данные кнопки до 64 байт: "cs:<оценка>:<причина>:<номер в base36>:<подпись>". Получатель не в данных, а в подписи:
// его называет привязка бота, как у кнопок Теза. Своя подписываемая строка (приставка "csc:"): подпись ссылки оценки
// или адреса ответа кнопкой не станет. Причина: "-" (нет) или первая буква кода причины.

const REASON_CODES = { slow: 's', not_solved: 'n', unclear: 'u', other: 'o' } as const;
type CallbackReason = keyof typeof REASON_CODES;
const REASON_OF: Record<string, CallbackReason> = { s: 'slow', n: 'not_solved', u: 'unclear', o: 'other' };
const CALLBACK = /^cs:([1-5]):([-snuo]):([0-9a-z]{1,11}):([0-9a-f]{12})$/;

const callbackMac = (number: number, userHex: string, score: number, reason: string, secret: string) =>
  createHmac('sha256', secret).update(`csc:${number}:${userHex}:${score}:${reason}`).digest('hex').slice(0, 12);

export function csatCallbackData(input: { number: number; userId: string; score: number; reason?: CallbackReason }, secret: string): string {
  if (!UUID.test(input.userId) || !Number.isSafeInteger(input.number) || input.number <= 0 || ![1, 2, 3, 4, 5].includes(input.score)) throw new Error('кнопка оценки: неверные данные');
  const reason = input.reason ? REASON_CODES[input.reason] : '-';
  return `cs:${input.score}:${reason}:${input.number.toString(36)}:${callbackMac(input.number, input.userId.replaceAll('-', ''), input.score, reason, secret)}`;
}

/** Оценка из данных кнопки, если подпись выдана этому получателю; иначе null. */
export function parseCsatCallbackData(data: string, userId: string, secrets: readonly string[]): { number: number; score: number; reason: CallbackReason | null } | null {
  const match = CALLBACK.exec(data);
  if (!match || !UUID.test(userId)) return null;
  const [, s, r, n, signature] = match as unknown as [string, string, string, string, string];
  const number = parseInt(n, 36);
  const score = Number(s);
  const userHex = userId.replaceAll('-', '');
  const given = Buffer.from(signature, 'hex');
  if (!secrets.some((secret) => timingSafeEqual(given, Buffer.from(callbackMac(number, userHex, score, r, secret), 'hex')))) return null;
  return { number, score, reason: r === '-' ? null : (REASON_OF[r] ?? null) };
}
