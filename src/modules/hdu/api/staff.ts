import 'server-only';
import { redeemAllowed } from './redeem-limit';
import { hashPassword } from 'better-auth/crypto';
import { encode as encodeQr } from 'uqr';
import * as z from 'zod';
import { withIdentity } from '@/db/with-identity';
import { clientIp, consumeRateLimit, ipRateKey, noteStaffSignInFailure, rateKey, resetRateLimit, writeAudit } from '@/modules/hdc/api';
import { RATE_RULES } from './rate-rules';
import { cookieValue } from '@/lib/cookies';
import { getBotCheck } from '@/security/bot-check';
import { getAuth } from '../auth/instance';
import { revokeOtherOwnSessions, revokeSessionById } from '../core/sessions';
import { staffSecondFactorRequired } from '../core/second-factor';
import { acceptStaffInvitationTx, changeStaffPasswordTx, dropPendingTwoFactor, findPendingStaffUserId, findStaff, findStaffByEmail, findStaffInvitation } from '../core/staff';
import { HduError, type HduErrorCode } from '../error';
import { emailInput, nameInput, parseInput, passwordInput, tokenInput, totpCodeInput } from '../input';
import { isCommonPassword } from '../password-rules';
import { AUTH_COOKIE_PREFIX, STAFF_PASSWORD_WAY } from '../pref';
import { hashToken } from '../tokens';
import { readSession, type RequestInfo } from './request';
import type { StaffContext } from './session';

// Вход сотрудника: пароль и второй фактор TOTP, когда его включает общая настройка (FR-ID-09, решение 0512).
// При выключенной настройке вход паролем без кода, ещё открыт вход по ссылке (api/login-link.ts).
// Вход через Smartup сотрудникам закрыт перехватчиками библиотеки входа.

const acceptInput = z.object({ token: tokenInput, name: nameInput, password: passwordInput });
// При входе длина пароля не проверяется по правилу "не короче 12": неверный пароль просто не подойдёт.
const signInInput = z.object({ email: emailInput, password: z.string().min(1).max(128) });
const codeInput = z.object({ code: totpCodeInput });
// Новый пароль не равен текущему: иначе "смена" только завершила бы сессии.
const changeInput = z
  .object({ currentPassword: z.string().min(1).max(128), newPassword: passwordInput })
  .refine((data) => data.currentPassword !== data.newPassword, { path: ['newPassword'] });

export type StaffSignInResult =
  // Второй фактор выключен общей настройкой: сессия уже открыта.
  | { step: 'done' }
  | { step: 'code' }
  // Второй фактор ещё не подключён: ключ для приложения с кодами и рисунок QR.
  | { step: 'enroll'; secret: string; qr: boolean[][] }
  | { step: 'error'; code: HduErrorCode; retryAfterSec?: number };

const accountKey = (email: string) => rateKey('staff-login:account', email);

type FailedStep = 'password' | 'rate_limited' | 'code' | 'code_locked' | 'code_reused';
/** Шаги, которые повторяются на каждой попытке во время блокировки: в журнал раз за окно (итоговая проверка). */
const ONCE_PER_LOCK: ReadonlySet<FailedStep> = new Set(['rate_limited', 'code_locked']);

/**
 * Неудачный вход сотрудника в журнал аудита с адресом (ТЗ, угроза T11; проверка main, S5). Пишется только
 * для сотрудника: попытки с чужими адресами журнал не засоряют и не раскрывают, есть ли сотрудник.
 * Неверный код после верного пароля тоже пишется: это самый явный признак украденного пароля.
 */
async function recordStaffFailure(userId: string, step: FailedStep, request: Pick<RequestInfo, 'headers'>): Promise<void> {
  // Общий счётчик неудачных входов для сигнала дежурным о подборе пароля (ТЗ 13.8): считает каждую неудачу.
  await noteStaffSignInFailure();
  if (ONCE_PER_LOCK.has(step)) {
    const once = await consumeRateLimit(rateKey(`staff-failure-audit:${step}`, userId), RATE_RULES.staffFailureAuditOnce);
    if (!once.allowed) return;
  }
  await withIdentity({ type: 'system', job: 'identity.staff.sign-in', wide: 'self' }, (tx) =>
    writeAudit(tx, { action: 'staff.sign_in_failed', objectType: 'staff', objectId: userId, diff: { step }, ip: clientIp(request.headers) }),
  );
}

async function recordFailedSignIn(email: string, step: 'password' | 'rate_limited', request: Pick<RequestInfo, 'headers'>): Promise<void> {
  const staffRow = await findStaffByEmail(email);
  if (staffRow) await recordStaffFailure(staffRow.userId, step, request);
}

