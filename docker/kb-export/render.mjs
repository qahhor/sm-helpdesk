import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

// Браузер печати ходит только через шлюз печати (решение 0253), портал напрямую ему недоступен.
const printUrl = 'http://export-gate:8090/api/internal/kb-export/print';
const mediaUrl = 'http://export-gate:8090/api/internal/kb-export/media/';
const maxBytes = 8 * 1024 * 1024;
let stage = 'request';

function limitCpuAffinity() {
  // The CPU quota alone does not limit how many threads Chromium creates on a large host.
  const allowed = /^Cpus_allowed_list:\s*(\S+)$/m.exec(readFileSync('/proc/self/status', 'utf8'))?.[1];
  if (!allowed) throw new Error('CPU affinity unavailable');
  const cpus = allowed.split(',').flatMap((range) => {
    const [first, last] = range.split('-').map(Number);
    return last > first ? [first, first + 1] : [first];
  }).slice(0, 2);
  execFileSync('taskset', ['-pc', cpus.join(','), String(process.pid)], { stdio: 'ignore' });
}

async function readDocument() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > maxBytes + 200) throw new Error('print request too large');
    chunks.push(chunk);
  }
  const input = Buffer.concat(chunks, size);
  const end = input.indexOf(10);
  if (end === -1 || end > 200) throw new Error('invalid print request');
  const manifestEnd = input.indexOf(10, end + 1);
  if (manifestEnd < 0) throw new Error('invalid print media manifest');
  const manifest = JSON.parse(input.subarray(end + 1, manifestEnd).toString('utf8'));
  const media = new Map(Object.entries(manifest).map(([id, grant]) => {
    if (!/^[0-9a-f-]{36}$/i.test(id) || typeof grant !== 'string' || !grant.startsWith('KBPrintMedia ')) {
      throw new Error('invalid print media manifest');
    }
    return [mediaUrl + id, grant];
  }));
  return { authorization: input.subarray(0, end).toString('ascii'), document: input.subarray(manifestEnd + 1), media };
}

async function render() {
  const { authorization, document, media } = await readDocument();
  stage = 'launch';
  limitCpuAffinity();
  const browser = await chromium.launch({
    executablePath: '/usr/bin/chromium',
    headless: true,
    chromiumSandbox: false,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-proxy-server',
      '--disable-gpu', '--disable-software-rasterizer', '--num-raster-threads=1'],
    timeout: 15_000,
  });
  try {
    const context = await browser.newContext({ javaScriptEnabled: false, serviceWorkers: 'block' });
    const page = await context.newPage();
    stage = 'document';
    const waitingImages = [];
    let activeImages = 0;
    let badImage = false;
    page.on('response', (response) => {
      if (media.has(response.url()) && !response.ok()) badImage = true;
    });
    page.on('requestfailed', (request) => {
      if (media.has(request.url())) badImage = true;
    });
    await page.route('**/*', async (route) => {
      const request = route.request();
      const grant = media.get(request.url());
      if (grant && request.resourceType() === 'image' && request.method() === 'GET') {
        if (activeImages < 4) activeImages += 1;
        else await new Promise((resolve) => waitingImages.push(resolve));
        try {
          const asset = await context.request.get(request.url(), {
            headers: { authorization: grant },
            maxRedirects: 0,
            timeout: 10_000,
          });
          try {
            await route.fulfill({ response: asset });
          } finally {
            await asset.dispose();
          }
        } catch {
          await route.abort();
        } finally {
          const next = waitingImages.shift();
          if (next) next();
          else activeImages -= 1;
        }
        return;
      }
      if (request.url() !== printUrl || !request.isNavigationRequest()) {
        await route.abort();
        return;
      }
      const response = await context.request.post(printUrl, {
        headers: { authorization, 'Content-Type': 'text/html; charset=utf-8' },
        data: document,
        maxRedirects: 0,
        timeout: 10_000,
      });
      try {
        await route.fulfill({ response });
      } finally {
        await response.dispose();
      }
    });
    const response = await page.goto(printUrl, { waitUntil: 'load', timeout: 18_000 });
    if (!response?.ok()) throw new Error('print document refused');
    stage = 'images';
    if (badImage) throw new Error('print image refused');
    stage = 'pdf';
    const result = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    await new Promise((resolve, reject) => {
      process.stdout.write(result, (error) => error ? reject(error) : resolve());
    });
  } finally {
    await browser.close();
  }
}

render().catch(() => {
  process.stderr.write(`K7 PDF render failed at ${stage}\n`);
  process.exitCode = 1;
});
