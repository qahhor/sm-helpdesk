// Замер доставки сообщений чата через публичный адрес портала (веха CA, поток Б, задача Б5; план CA, решение 16;
// ТЗ 19.20: доставка не позже 2 секунд в 95% случаев при 500 потоках, ни одной ошибки). Только Node, без пакетов.
//
// Данные готовит команда сервера: hub load:prepare --streams 500 --server <код> --out tokens.json (организация
// "Нагрузка", клиенты и токены виджета, токены живут 15 минут). Скрипт создаёт первым токеном общее обращение
// организации (POST /api/embed/tickets, видимость "организация"), открывает по потоку событий
// (GET /api/stream?topic=ticket) на каждый токен через публичный адрес (Caddy и Cloudflare на staging), ждёт события
// ready у всех, затем раунд за раундом отправляет ответ в общее обращение (POST /api/embed/tickets/<номер>, токен
// по кругу) и считает, через сколько миллисекунд событие changed пришло в каждый поток. После замера:
// hub load:cleanup --server <код>.
//
// Запуск: node scripts/load/live-chat.mjs --file tokens.json [--rounds 10] [--pause 2000] [--hold 60]
// Код выхода 0: p95 не больше 2000 мс, ошибок нет, потоки не оборвались раньше --hold секунд; иначе 1.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: { file: { type: 'string' }, rounds: { type: 'string', default: '10' }, pause: { type: 'string', default: '2000' }, hold: { type: 'string', default: '60' } },
});
if (!values.file) {
  console.error('Не задан --file: файл от hub load:prepare.');
  process.exit(2);
}
/** @type {{ hubUrl: string; run: string; tokens: string[]; ticket?: string }} */
const data = JSON.parse(readFileSync(values.file, 'utf8'));
const ROUNDS = Math.max(1, Number(values.rounds));
const PAUSE_MS = Math.max(200, Number(values.pause));
const HOLD_MS = Math.max(0, Number(values.hold)) * 1000;
const P95_LIMIT_MS = 2000;
const WAIT_MS = 5000;

const streams = data.tokens.length;
/** @type {string[]} */
const errors = [];
let ready = 0;
let round = -1;
/** @type {number[][]} время прихода changed по раундам */
const arrivals = Array.from({ length: ROUNDS }, () => []);
/** @type {AbortController[]} */
const controllers = [];
let closedEarly = 0;
const startedAt = Date.now();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, ms) {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await sleep(20);
}

/** Поток событий одного клиента: ready, changed, limit; обрыв до конца замера считается ошибкой. */
async function openStream(token, index) {
  const controller = new AbortController();
  controllers.push(controller);
  let response;
  try {
    response = await fetch(`${data.hubUrl}/api/stream?topic=ticket&ticket=${encodeURIComponent(data.ticket)}`, {
      headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' },
      signal: controller.signal,
    });
  } catch (error) {
    errors.push(`поток ${index}: ${error instanceof Error ? error.message : 'нет ответа'}`);
    return;
  }
  if (!response.ok || !response.body) {
    errors.push(`поток ${index}: ответ ${response.status}`);
    return;
  }
  const decoder = new TextDecoder();
  let buffer = '';
  const reader = response.body.getReader();
  for (;;) {
    let chunk;
    try {
      chunk = await reader.read();
    } catch {
      if (!controller.signal.aborted) errors.push(`поток ${index}: обрыв`);
      return;
    }
    if (chunk.done) {
      if (!controller.signal.aborted && Date.now() - startedAt < HOLD_MS) closedEarly += 1;
      return;
    }
    buffer += decoder.decode(chunk.value, { stream: true });
    let cut;
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const kind = /^event: (.+)$/m.exec(buffer.slice(0, cut))?.[1];
      buffer = buffer.slice(cut + 2);
      if (kind === 'ready') ready += 1;
      else if (kind === 'limit') errors.push(`поток ${index}: предел потоков`);
      else if (kind === 'changed' && round >= 0) arrivals[round].push(Date.now());
    }
  }
}

async function reply(token, text) {
  const response = await fetch(`${data.hubUrl}/api/embed/tickets/${encodeURIComponent(data.ticket)}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'reply', body: text }),
  });
  if (!response.ok) errors.push(`ответ: ${response.status}`);
}

// Общее обращение организации нагрузки: все клиенты видят его и подписываются на него.
const created = await fetch(`${data.hubUrl}/api/embed/tickets`, {
  method: 'POST',
  headers: { authorization: `Bearer ${data.tokens[0]}`, 'content-type': 'application/json' },
  body: JSON.stringify({ description: `Замер потоков чата ${data.run}`, title: `Нагрузка ${data.run}`, type: 'question', impact: 'minor', visibility: 'org', locale: 'ru' }),
});
if (created.status !== 201) {
  console.error(`Обращение замера не создано: ответ ${created.status}.`);
  process.exit(1);
}
data.ticket = `SUP-${(await created.json()).number}`;
console.log(`Потоков ${streams}, раундов ${ROUNDS}, адрес ${data.hubUrl}, обращение ${data.ticket}.`);
data.tokens.forEach((token, index) => void openStream(token, index));
await until(() => ready === streams, 30_000);
console.log(`Открыто потоков: ${ready} из ${streams} за ${Date.now() - startedAt} мс.`);
if (ready < streams) errors.push(`не открылись ${streams - ready} потоков за 30 секунд`);

/** @type {number[]} */
const latencies = [];
for (let r = 0; r < ROUNDS; r++) {
  await sleep(PAUSE_MS);
  round = r;
  const sent = Date.now();
  await reply(data.tokens[r % streams], `Замер ${r + 1} из ${ROUNDS}`);
  await until(() => arrivals[r].length >= ready, WAIT_MS);
  latencies.push(...arrivals[r].map((at) => at - sent), ...Array.from({ length: Math.max(0, streams - arrivals[r].length) }, () => Number.POSITIVE_INFINITY));
}
// Потоки держатся не меньше --hold секунд: прокси не должен рвать их раньше минуты.
await sleep(Math.max(0, HOLD_MS - (Date.now() - startedAt)));
for (const controller of controllers) controller.abort();

latencies.sort((a, b) => a - b);
const p95 = latencies[Math.floor(latencies.length * 0.95)] ?? Number.POSITIVE_INFINITY;
const within = latencies.filter((ms) => ms <= P95_LIMIT_MS).length;
console.log(`Сообщений ${ROUNDS}, доставок ${latencies.length}: за 2 секунды ${within} (${((within / Math.max(1, latencies.length)) * 100).toFixed(1)}%), p95 ${p95} мс, медиана ${latencies[Math.floor(latencies.length / 2)]} мс.`);
console.log(`Ошибок ${errors.length}, оборвались раньше ${HOLD_MS / 1000} с: ${closedEarly}.`);
for (const error of errors.slice(0, 20)) console.log(`  ${error}`);
const ok = p95 <= P95_LIMIT_MS && errors.length === 0 && closedEarly === 0;
console.log(ok ? 'Итог: порог 19.20 выполнен.' : 'Итог: порог 19.20 не выполнен.');
process.exit(ok ? 0 : 1);