const TWO_FACTOR_COOKIES = [`__Host-${AUTH_COOKIE_PREFIX}.two_factor`, `${AUTH_COOKIE_PREFIX}.two_factor`];

/** Идентификатор шага кода из куки библиотеки (значение до подписи). Пусто, если куки нет или она не того вида. */
function twoFactorIdentifier(headers: Headers): string | null {
  const header = headers.get('cookie');
  for (const name of TWO_FACTOR_COOKIES) {
    const raw = cookieValue(header, name);
    if (!raw) continue;
    let value: string;
    try {
      value = decodeURIComponent(raw);
    } catch {
      return null;
    }
    const dot = value.lastIndexOf('.');
    const identifier = dot > 0 ? value.slice(0, dot) : '';
    return /^2fa-[A-Za-z0-9_-]{10,64}$/.test(identifier) ? identifier : null;
  }
  return null;
}

/** Сотрудник, ждущий шага кода в этом браузере, по куке библиотеки. */
async function pendingStaffUserId(request: Pick<RequestInfo, 'headers'>): Promise<string | null> {
  const identifier = twoFactorIdentifier(request.headers);
  return identifier ? findPendingStaffUserId(identifier) : null;
}

/** Успешный вход сотрудника: счётчик попыток адреса обнулён, запись staff.signed_in с адресом и способом. */
async function noteStaffSignedIn(userId: string, email: string, request: Pick<RequestInfo, 'headers'>, via?: 'password'): Promise<void> {
  const staff = await findStaff(userId);
  if (!staff || staff.role === 'agent_bot') return;
  await resetRateLimit(accountKey(email));
  await withIdentity({ type: 'staff', userId, staffRole: staff.role }, (tx) =>
    writeAudit(tx, { action: 'staff.signed_in', objectType: 'staff', objectId: userId, ...(via ? { diff: { via } } : {}), ip: clientIp(request.headers) }),
  );
}

/**
 * Вход без кода при выключенной настройке у сотрудника с подключённым вторым фактором (решение 0512). Пароль уже проверила
 * библиотека и ответила шагом кода: в Better Auth 1.7 этот шаг настройкой не пропустить. Сотрудник берётся из только что
 * выданной куки шага кода, запись шага удаляется, кука браузеру не отдаётся, а сессию выдаёт закрытый путь входа портала
 * со способом staff_password. Перехватчик создания сессии пускает этот способ только при выключенной настройке.
 */
async function signInWithoutCode(request: RequestInfo, libraryHeaders: Headers): Promise<string | null> {
  const identifier = twoFactorIdentifier(withNewCookies(request, libraryHeaders));
  const userId = identifier ? await findPendingStaffUserId(identifier) : null;
  if (!identifier || !userId) return null;
  await dropPendingTwoFactor(identifier);
  const auth = await getAuth();
  try {
    const trusted = await auth.api.signInTrusted({ body: { userId, via: STAFF_PASSWORD_WAY }, headers: request.headers, returnHeaders: true });
    request.setCookies(trusted.headers);
  } catch {
    // Настройку включили между проверкой и созданием сессии: вход начинается заново.
    return null;
  }
  return userId;
}

/** Приглашение сотрудника по токену ссылки: чей это адрес. Пусто, если ссылка не действует. */
export async function describeStaffInvitation(token: unknown): Promise<{ email: string; name: string | null } | null> {
  const parsed = tokenInput.safeParse(token);
  return parsed.success ? findStaffInvitation(hashToken(parsed.data)) : null;
}

/** Сотрудник задаёт пароль по ссылке приглашения. После этого он входит и подключает второй фактор. */
export async function acceptStaffInvitation(input: unknown, request?: { headers: Headers }): Promise<void> {
  const redeem = await redeemAllowed(request ? clientIp(request.headers) : null);
  if (!redeem.ok) throw new HduError('rate_limited', { retryAfterSec: redeem.retryAfterSec });
  const data = parseInput(acceptInput, input);
  // Частый пароль отклоняется до того, как приглашение потрачено: сотрудник задаёт другой по той же ссылке.
  if (isCommonPassword(data.password)) throw new HduError('weak_password');
  await acceptStaffInvitationTx({
    tokenHash: hashToken(data.token),
    name: data.name,
    passwordHash: await hashPassword(data.password),
  });
}

/**
 * Сотрудник сам меняет пароль на странице учётной записи (ASVS 5.0.0, требования 6.2.2, 6.2.3 и 7.4.3). Нужен
 * текущий пароль; новый проверяется теми же правилами, что при приглашении (длина, частые пароли). Попыток не больше
 * 5 за 15 минут на сотрудника: форма не становится обходом ограничения попыток входа. После смены все сессии
 * сотрудника завершены, куки этого браузера убираются: дальше вход новым паролем и кодом.
 */
