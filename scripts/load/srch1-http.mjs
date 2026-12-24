// Одна ступень SRCH1. Запуск и формат снимка квот описаны в docs/plans/SRCH1-http.md.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { diagnostics, profiles, request, validQueries } from './srch1-routes.mjs';
import { measureWindow } from './srch1-window.mjs';

// Синтетическая выборка tests/perf/suggest-p95.test.ts, без слов из рабочих журналов.
const examples = [
  'при сохранении заказа выходит ошибка, закрыт период', 'накладная печатается пустым листом',
  'касса зависает при оплате картой', 'отчёт показывает старые данные за прошлый месяц',
  'не проводится возврат: не хватает остатка', 'акт сверки не загружается у контрагента',
  'бонус не начисляется по договору', 'маршрут агента не отправляется на телефон',
];

class ProfileError extends Error {}
function check(valid, message = 'Проверьте параметры и файл тестового контура.') {
  if (!valid) throw new ProfileError(message);
}

function checkOrigin(hubUrl, approved) {
  const { hostname, protocol, origin } = new URL(hubUrl);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  const staging = hostname.split('.').some(s => s === 'staging' || s.startsWith('staging-') || s.endsWith('-staging'));
  check(hubUrl === origin && ['http:', 'https:'].includes(protocol));
  check(local || (staging && protocol === 'https:' && approved === origin), 'Разрешён только локальный или явно указанный тестовый стенд.');
}

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

// Поля нужны для раскладки нагрузки. Подпись и право вызова проверяет только приложение.
function widgetUsers(data, until) {
  check(data.sessions === undefined);
  check(Array.isArray(data.tokens) && data.tokens.length && data.tokens.length <= 1000);
  return data.tokens.map(token => {
    check(typeof token === 'string' && token.length <= 4096 && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token));
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    check(claims.iss === data.hubUrl && claims.aud === 'hub-embed' && uuid.test(claims.sub) && uuid.test(claims.org));
    check(Number.isSafeInteger(claims.exp) && claims.exp * 1000 > until, 'Обновите тестовые токены до запуска.');
    return { user: claims.sub.toLowerCase(), org: claims.org.toLowerCase(), token };
  });
}

function sessionUsers(data, profile) {
  check(data.profile === profile && data.tokens === undefined);
  check(Array.isArray(data.sessions) && data.sessions.length && data.sessions.length <= 1000);
  const seen = new Set();
  return data.sessions.map(({ user, cookie }) => {
    check(uuid.test(user) && typeof cookie === 'string' && /^[!-~]+=[ -~]+$/.test(cookie) && cookie.length <= 8192 && !seen.has(cookie));
    seen.add(cookie);
    return { user: user.toLowerCase(), cookie };
  });
}

function usageMap(values) {
  check(values && typeof values === 'object' && !Array.isArray(values));
  const used = new Map();
  for (const [id, hits] of Object.entries(values)) {
    check(uuid.test(id) && !used.has(id.toLowerCase()) && Number.isSafeInteger(hits) && hits >= 0);
    used.set(id.toLowerCase(), hits);
  }
  return used;
}

function distribution(actors) {
  const users = Map.groupBy(actors, a => a.user);
  const orgs = Map.groupBy(actors, a => a.org);
  const range = groups => {
    const counts = Array.from(groups.values(), group => group.length);
    return { min: Math.min(...counts), max: Math.max(...counts) };
  };
  const summary = { users: users.size, perUser: range(users) };
  if (orgs.has(undefined)) return summary;
  return { ...summary, organizations: orgs.size, perOrg: range(orgs) };
}

function plan(actors, data, { count, quotaProbe, profile }) {
  const { userLimit, orgLimit } = profiles[profile];
  const byUser = usageMap(data.usedByUser);
  const byOrg = orgLimit ? usageMap(data.usedByOrg) : new Map();
  check(new Set(actors.map(a => a.user)).size === actors.length, 'Нужны разные тестовые пользователи.');
  if (quotaProbe) {
    // Даже при сломанном лимите пользователя организация должна пропускать контрольный запрос.
    check(actors.length === 1 && !byUser.get(actors[0].user) && (byOrg.get(actors[0].org) ?? 0) + count <= orgLimit,
      'Для проверки лимита нужен один свежий участник и запас организации на 31 запрос.');
    return Array(count).fill(actors[0]);
  }
  // Чередуем организации и участников независимо от порядка токенов в файле.
  const groups = Array.from(Map.groupBy(actors, a => a.org).values());
  if (profile === 'widget' && count === 1000) {
    check(actors.length >= 100 && groups.length >= 10, 'Для 50 подсказок/с за 20 секунд нужны от 100 пользователей и 10 организаций.');
  }
  const ordered = [];
  for (let row = 0; ordered.length < actors.length; row++) {
    for (const group of groups) if (group[row]) ordered.push(group[row]);
  }
  return Array.from({ length: count }, (_, i) => {
    const actor = ordered[i % ordered.length];
    const hits = (byUser.get(actor.user) ?? 0) + 1;
    const total = (byOrg.get(actor.org) ?? 0) + 1;
    check(hits <= userLimit && (!orgLimit || total <= orgLimit), 'Недостаточно квоты для всей ступени. Обновите снимок после окончания окна.');
    byUser.set(actor.user, hits);
    byOrg.set(actor.org, total);
    return actor;
  });
}

