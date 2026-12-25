import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { createStubPurger, setCdnPurgerForTests } from '@/modules/hdc/testing';
import { type DomainState, setDomainProbeForTests } from '@/modules/hdk/domain';
import { publicSiteByHost, publicSiteCodes, publicSiteLlms, publicSiteSitemap } from '@/modules/hdk/api/public';
import { checkSiteDomain, helpSiteOfSpace, saveHelpSite, saveSiteDomain, saveSpace } from '@/modules/hdk/api/spaces';
import { runCdnPurgeJob } from '@/worker/cdn-jobs';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { audit } from './helpers/kb-flow';
import { article, docWith, type ReaderStaff, readerStaff } from './helpers/kb-reader';
import { saveSolutionMeta } from '@/modules/hdk/api/editor';

// План HDK3, Д3, Д5 и Д6: домен базы. Кто задаёт, занятость, проверка, журнал, адреса карт и сброс кеша.

let staff: ReaderStaff;
let state: DomainState;
beforeEach(async () => {
  staff = await readerStaff();
  state = 'active';
  setDomainProbeForTests({ check: async () => state });
  await pools.root.query('delete from hdc_rate_limits');
  const admin = staffCtx(staff.admin);
  for (const code of ['partners', 'docs']) {
    await saveSpace(admin, { code, names: { ru: code }, maxAudience: 'public' });
    await saveHelpSite(admin, { code, site: { code, accent: 'teal' } });
  }
});
afterEach(() => {
  setDomainProbeForTests(null);
  setCdnPurgerForTests(null);
});

