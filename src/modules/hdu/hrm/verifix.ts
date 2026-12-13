import 'server-only';
import * as z from 'zod';
import { logEvent } from '@/lib/log';
import { noProtoKeys } from '@/lib/no-proto';
import { BlockedAddressError, type GuardedPost, guardedPostJson, OutboundTimeoutError } from '@/security/outbound';
import type { HrmDirectory } from './types';
import { HrmUnavailableError } from './types';

// Модуль hdu: HRM Verifix (план INT1, шаг INT1-6, решение 0436) по открытой документации "Verifix Public API v1.0".
// Вход OAuth2 client_credentials: POST {VERIFIX_URL}/security/oauth/token формой (client_id, client_secret, scope,
// grant_type; вид тела по RFC 6749: **предположение**, проверить на ключах), дальше Authorization: Bearer и заголовок
// project_code: vhr. Методы вида POST /b/vhr/api/v1/core/<объект>$list. Подтверждён список графиков работы
// (schedule$list): им проверяется подключение. Методы сотрудников, отсутствий и приёма KPI в открытой части не найдены
// (вопрос 6.7): до ответа они честно отвечают not_supported и ничего не отправляют.

const TIMEOUT_MS = 10_000;
const RESPONSE_MAX_BYTES = 1_000_000;
/** Токен считается истёкшим на минуту раньше срока. */
const TOKEN_SKEW_MS = 60_000;

const tokenShape = noProtoKeys(z.object({ access_token: z.string().min(1).max(4000), expires_in: z.number().int().positive().max(86_400 * 30).optional() }).passthrough());
const listShape = noProtoKeys(z.object({ data: z.array(z.unknown()).max(500) }).passthrough());

export type VerifixConfig = { url: string; clientId: string; clientSecret: string; filialId?: string; allowLoopback: boolean; post?: GuardedPost; now?: () => number };

export function createVerifixHrm(cfg: VerifixConfig): HrmDirectory {
  const post = cfg.post ?? guardedPostJson;
  const now = cfg.now ?? Date.now;
  const guard = { allowLoopback: cfg.allowLoopback };
  const base = cfg.url.replace(/\/+$/, '');
  let token: { value: string; until: number } | null = null;

  const send = async (path: string, body: string, headers: Record<string, string>, form = false): Promise<unknown> => {
    let response;
    try {
      response = await post(guard, `${base}${path}`, { body, headers, form, timeoutMs: TIMEOUT_MS, maxResponseBytes: RESPONSE_MAX_BYTES, readBody: true });
    } catch (error) {
      logEvent('warn', 'hrm.verifix_failed', { reason: error instanceof OutboundTimeoutError ? 'timeout' : error instanceof BlockedAddressError ? 'blocked' : 'network' });
      throw new HrmUnavailableError('unavailable');
    }
    if (response.status === 401 || response.status === 403) {
      token = null;
      logEvent('warn', 'hrm.verifix_refused', { status: response.status });
      throw new HrmUnavailableError('refused');
    }
    if (response.status < 200 || response.status >= 300 || response.body === undefined) {
      logEvent('warn', 'hrm.verifix_failed', { reason: `http_${response.status}` });
      throw new HrmUnavailableError('unavailable');
    }
    try {
      return JSON.parse(response.body) as unknown;
    } catch {
      throw new HrmUnavailableError('bad_response');
    }
  };

  const bearer = async (): Promise<string> => {
    if (token && token.until > now()) return token.value;
    const form = new URLSearchParams({ grant_type: 'client_credentials', client_id: cfg.clientId, client_secret: cfg.clientSecret, scope: 'read' }).toString();
    const parsed = tokenShape.safeParse(await send('/security/oauth/token', form, {}, true));
    if (!parsed.success) throw new HrmUnavailableError('bad_response');
    token = { value: parsed.data.access_token, until: now() + (parsed.data.expires_in ?? 3600) * 1000 - TOKEN_SKEW_MS };
    return token.value;
  };

  const list = async (object: string, body: Record<string, unknown>): Promise<unknown[]> => {
    const headers: Record<string, string> = { authorization: `Bearer ${await bearer()}`, project_code: 'vhr' };
    if (cfg.filialId) headers.filial_id = cfg.filialId;
    const parsed = listShape.safeParse(await send(`/b/vhr/api/v1/core/${object}$list`, JSON.stringify(body), headers));
    if (!parsed.success) throw new HrmUnavailableError('bad_response');
    return parsed.data.data;
  };

  return {
    enabled: true,
    async check() {
      await list('schedule', { limit: 1 });
    },
    async workdays() {
      throw new HrmUnavailableError('not_supported');
    },
    async sendKpi() {
      throw new HrmUnavailableError('not_supported');
    },
  };
}