function settings(values) {
  const integer = (arg, fallback, max) => {
    const n = Number(arg ?? fallback);
    check(Number.isInteger(n) && n > 0 && n <= max);
    return n;
  };
  const profile = values.profile ?? 'widget';
  check(Object.hasOwn(profiles, profile));
  const quotaProbe = values['quota-probe'] ?? false;
  const timeoutMs = integer(values['timeout-ms'], 5000, 30_000);
  if (values.parallel !== undefined) {
    const parallel = Number(values.parallel);
    check([1, 8].includes(parallel) && !quotaProbe && values.rps === undefined && values.seconds === undefined && values['max-in-flight'] === undefined);
    return { profile, parallel, count: 40, timeoutMs, quotaProbe };
  }
  check(!quotaProbe || (profile === 'widget' && values.rps === undefined && values.seconds === undefined));
  const rps = quotaProbe ? 5 : integer(values.rps, 50, 50);
  const seconds = quotaProbe ? 31 / rps : integer(values.seconds, 20, 20);
  return {
    profile, quotaProbe, rps, seconds, count: quotaProbe ? 31 : rps * seconds,
    details: process.env.PERF_SUGGEST_DETAILS === '1',
    maxInFlight: integer(values['max-in-flight'], 128, 256), timeoutMs,
  };
}

export async function runProfile(argv, transport = fetch, input) {
  const { values } = parseArgs({ args: argv, options: {
    run: { type: 'boolean' }, file: { type: 'string' }, 'staging-origin': { type: 'string' },
    rps: { type: 'string' }, seconds: { type: 'string' }, 'quota-probe': { type: 'boolean' },
    'max-in-flight': { type: 'string' }, 'timeout-ms': { type: 'string' },
    profile: { type: 'string' }, parallel: { type: 'string' },
  } });
  if (values.file !== undefined) input = JSON.parse(readFileSync(values.file === '-' ? 0 : values.file, 'utf8').replace(/^\uFEFF/, ''));
  check(input === undefined || (input && typeof input === 'object'));
  check(!values.run || input, 'Для отправки нужен файл тестового контура.');
  const config = settings(values);
  const { profile, quotaProbe, seconds, count, timeoutMs, parallel } = config;
  const data = input ?? { usedByUser: {}, usedByOrg: {} };
  let actors;
  if (input) {
    check(data.testOnly === true && (data.profile === undefined || data.profile === profile));
    checkOrigin(data.hubUrl, values['staging-origin']);
    const age = Date.now() - Date.parse(data.capturedAt);
    check(age >= 0 && age <= 30_000, 'Перед каждой ступенью требуется новый снимок квот.');
    const duration = parallel ? Math.ceil(count / parallel) * timeoutMs : seconds * 1000 + (quotaProbe ? 2 : 1) * timeoutMs;
    actors = profiles[profile].token ? widgetUsers(data, Date.now() + duration) : sessionUsers(data, profile);
    check(validQueries(profile, data));
  } else {
    actors = Array.from({ length: quotaProbe ? 1 : 100 }, (_, user) => ({ user, org: profiles[profile].token ? user % 10 : undefined }));
  }
  const requests = plan(actors, data, config);
  if (!values.run) return { ...config, ...distribution(requests), dryRun: true, sent: 0, ok: true };
  const trace = config.details && profile === 'widget' && data.hubUrl === 'http://localhost:3100';
  const { samples, stats } = await measureWindow(config, i => {
    const query = data.queries ? data.queries[i % data.queries.length] : {
      text: examples[i % examples.length] + ' ' + i % 13, locale: i % 3 === 0 ? 'uz' : 'ru',
    };
    if (!config.details) return request(transport, data, requests[i], query, config);
    const stages = {};
    let id, headersAt;
    const timed = async (url, options) => {
      // Только хеш случайной сессии формы. Токен, содержимое и заголовки не копируем.
      if (trace) id = createHash('sha256').update(JSON.parse(options.body).sessionId).digest('hex');
      const start = performance.now();
      try {
        const response = await transport(url, options);
        headersAt = performance.now();
        return response;
      } finally {
        stages.transport = (headersAt ?? performance.now()) - start;
      }
    };
    return request(timed, data, requests[i], query, config).then(result => {
      if (headersAt !== undefined) stages.bodyAndCheck = performance.now() - headersAt;
      return { ...result, id, stages };
    });
  });
  const details = diagnostics(profile, samples, data);
  if (trace) details.traces = samples.map(s => ({
    id: s.id, slot: s.i, outcome: s.empty ? 'empty' : s.kind, dueMs: s.due, startedMs: s.started, finishedMs: s.finished,
    headersMs: s.stages.bodyAndCheck === undefined ? null : s.stages.transport, bodyAndCheckMs: s.stages.bodyAndCheck ?? null,
  }));
  const healthy = stats.useful === count && !details.mismatches;
  const steady = profile !== 'widget' || seconds !== 20 ||
    (stats.p95 <= 500 && stats.scheduled.p95 <= 500 && stats.windowRps.every(rate => rate >= config.rps));
  const ok = quotaProbe ? stats.useful === count - 1 && samples[count - 1]?.limited200 === true && !details.mismatches : healthy && steady;
  return { ...config, ...distribution(samples.map(s => requests[s.i])), ...stats, ...details, dryRun: false, ok };
}

async function main() {
  try {
    const report = await runProfile(process.argv.slice(2));
    console.log(JSON.stringify(report));
    process.exitCode = report.ok ? 0 : 1;
  } catch (error) {
    // Исключения разбора и транспорта могут содержать исходные строки и секреты.
    console.error(error instanceof ProfileError ? error.message : 'Проверьте параметры и JSON по docs/plans/SRCH1-http.md.');
    process.exitCode = 2;
  }
}

if (import.meta.main) void main();
