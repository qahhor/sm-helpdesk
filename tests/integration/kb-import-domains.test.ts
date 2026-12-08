import { afterEach, beforeEach, expect, test } from 'vitest';
import { getKbImport, processKbImport, startKbImport } from '@/modules/hdk/api/imports';
import { fetchImportResource, importSiteUrl } from '@/modules/hdk/transfer/source-fetch';
import { setOutboundFetchForTests } from '@/security/outbound';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { member } from './helpers/kb-flow';

// Веха CA, поток А (ТЗ K-T6, решение 0311): импорт по списку адресов обращается только к доменам из kb.allowed_domains.
// Адрес вне списка и переадресация с разрешённого домена на запрещённый не запрашиваются: проверка домена идёт до запроса
// на каждом шаге переадресации, ответ source_not_allowed. Запросы считает подмена сети.

const HTML = { 'content-type': 'text/html' };
const options = () => ({ maxBytes: 1_000_000, mimeTypes: ['text/html'], signal: new AbortController().signal });
let calls: string[];

beforeEach(async () => {
  calls = [];
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["docs.example"]') on conflict (code) do update set value = excluded.value`);
});
afterEach(() => setOutboundFetchForTests(null));

test('K-T6: an address outside kb.allowed_domains is never requested', async () => {
  setOutboundFetchForTests(async (input) => {
    calls.push(String(input));
    return new Response('<main><h1>Page</h1></main>', { headers: HTML });
  });
  for (const href of ['https://evil.example/kb/page', 'https://docs.example.evil.test/kb/page', 'https://evildocs.example/kb/page'])
    await expect(fetchImportResource(importSiteUrl(href), ['docs.example'], options()), href).rejects.toThrow('source_not_allowed');
  // Внутренний адрес и не https отсекаются ещё при разборе адреса.
  for (const href of ['http://docs.example/kb/page', 'https://user:pass@docs.example/kb/page', 'https://docs.example:8443/kb/page']) expect(() => importSiteUrl(href), href).toThrow('source_not_allowed');
  expect(calls).toEqual([]);
  // Контроль: разрешённый домен и его поддомен запрашиваются.
  await expect(fetchImportResource(importSiteUrl('https://docs.example/kb/page'), ['docs.example'], options())).resolves.toMatchObject({ mime: 'text/html' });
  await expect(fetchImportResource(importSiteUrl('https://help.docs.example/kb/page'), ['docs.example'], options())).resolves.toMatchObject({ mime: 'text/html' });
  expect(calls).toEqual(['https://docs.example/kb/page', 'https://help.docs.example/kb/page']);
});

test('K-T6: a redirect from an allowed domain to a forbidden one is not followed', async () => {
  setOutboundFetchForTests(async (input) => {
    const href = String(input);
    calls.push(href);
    if (href === 'https://docs.example/kb/moved') return new Response(null, { status: 302, headers: { location: 'https://docs.example/kb/hop' } });
    if (href === 'https://docs.example/kb/hop') return new Response(null, { status: 301, headers: { location: 'https://evil.example/steal' } });
    if (href === 'https://docs.example/kb/plain') return new Response(null, { status: 307, headers: { location: 'http://docs.example/kb/insecure' } });
    return new Response('<main><h1>Should not be read</h1></main>', { headers: HTML });
  });
  await expect(fetchImportResource(importSiteUrl('https://docs.example/kb/moved'), ['docs.example'], options())).rejects.toThrow('source_not_allowed');
  expect(calls).toEqual(['https://docs.example/kb/moved', 'https://docs.example/kb/hop']);
  // Переадресация на http того же домена тоже не выполняется.
  calls = [];
  await expect(fetchImportResource(importSiteUrl('https://docs.example/kb/plain'), ['docs.example'], options())).rejects.toThrow('source_not_allowed');
  expect(calls).toEqual(['https://docs.example/kb/plain']);
});

test('K-T6: an import run with a forbidden page and a forbidden image requests neither and reports them', async () => {
  const manager = staffCtx(await member('agent_l2', 5, ['help']));
  setOutboundFetchForTests(async (input) => {
    const href = String(input);
    calls.push(href);
    if (href === 'https://docs.example/ru/kb/allowed') return new Response('<main><h1>Allowed page</h1><p>Text</p><img src="https://evil.example/pixel.png"></main>', { headers: HTML });
    return new Response('<main><h1>Forbidden page</h1><p>Text</p></main>', { headers: HTML });
  });
  const runId = await startKbImport(manager, { source: 'site', spaceCode: 'help', locale: 'ru', urls: ['https://docs.example/ru/kb/allowed', 'https://evil.example/ru/kb/forbidden'] });
  await processKbImport(manager, runId);
  expect(await getKbImport(manager, runId)).toMatchObject({
    counts: { created: 1, failed: 1 },
    items: expect.arrayContaining([
      expect.objectContaining({ status: 'created', warnings: ['image_unavailable:https://evil.example/pixel.png'] }),
      expect.objectContaining({ status: 'failed', warnings: ['source_unavailable'] }),
    ]),
  });
  expect(calls).toEqual(['https://docs.example/ru/kb/allowed']);
});
