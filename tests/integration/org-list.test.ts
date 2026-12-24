import { expect, test } from 'vitest';
import { listOrganizations } from '@/modules/hdu/api/orgs';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

test('состояние, категория и участники считаются по выбранному серверу до страницы', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.l1);
  const server = f.server.serverId;
  await pools.root.query("update hdu_organizations set state='passive', category='B' where org_id=$1", [f.orgB.orgId]);
  await pools.root.query("update hdu_memberships set state='passive' where user_id=$1", [f.aAdmin.userId]);
  await pools.root.query("insert into hdu_organizations (server_id,external_company_id,name,inn) select $1, 'code-'||n, 'ACME Trade', (300000000+n)::text from generate_series(1,51) n", [server]);
  const list = (filters: Record<string,unknown>) => listOrganizations(ctx, {server,...filters});
  const first = await list({state:'active',sort:'members'});
  expect(first.servers.map(s=>s.id)).toContain(server);
  expect(first.counts).toEqual({all:53,active:52,passive:1});
  expect(first.items).toHaveLength(50);
  expect(first.items[0]).toMatchObject({orgId:f.orgA.orgId,companyId:'501',memberCount:1,hasAdmin:false});
  const next = await list({state:'active',sort:'members',page:2});
  expect(next.items).toHaveLength(2);
  expect(new Set([...first.items,...next.items].map(o=>o.orgId)).size).toBe(52);
  expect((await list({people:'noAdmin'})).items.map(o=>o.orgId)).toEqual([f.orgA.orgId]);
  expect((await list({people:'empty',category:'none'})).counts.all).toBe(51);
  expect((await list({category:'B',people:'with',state:'active'})).counts).toEqual({all:1,active:0,passive:1});
  expect((await list({query:'300000051'})).items[0]?.companyId).toBe('code-51');
  expect((await list({query:'code-51'})).items).toHaveLength(1);
  expect((await list({query:'AC'})).searchTooShort).toBe(true);
});

test('список и его счётчики закрыты для клиента и бота, фильтры проходят проверку', async () => {
  const f = await seedTwoOrgs();
  const client = (await clientCtx(f.bAdmin)) as unknown as ReturnType<typeof staffCtx>;
  for(const ctx of [client, staffCtx(await staffWithRole('agent_bot'))]) {
    await expect(listOrganizations(ctx, {})).rejects.toMatchObject({code:'forbidden'});
  }
  for(const input of [{query:'x'.repeat(101)},{server:'bad'},{page:0},{sort:'unknown'},{people:'bad'}]) {
    await expect(listOrganizations(staffCtx(f.care),input)).rejects.toMatchObject({code:'invalid_input'});
  }
});
