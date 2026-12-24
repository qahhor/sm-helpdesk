import { expect, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import { paletteResponse } from '@/app/api/agent/palette/http';
import { env } from '@/env';
import type { PaletteGroup } from '@/lib/palette';
import { rootWithoutTriggers } from './helpers/agent';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

function request(body: unknown, origin = env.HUB_URL) {
  return new Request(env.HUB_URL + '/api/agent/palette', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
}

test('палитра проверяет сессию, источник, язык и длину до работы групп', async () => {
  const input = { q: 'касса', locale: 'ru' };
  const staff = staffCtx((await seedTwoOrgs()).l1);
  for (const [response, status] of [
    [await paletteResponse(null, request(input)), 401],
    [await paletteResponse(staff, request(input, 'https://outside.invalid')), 403],
  ] as const) {
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({});
  }
  for (const invalid of [{ q: 'ка' }, { q: 'а'.repeat(500) }, { locale: 'xx' }, { userId: staff.actor.userId }]) {
    expect((await paletteResponse(staff, request({ ...input, ...invalid }))).status).toBe(400);
  }
});

test('Без исправлений находит прямую подстроку после полной страницы фонетических совпадений', async () => {
  const f = await seedTwoOrgs();
  await pools.root.query(`insert into hdu_organizations (server_id, external_company_id, name)
    select $1, 's6-' || n, 'Robert ' || n from generate_series(1, 31) n`, [f.server.serverId]);
  await pools.root.query("update hdu_organizations set name = 'Zeta Rupert' where org_id = $1", [f.orgA.orgId]);
  const read = async (original: boolean) => {
    const response = await paletteResponse(staffCtx(f.l1), request({ locale: 'ru', q: 'Rupert', ...(original && { original }) }));
    expect(response.status).toBe(200);
    const { groups }: { groups: PaletteGroup[] } = await response.json();
    return groups.find(group => group.kind === 'organizations')!;
  };
  const preview = await read(false);
  expect(preview.items).toHaveLength(5);
  expect(preview.items.every(item => item.label.startsWith('Robert '))).toBe(true);
  expect(preview.more).toBe(true);
  const direct = await read(true);
  expect(direct.items.map(item => item.label)).toEqual(['Zeta Rupert']);
  expect(direct.more).toBe(false);
});

for (const kind of ['tickets', 'articles'] as const) {
  test.each([0, 1])('точный номер до первой порции без повтора, ' + kind + ', дополнительных строк %i', async extra => {
    const f = await seedTwoOrgs();
    const count = (kind === 'tickets' ? 50 : 200) + extra;
    let number = String(f.tickets.aOrg.number);
    if (kind === 'tickets') {
      await pools.root.query(`insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source)
        select $1, $2, 'bug', 'major', 'p2', 'org', 'Вопрос ' || $3::text, 'Контроль', 'ru', 'portal'
        from generate_series(1, $4::int)`, [f.orgA.orgId, f.aUser.userId, number.padStart(3, '0'), count]);
    } else {
      const { rows } = await pools.root.query(`insert into hdk_articles (original_locale, audience, space_id)
        select 'ru', 'clients', space_id from hdk_spaces where code = 'clients' returning number`);
      number = String(rows[0].number);
      await rootWithoutTriggers(`with batch as (
        insert into hdk_articles (original_locale, audience, space_id)
          select 'ru', 'clients', space_id from hdk_spaces cross join generate_series(1, $2::int) where code = 'clients' returning article_id
      ) insert into hdk_article_versions (article_id, locale, number, title, doc)
        select article_id, 'ru', 1, 'Инструкция ' || $1::text, '{"version":1,"blocks":[]}' from batch`, [number.padStart(3, '0'), count]);
    }
    const lookup = async (after?: string) => {
      const response = await paletteResponse(staffCtx(f.l1), request({
        locale: 'ru', q: number.padStart(3, '0'), original: true, page: { kind, after },
      }));
      expect(response.status).toBe(200);
      return (await response.json() as { groups: PaletteGroup[] }).groups[0]!;
    };
    const first = await lookup();
    const href = kind === 'tickets' ? '/agent/tickets/SUP-' + number : '/agent/solutions/' + number;
    expect(first.items[0]?.href).toBe(href);
    if (!extra) {
      expect(first.next).toBeUndefined();
      expect(first.items).toHaveLength(count + 1);
      return;
    }
    expect(first.next).toBeDefined();
    const second = await lookup(first.next);
    expect(second.items.some(row => row.href === href)).toBe(false);
    expect(new Set([...first.items, ...second.items].map(row => row.href)).size).toBe(kind === 'tickets' ? 52 : 202);
  });
}

test('у неполной прямой выдачи очереди шестая строка открывается через POST в том же режиме', async () => {
  const f = await seedTwoOrgs();
  // Без пяти цифр подряд, иначе ссылка отбрасывается защитой реквизитов ещё до выбора режима.
  const q = 'cash' + randomUUID().slice(0, 8).replace(/\d/g, n => String.fromCharCode(103 + Number(n)));
  await pools.root.query(`insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source)
    select $1, $2, 'bug', 'major', 'p2', 'org', $3 || ' ' || n, 'Контроль', 'ru', 'portal'
    from generate_series(1, 6) n`, [f.orgA.orgId, f.aUser.userId, q]);
  const search = async (expanded: boolean) => {
    const response = await paletteResponse(staffCtx(f.l1), request({
      locale: 'ru', q, original: true, ...(expanded && { page: { kind: 'tickets' } }),
    }));
    expect(response.status).toBe(200);
    const { groups }: { groups: PaletteGroup[] } = await response.json();
    return groups.find(group => group.kind === 'tickets')!;
  };
  const preview = await search(false);
  expect(preview.partial).toBe(true);
  expect(preview.items).toHaveLength(5);
  expect(preview.more).toBe(true);
  expect(preview.href).toBeUndefined();
  const expanded = await search(true);
  expect(expanded.partial).toBe(true);
  expect(new Set(expanded.items.map(row => row.href)).size).toBe(6);
  expect(expanded.items.every(row => row.label.includes(q))).toBe(true);
});

test('прямой поиск учитывает описание, не возвращает его и не исправляет раскладку заголовка', async () => {
  const f = await seedTwoOrgs();
  await pools.root.query("update hdt_tickets set title = 'Касса' where ticket_id = $1", [f.tickets.aPrivate.ticketId]);
  await pools.root.query("update hdt_tickets set description = 'rfccf' where ticket_id = $1", [f.tickets.aOrg.ticketId]);
  const response = await paletteResponse(staffCtx(f.l1), request({
    q: 'rfccf', locale: 'ru', original: true, page: { kind: 'tickets' },
  }));
  expect(response.status).toBe(200);
  const { groups }: { groups: PaletteGroup[] } = await response.json();
  expect(groups[0]?.items.map(item => item.href)).toEqual(['/agent/tickets/SUP-' + f.tickets.aOrg.number]);
  expect(JSON.stringify(groups)).not.toContain('rfccf');
});

test('в выдаче только доступные карточки, без содержимого сообщений, адресов и выключенной группы контактов', async () => {
  const f = await seedTwoOrgs();
  const search = async (q: string) => {
    const response = await paletteResponse(staffCtx(f.l1), request({ q, locale: 'uz' }));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const { groups }: { groups: PaletteGroup[] } = await response.json();
    expect(groups.some(group => group.kind === 'contacts')).toBe(false);
    expect(JSON.stringify(groups)).not.toMatch(/подробное описание|Внутренняя заметка|@users.invalid/);
    return groups;
  };
  const people = await search('Алишер');
  expect(people.find(g => g.kind === 'people')?.items).toContainEqual(expect.objectContaining({
    label: f.aUser.name, detail: f.orgA.name,
    href: '/agent/organizations/' + f.orgA.orgId + '/members/' + f.aUser.userId,
  }));
  const text = 'SUP-' + f.tickets.aOrg.number;
  const tickets = async () => (await search(text)).find(g => g.kind === 'tickets')?.items;
  expect(await tickets()).toContainEqual(expect.objectContaining({ href: '/agent/tickets/' + text }));
  await pools.root.query("update hdt_tickets set queue = 'sales' where ticket_id = $1", [f.tickets.aOrg.ticketId]);
  expect(await tickets()).toEqual([]);
});
