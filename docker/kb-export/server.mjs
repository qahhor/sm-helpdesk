import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';

const socket = '/run/kb-export/render.sock';
const maxSourceBytes = 8 * 1024 * 1024;
const maxPdfBytes = 96 * 1024 * 1024;
const maxRenderMs = 30_000;
let active = 0;

async function render(request, response) {
  const authorization = request.headers.authorization;
  const length = Number(request.headers['content-length']);
  if (request.method !== 'POST' || request.url !== '/render' ||
      !/^KBPrint [0-9]{13}\.[0-9a-f]{64}\.[0-9a-f]{64}$/.test(authorization ?? '') ||
      !Number.isSafeInteger(length) || length < 1 || length > maxSourceBytes) {
    response.writeHead(400, { Connection: 'close' }).end();
    return;
  }
  if (active >= 2) {
    response.writeHead(503, { Connection: 'close', 'Retry-After': '1' }).end();
    return;
  }

  active += 1;
  const child = spawn(process.execPath, ['render.mjs'], {
    detached: true,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  let timedOut = false;
  const stop = () => {
    if (!child.pid) return;
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  };
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, maxRenderMs);
  response.on('close', stop);
  child.stdin.on('error', () => request.resume());
  child.stdin.write(authorization + '\n');
  request.pipe(child.stdin);
  const outcome = new Promise(resolve => {
    child.once('error', () => resolve(1));
    child.once('close', resolve);
  });

  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of child.stdout) {
      size += chunk.length;
      if (size > maxPdfBytes) {
        stop();
        break;
      }
      chunks.push(chunk);
    }
    const code = await outcome;
    if (response.destroyed) return;
    if (code !== 0 || size < 5 || size > maxPdfBytes) {
      response.writeHead(timedOut ? 504 : 502, { Connection: 'close' }).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': size });
    for (const chunk of chunks) response.write(chunk);
    response.end();
  } finally {
    clearTimeout(timer);
    response.removeListener('close', stop);
    active -= 1;
  }
}

const server = createServer({ requestTimeout: maxRenderMs, headersTimeout: 3_000 }, (request, response) => {
  void render(request, response).catch(() => response.destroy());
});
server.maxConnections = 8;
server.maxRequestsPerSocket = 1;
rmSync(socket, { force: true });
process.umask(0o077);
server.listen(socket);
