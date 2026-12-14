import 'server-only';
import { redeemAllowed } from './redeem-limit';
import { isAPIError } from 'better-auth/api';
import { z } from 'zod';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/i18n/locales';
import { RATE_RULES } from '@/modules/hdc/pref';
import { clientIp, consumeRateLimit, ipRateKey, rateKey } from '@/modules/hdc/api';
import { logEvent } from '@/lib/log';
import { getBotCheck } from '@/security/bot-check';
import { getAuth } from '../auth/instance';
import { isLoginLinkRecipient } from '../core/email';
import { emailInput } from '../input';
import { safeReturnPath } from '../util';
import type { RequestInfo } from './request';

// Вход по ссылке на подтверждённый email (FR-ID-06, решение 0016).
//
// Ответ на запрос ссылки один и тот же для любого адреса: по нему нельзя узнать, есть ли такая учётная запись.
// Ссылка ведёт на страницу портала с кнопкой "Войти": почтовый сканер, открывший ссылку, её не тратит.

/** Запись об отказе по IP: не чаще раза в час на IP. */
const IP_LIMIT_NOTE = { limit: 1, windowSec: 3600 } as const;

const localeOf = (value: unknown): Locale => (typeof value === 'string' && isLocale(value) ? value : DEFAULT_LOCALE);

/**
 * Запрос ссылки для входа. Письмо уходит, только если адрес подтверждён, это не сотрудник
 * и у человека есть действующее членство. Счётчики (5 в час на адрес, 200 в час на IP) считаются
 * для любого адреса. С defer (действие формы передаёт after) письмо уходит после ответа.
 */
export async function requestLoginLink(input: unknown, request: Pick<RequestInfo, 'headers'>, defer?: (task: () => Promise<void>) => void): Promise<{ ok: true }> {
  const raw = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const locale = localeOf(raw.locale);
  const next = safeReturnPath(raw.next, `/${locale}`);
  const email = emailInput.safeParse(raw.email);

  const ip = clientIp(request.headers);
  // Проверка "не робот" первой: робот не расходует счётчики адреса и не мешает человеку получить ссылку.
  // Не прошла: ответ тот же, письмо не уходит. Сервис недоступен: дальше решают счётчики.
  const check = getBotCheck();
  if (check.enabled && (await check.verify(raw.botToken, ip)) === 'failed') return { ok: true };

  const byIp = await consumeRateLimit(ipRateKey('login-link:ip', request.headers), RATE_RULES.loginLinkPerIp);
  // Отказ по IP: одна запись журнала процесса на IP в час, без адреса и IP (план HDU1, Г2; решение 0560).
  if (!byIp.allowed && (await consumeRateLimit(ipRateKey('login-link:ip-noted', request.headers), IP_LIMIT_NOTE)).allowed)
    logEvent('warn', 'identity.login_link_ip_limited', { retryAfterSec: byIp.retryAfterSec });
  // Сверх предела IP счётчик адреса не расходуется: поток с одного адреса не лишает человека его ссылок.
  if (!byIp.allowed || !email.success) return { ok: true };
  const byAddress = await consumeRateLimit(rateKey('login-link:email', email.data), RATE_RULES.loginLinkPerAddress);
  if (!byAddress.allowed) return { ok: true };
  if (!(await isLoginLinkRecipient(email.data))) return { ok: true };

  // Библиотека записывает хеш токена и вызывает отправку письма (auth/mail.ts) с языком и адресом возврата.
  const send = async () => {
    const auth = await getAuth();
    await auth.api.signInMagicLink({ body: { email: email.data, metadata: { locale, next } }, headers: new Headers() });
  };
  // Отправка после ответа (план MR5, пункт В; решение 0501): иначе ответ известному адресу ждёт почту, а неизвестному
  // приходит сразу, и по времени можно перебрать клиентов. Сбой отправки виден в журнале работы, ответ тот же.
  if (defer) {
    defer(() => send().catch((error: unknown) => logEvent('error', 'auth.login_link_send_failed', { error })));
    return { ok: true };
  }
  await send();
  return { ok: true };
}

const completeInput = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/) });

/**
 * Вход по ссылке: нажатие кнопки "Войти" на странице ссылки. Ссылка срабатывает один раз и живёт 15 минут.
 * Недействительная, просроченная и использованная ссылка дают один ответ.
 */
export async function completeLoginLink(
  input: unknown,
  request: RequestInfo,
): Promise<{ ok: true; next: string } | { ok: false; code: 'link_invalid' | 'rate_limited' }> {
  const raw = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const locale = localeOf(raw.locale);
  if (!(await redeemAllowed(clientIp(request.headers))).ok) return { ok: false, code: 'rate_limited' };
  const parsed = completeInput.safeParse(raw);
  if (!parsed.success) return { ok: false, code: 'link_invalid' };
  const auth = await getAuth();
  try {
    // Без адреса возврата библиотека не перенаправляет, а отвечает данными сессии и куками.
    const result = await auth.api.magicLinkVerify({ query: { token: parsed.data.token }, headers: request.headers, returnHeaders: true });
    request.setCookies(result.headers);
  } catch (error) {
    // Ошибки ссылки библиотека отдаёт перенаправлением на страницу ошибки: для нас это одна причина.
    if (isAPIError(error)) return { ok: false, code: 'link_invalid' };
    throw error;
  }
  return { ok: true, next: safeReturnPath(raw.next, `/${locale}`) };
}