test('домен задаёт управляющий, занятый и неверный отклонены, журнал пишет было и стало', async () => {
  const admin = staffCtx(staff.admin);
  expect(await saveSiteDomain(admin, { code: 'partners', domain: 'https://Help.Example.com/' })).toEqual({ domain: 'help.example.com', status: 'dns' });
  await expect(saveSiteDomain(admin, { code: 'docs', domain: 'help.example.com' })).rejects.toMatchObject({ code: 'conflict' });
  for (const domain of ['example.com', '10.0.0.1', 'a b.example.com', new URL(process.env.HUB_URL!).hostname]) await expect(saveSiteDomain(admin, { code: 'docs', domain }), domain).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveSiteDomain(staffCtx(staff.tech), { code: 'docs', domain: 'docs.example.com' })).rejects.toMatchObject({ code: 'forbidden' });
  expect((await audit('kb.site_domain_changed')).at(-1)!.diff).toMatchObject({ from: null, to: 'help.example.com' });
  // Домена нет у закрытой базы: сайт есть только у открытой.
  await expect(saveSiteDomain(admin, { code: 'clients', domain: 'c.example.com' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('проверка: ждёт запись, ждёт сертификат, работает; до "работает" портал никуда не перенаправляет', async () => {
  const admin = staffCtx(staff.admin);
  await saveSiteDomain(admin, { code: 'partners', domain: 'help.example.com' });
  state = 'certificate';
  expect(await checkSiteDomain(admin, { code: 'partners' })).toBe('certificate');
  // Сайт по домену уже отвечает (иначе проверка не прошла бы), но адрес портала ещё главный.
  expect(await publicSiteByHost('help.example.com')).toMatchObject({ code: 'partners', domain: null });
  state = 'active';
  expect(await checkSiteDomain(admin, { code: 'partners' })).toBe('active');
  expect(await publicSiteByHost('help.example.com')).toMatchObject({ code: 'partners', domain: 'help.example.com' });
  expect(await publicSiteByHost('other.example.com')).toBeNull();
  // Один сбой проверки не ломает работающий сайт: состояние меняется, домен остаётся за базой.
  state = 'error';
  expect(await checkSiteDomain(admin, { code: 'partners' })).toBe('error');
  expect(await publicSiteByHost('help.example.com')).toMatchObject({ code: 'partners' });
  // Базу закрыли от посетителей: по домену она не находится, даже если строка сайта осталась.
  await pools.root.query(`update hdk_spaces set max_audience = 'clients' where code = 'partners'`);
  expect(await publicSiteByHost('help.example.com')).toBeNull();
  await pools.root.query(`update hdk_spaces set max_audience = 'public' where code = 'partners'`);
  await saveSiteDomain(admin, { code: 'partners', domain: null });
  expect(await publicSiteByHost('help.example.com')).toBeNull();
  expect(await helpSiteOfSpace(admin, { code: 'partners' })).toMatchObject({ domain: null });
});

test('карта сайта и llms.txt базы с доменом состоят из коротких адресов домена, сброс кеша знает домен и главную', async () => {
  const admin = staffCtx(staff.admin);
  const d = await article(staff, { title: 'Как начать', doc: docWith({ text: 'Текст' }) });
  await saveSolutionMeta(staffCtx(staff.care), { number: d.number, moduleId: staff.moduleId, audience: 'public', spaceCode: 'partners' });
  // Без домена: главная отдельной справки в сброс не попадала (пропуск из плана, Д6).
  const purger = createStubPurger();
  setCdnPurgerForTests(purger);
  const SYSTEM: SystemActor = { type: 'system', job: 'kb.cdn_purge' };
  const purged = async () => { purger.calls.length = 0; await pools.root.query(`update hdk_cdn_purges set done_on = null, failed_on = null, attempts = 0`); await runCdnPurgeJob(SYSTEM); return purger.calls.flat(); };
  expect(await purged()).toContain(`${process.env.HUB_URL}/ru/kb/partners`);
  await saveSiteDomain(admin, { code: 'partners', domain: 'help.example.com' });
  await checkSiteDomain(admin, { code: 'partners' });
  const base = `${new URL(process.env.HUB_URL!).protocol}//help.example.com${new URL(process.env.HUB_URL!).port ? `:${new URL(process.env.HUB_URL!).port}` : ''}`;
  for (const body of [(await publicSiteSitemap('partners'))!, (await publicSiteLlms('partners'))!]) {
    expect(body).toContain(`${base}/ru/a/${d.number}-kak-nachat`);
    expect(body).not.toContain(process.env.HUB_URL!);
  }
  // Карта портала сайт с доменом не перечисляет: у домена своя.
  expect(await publicSiteCodes()).toEqual(['docs']);
  const urls = await purged();
  for (const path of ['/ru', `/ru/a/${d.number}-kak-nachat`, '/llms.txt']) expect(urls).toContain(`${base}${path}`);
});

test('оформление: блоки главной и ссылки подвала только из разрешённого', async () => {
  const admin = staffCtx(staff.admin);
  const site = { code: 'partners', accent: 'blue' };
  await saveHelpSite(admin, { code: 'partners', site: { ...site, homeBlocks: ['ask', 'sections'], footerLinks: [{ label: 'Сайт', url: 'https://example.com/' }] } });
  expect(await helpSiteOfSpace(admin, { code: 'partners' })).toMatchObject({ accent: 'blue', homeBlocks: ['ask', 'sections'], footerLinks: [{ label: 'Сайт', url: 'https://example.com/' }] });
  for (const bad of [{ homeBlocks: ['script'] }, { footerLinks: [{ label: 'x', url: 'javascript:alert(1)' }] }, { footerLinks: [{ label: 'x', url: 'http://example.com' }] }, { footerLinks: Array.from({ length: 7 }, () => ({ label: 'x', url: 'https://example.com' })) }])
    await expect(saveHelpSite(admin, { code: 'partners', site: { ...site, ...bad } })).rejects.toMatchObject({ code: 'invalid_input' });
  // Смена цвета без новых полей оформление не сбрасывает.
  await saveHelpSite(admin, { code: 'partners', site });
  expect(await helpSiteOfSpace(admin, { code: 'partners' })).toMatchObject({ homeBlocks: ['ask', 'sections'] });
});