export async function changeStaffPassword(ctx: StaffContext, input: unknown, request: RequestInfo): Promise<void> {
  const limit = await consumeRateLimit(rateKey('staff-password-change', ctx.user.id), RATE_RULES.staffPasswordChange);
  if (!limit.allowed) throw new HduError('rate_limited', { retryAfterSec: limit.retryAfterSec });
  const data = parseInput(changeInput, input);
  if (isCommonPassword(data.newPassword)) throw new HduError('weak_password');
  await changeStaffPasswordTx(ctx.actor, { currentPassword: data.currentPassword, newPasswordHash: await hashPassword(data.newPassword), ip: clientIp(request.headers) });
  // Сессии уже удалены: библиотека входа только убирает куки этого браузера.
  const auth = await getAuth();
  try {
    const result = await auth.api.signOut({ headers: request.headers, returnHeaders: true });
    request.setCookies(result.headers);
  } catch {
    // Сессии нет: убирать нечего.
  }
}

/** Заголовки запроса с куками, которые только что поставила библиотека: для следующего вызова в том же действии. */
function withNewCookies(request: RequestInfo, responseHeaders: Headers): Headers {
  const jar = new Map<string, string>();
  for (const pair of (request.headers.get('cookie') ?? '').split('; ').filter(Boolean))
    jar.set(pair.slice(0, pair.indexOf('=')), pair);
  for (const line of responseHeaders.getSetCookie()) {
    const pair = line.split(';')[0] ?? '';
    const name = pair.slice(0, pair.indexOf('='));
    if (/max-age=0/i.test(line)) jar.delete(name);
    else jar.set(name, pair);
  }
  const headers = new Headers(request.headers);
  headers.set('cookie', [...jar.values()].join('; '));
  return headers;
}

/**
 * Первый шаг входа сотрудника: адрес и пароль.
 *
 * Счётчик попыток проверяется до пароля и одинаково для любого адреса: по ответу нельзя узнать,
 * есть ли такой сотрудник. Неверный адрес и неверный пароль дают один и тот же код ошибки.
 */
export async function signInStaff(input: unknown, request: RequestInfo): Promise<StaffSignInResult> {
  const parsed = signInInput.safeParse(input);
  if (!parsed.success) return { step: 'error', code: 'invalid_credentials' };
  const { email, password } = parsed.data;

  // Проверка "не робот" до счётчика попыток и до пароля: поток роботов не блокирует учётную запись сотрудника.
  const check = getBotCheck();
  const botToken = (input as { botToken?: unknown }).botToken;
  if (check.enabled && (await check.verify(botToken, clientIp(request.headers))) === 'failed') return { step: 'error', code: 'bot_check' };

  // Подбор паролей по многим учётным записям с одного адреса: предел на адрес раньше предела на учётную запись.
  const byIp = await consumeRateLimit(ipRateKey('staff-login:ip', request.headers), RATE_RULES.staffLoginPerIp);
  if (!byIp.allowed) return { step: 'error', code: 'rate_limited', retryAfterSec: byIp.retryAfterSec };
  const limit = await consumeRateLimit(accountKey(email), RATE_RULES.staffLoginPerAccount);
  if (!limit.allowed) {
    await recordFailedSignIn(email, 'rate_limited', request);
    return { step: 'error', code: 'rate_limited', retryAfterSec: limit.retryAfterSec };
  }

  const previous = await readSession(request);
  const auth = await getAuth();
  let result;
  try {
    result = await auth.api.signInEmail({ body: { email, password }, headers: request.headers, returnHeaders: true });
  } catch {
    await recordFailedSignIn(email, 'password', request);
    return { step: 'error', code: 'invalid_credentials' };
  }
  const required = await staffSecondFactorRequired();
  const codeStep = 'twoFactorRedirect' in result.response && result.response.twoFactorRedirect;

  if (codeStep && !required) {
    const userId = await signInWithoutCode(request, result.headers);
    if (!userId) return { step: 'error', code: 'sign_in_expired' };
    if (previous) await revokeSessionById(previous.session.id);
    await noteStaffSignedIn(userId, email, request, 'password');
    return { step: 'done' };
  }

  request.setCookies(result.headers);
  // Повторный вход в том же браузере: прежняя сессия больше не нужна.
  if (previous) await revokeSessionById(previous.session.id);

  if (codeStep) return { step: 'code' };

  // Второй фактор выключен и не подключён: сессия уже создана путём пароля, подключение не начинается.
  if (!required) {
    const userId = 'user' in result.response ? (result.response.user as { id?: string } | undefined)?.id : undefined;
    if (userId) await noteStaffSignedIn(userId, email, request, 'password');
    return { step: 'done' };
  }

  // Второй фактор ещё не подключён. Пароль у действия в руках, поэтому подключение начинается сразу:
  // спрашивать пароль второй раз и где-то его хранить не нужно.
  let enabled;
  try {
    enabled = await auth.api.enableTwoFactor({ body: { password }, headers: withNewCookies(request, result.headers) });
  } catch {
    return { step: 'error', code: 'invalid_credentials' };
  }
  if (enabled.method !== 'totp') return { step: 'error', code: 'invalid_credentials' };
  const secret = new URL(enabled.totpURI).searchParams.get('secret') ?? '';
  return { step: 'enroll', secret, qr: encodeQr(enabled.totpURI).data };
}

