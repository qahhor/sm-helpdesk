import { beforeEach, expect, test } from 'vitest';
import { GET } from '@/app/api/internal/kb-domain/route';
import type { SystemActor } from '@/db/with-actor';
import { domainCertificates } from '@/modules/hdk/api/domain-certs';
import { saveHelpSite, saveSiteDomain, saveSpace, setSpaceArchived } from '@/modules/hdk/api/spaces';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { readerStaff } from './helpers/kb-reader';

// План HDK3, Д7 (решение 0679): разрешение на сертификат и сроки. Да только домену открытой базы, которая не в архиве.

const SYSTEM: SystemActor = { type: 'system', job: 'test' };
let admin: ReturnType<typeof staffCtx>;
const ask = async (domain: string, headers: Record<string, string> = {}) => (await GET(new Request(`http://web:3000/api/internal/kb-domain?domain=${encodeURIComponent(domain)}`, { headers }))).status;

beforeEach(async () => {
  await pools.root.query('delete from hdc_rate_limits');
  admin = staffCtx((await readerStaff()).admin);
  for (const code of ['partners', 'docs']) {
    await saveSpace(admin, { code, names: { ru: code }, maxAudience: 'public' });
    await saveHelpSite(admin, { code, site: { code, accent: 'teal' } });
    await saveSiteDomain(admin, { code, domain: `${code}.example.com` });
  }
});

test('сертификат разрешён только домену из таблицы, до проверки "Работает" тоже', async () => {
  expect(await ask('docs.example.com')).toBe(200);
  for (const name of ['evil.example.com', 'example.com', 'x.docs.example.com', new URL(process.env.HUB_URL!).hostname, 'localhost', '10.0.0.1', '*.example.com', 'docs.example.com/../x', "docs.example.com' or 1=1", '', 'a'.repeat(300)]) expect(await ask(name), name).toBe(404);
  expect((await GET(new Request('http://web:3000/api/internal/kb-domain'))).status).toBe(404);
});

test('запрос через прокси, снятый домен, архивная и закрытая база: отказ', async () => {
  expect(await ask('docs.example.com', { 'x-forwarded-for': '203.0.113.5' })).toBe(404);
  await setSpaceArchived(admin, { code: 'docs', archived: true });
  expect(await ask('docs.example.com')).toBe(404);
  await setSpaceArchived(admin, { code: 'docs', archived: false });
  expect(await ask('docs.example.com')).toBe(200);
  await saveSiteDomain(admin, { code: 'docs', domain: null });
  expect(await ask('docs.example.com')).toBe(404);
  await pools.root.query(`update hdk_spaces set max_audience = 'internal' where code = 'partners'`);
  expect(await ask('partners.example.com')).toBe(404);
});

test('сроки проверяются только у работающих доменов; меньше 14 дней и нет сертификата требуют внимания', async () => {
  const days: Record<string, number | null> = { 'partners.example.com': 13, 'docs.example.com': 14 };
  const check = () => domainCertificates(SYSTEM, { at: 'caddy:443', reader: { daysLeft: async (domain) => days[domain] ?? null } });
  expect(await check()).toEqual([]);
  await pools.root.query(`update hdk_help_sites set domain_status = 'active' where domain is not null`);
  expect((await check()).sort((a, b) => a.domain.localeCompare(b.domain))).toEqual([
    { domain: 'docs.example.com', daysLeft: 14, ok: true },
    { domain: 'partners.example.com', daysLeft: 13, ok: false },
  ]);
  days['docs.example.com'] = null;
  expect((await check()).find((item) => item.domain === 'docs.example.com')).toMatchObject({ daysLeft: null, ok: false });
  await expect(domainCertificates(admin.actor as never, { at: 'caddy:443' })).rejects.toThrow('только система');
});
