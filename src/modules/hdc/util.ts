// Модуль hdc, слой util: чистые функции без обращения к базе (docs/naming.md, раздел 5).
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { type ClientIpHeader, clientIpHeaderOf } from '@/env';

const NO_STORE = { 'Cache-Control': 'no-store' };

/** Ответ проверки "процесс жив". От базы и внешних сервисов не зависит. */
export function healthResponse(): Response {
  return Response.json({ status: 'ok' }, { headers: NO_STORE });
}

/**
 * Ответ проверки "готов принимать запросы".
 * Подробности отказа в тело не попадают: адрес проверки открыт без входа.
 */
export async function readyResponse(ping: () => Promise<boolean>): Promise<Response> {
  let dbOk = false;
  try {
    dbOk = await ping();
  } catch {
    dbOk = false;
  }
  return Response.json(
    { status: dbOk ? 'ready' : 'not_ready', checks: { db: dbOk ? 'ok' : 'fail' } },
    { status: dbOk ? 200 : 503, headers: NO_STORE },
  );
}

/** Заголовок адреса посетителя из настроек (CLIENT_IP_HEADER) по схеме окружения. Не задан: x-forwarded-for, так работает localhost. */
export function clientIpHeader(): ClientIpHeader {
  return clientIpHeaderOf(process.env);
}

/**
 * Адрес посетителя из заголовка, который выставляет доверенный прокси (CLIENT_IP_HEADER, итоговая проверка M1):
 * за Cloudflare это cf-connecting-ip. У x-forwarded-for берётся первое значение. Только правильный адрес IPv4
 * или IPv6. Значение идёт в журнал аудита и в ключи счётчиков частоты (в виде хеша). Единственное решение о доступе на
 * нём: списки адресов сервера MCP (MCP_ALLOWED_IPS и список токена AI-сотрудника). Оно надёжно, только если источник
 * портала принимает соединения лишь от доверенного прокси и прокси перезаписывает заголовок (решение 0125,
 * docs/runbooks/launch.md); без этого заголовок подделывается.
 */
export function clientIp(headers: Headers, source: ClientIpHeader = clientIpHeader()): string | null {
  const raw = headers.get(source);
  const value = (source === 'x-forwarded-for' ? raw?.split(',')[0] : raw)?.trim();
  return value && isIP(value) !== 0 ? value : null;
}

/** Ключ счётчика частоты: область и хеш значения (адрес, email, идентификатор). Значение в базу не попадает. */
export function rateKey(scope: string, value: string): string {
  const digest = createHash('sha256').update(value.trim().toLowerCase()).digest('hex');
  return `${scope}:${digest.slice(0, 32)}`;
}

/** Восемь групп адреса IPv6, со встроенным в конец адресом IPv4. */
function hextets(ip: string): number[] {
  let text = ip.toLowerCase();
  const v4 = /^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (v4) {
    const [a, b, c, d] = v4.slice(2).map(Number) as [number, number, number, number];
    text = `${v4[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = '', tail] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const gap = tail === undefined ? [] : Array<string>(8 - left.length - right.length).fill('0');
  return [...left, ...gap, ...right].map((group) => Number.parseInt(group, 16));
}

/**
 * Адрес для счётчиков частоты (проверка main, S6): IPv4 целиком, IPv6 по сети /64. Одному абоненту обычно
 * выдают целую сеть /64, и смена адреса внутри неё не должна обнулять счётчик. Без адреса общий ключ unknown.
 */
export function ipBucket(ip: string | null): string {
  if (!ip) return 'unknown';
  if (isIP(ip) !== 6) return ip;
  const groups = hextets(ip);
  // Адрес IPv4 в записи IPv6 (::ffff:a.b.c.d) считается как IPv4.
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    const [hi = 0, lo = 0] = groups.slice(6);
    return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
  }
  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(':')}::/64`;
}

/** Ключ счётчика по адресу посетителя: одна функция для всех пределов "на адрес". */
export function ipRateKey(scope: string, headers: Headers, source?: ClientIpHeader): string {
  return rateKey(scope, ipBucket(clientIp(headers, source)));
}

const PROBLEM_TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  413: 'Content Too Large',
  415: 'Unsupported Media Type',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
};

/**
 * Ответ об ошибке для HTTP API в формате application/problem+json (ТЗ 12.2):
 * код для машины, без внутренних подробностей.
 */
export function problemResponse(status: number, code: string, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ type: 'about:blank', title: PROBLEM_TITLES[status] ?? 'Error', status, code }), {
    status,
    headers: { 'Content-Type': 'application/problem+json', ...NO_STORE, ...headers },
  });
}

/**
 * Тело запроса или ответа не длиннее maxBytes байт. null: тело больше предела, чтение прекращено.
 * Заявленная длина больше предела отклоняется без чтения.
 */
export async function readLimited(message: Request | Response, maxBytes: number): Promise<string | null> {
  const bytes = await readLimitedBytes(message, maxBytes);
  return bytes === null ? null : new TextDecoder().decode(bytes);
}

/** То же, байтами (голосовое посетителя, VC1-4). */
export async function readLimitedBytes(message: Request | Response, maxBytes: number): Promise<Uint8Array | null> {
  const declared = Number(message.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!message.body) return new Uint8Array(0);
  const reader = message.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/**
 * Запрос JSON со страницы портала (обработчики /api/ с сессией). Чужая страница не пришлёт application/json
 * без предварительного запроса CORS, а Origin и Sec-Fetch-Site браузер подделать не даёт.
 */
export function isSameOriginJson(request: Request, hubUrl: string): boolean {
  const type = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  const site = request.headers.get('sec-fetch-site');
  return type === 'application/json' && request.headers.get('origin') === hubUrl && (site === null || site === 'same-origin');
}

/**
 * Переход самого человека: со страницы портала или из адресной строки. Для запросов GET, которые что-то меняют
 * (код привязки Telegram): чужой сайт, картинка на чужой странице и предзагрузка ссылок такой запрос не выполнят
 * (аудит 23.11.2026, находки S13 и A5). Браузер без заголовков Fetch Metadata пропускается: современный браузер
 * шлёт их всегда, и чужой сайт не может их убрать.
 */
export function isOwnNavigation(headers: Headers): boolean {
  const purpose = `${headers.get('sec-purpose') ?? ''} ${headers.get('purpose') ?? ''}`.toLowerCase();
  if (purpose.includes('prefetch') || purpose.includes('prerender')) return false;
  const site = headers.get('sec-fetch-site');
  if (site === null) return true;
  if (site !== 'same-origin' && site !== 'none') return false;
  const mode = headers.get('sec-fetch-mode');
  return mode === null || mode === 'navigate';
}