const CODE_ERRORS: Record<string, HduErrorCode> = {
  INVALID_CODE: 'code_invalid',
  ACCOUNT_TEMPORARILY_LOCKED: 'code_locked',
  TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE: 'code_locked',
};

/**
 * Второй шаг входа: код из приложения. Тот же вызов завершает подключение второго фактора при первом входе.
 * Пять неверных кодов блокируют проверку на 15 минут.
 *
 * Сессия уже есть (проверка main, S1):
 * - у сотрудника второй фактор уже подключён: код этой сессии не нужен. Сессия без отметки второго фактора
 *   (открыта одним паролем до подключения в другом браузере) завершается, иначе через неё подбирали бы код:
 *   на этом пути библиотека попытки не считает;
 * - второй фактор подключается: попытки считает портал, а после подключения остальные сессии сотрудника
 *   завершаются.
 */
export async function verifyStaffCode(
  input: unknown,
  request: RequestInfo,
): Promise<{ ok: true } | { ok: false; code: HduErrorCode }> {
  const parsed = codeInput.safeParse(input);
  if (!parsed.success) return { ok: false, code: 'invalid_input' };
  // Второй фактор выключен общей настройкой: шага кода нет (решение 0512).
  if (!(await staffSecondFactorRequired())) return { ok: false, code: 'sign_in_expired' };
  const current = await readSession(request);
  if (current?.user.twoFactorEnabled) {
    if (!current.session.secondFactorAt) await revokeSessionById(current.session.id);
    return { ok: false, code: 'sign_in_expired' };
  }
  if (current) {
    const limit = await consumeRateLimit(rateKey('staff-enroll-code:user', current.user.id), RATE_RULES.staffEnrollCodePerUser);
    if (!limit.allowed) return { ok: false, code: 'code_locked' };
  }
  const auth = await getAuth();
  let result;
  try {
    result = await auth.api.verifyTOTP({ body: { code: parsed.data.code }, headers: request.headers, returnHeaders: true });
  } catch (error) {
    const libraryCode = (error as { body?: { code?: string } }).body?.code ?? '';
    const code = CODE_ERRORS[libraryCode] ?? 'sign_in_expired';
    if (code === 'code_invalid' || code === 'code_locked') {
      const userId = current?.user.id ?? (await pendingStaffUserId(request));
      if (userId) await recordStaffFailure(userId, code === 'code_invalid' ? 'code' : 'code_locked', request);
    }
    // Любая другая ошибка означает, что шаг пароля не пройден или устарел: вход начинается заново.
    return { ok: false, code };
  }

  const session = await readSession({ headers: withNewCookies(request, result.headers) });
  const staff = session ? await findStaff(session.user.id) : null;
  if (!session || !staff || staff.role === 'agent_bot') return { ok: false, code: 'sign_in_expired' };
  // Библиотека принимает код весь его срок (до 90 секунд с соседними шагами). Принятый код второй раз
  // не открывает сессию (RFC 6238, 5.2; проверка main, S11): подсмотренный вместе с паролем код бесполезен.
  const once = await consumeRateLimit(rateKey('staff-totp-used', `${session.user.id}:${parsed.data.code}`), RATE_RULES.staffTotpCodeOnce);
  if (!once.allowed) {
    // Куки сессии браузеру не отдаются, а сама сессия завершается.
    await revokeSessionById(session.session.id);
    await recordStaffFailure(session.user.id, 'code_reused', request);
    return { ok: false, code: 'code_invalid' };
  }
  // Куки браузеру только после проверки повтора кода (итоговая проверка доработки).
  request.setCookies(result.headers);
  // Второй фактор только что подключён: сессии, открытые до этого одним паролем, больше не нужны.
  if (current) await revokeOtherOwnSessions(session.user.id, session.session.id, clientIp(request.headers));
  await noteStaffSignedIn(session.user.id, session.user.email, request);
  return { ok: true };
}
