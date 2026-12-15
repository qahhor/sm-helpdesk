import { expect, test } from 'vitest';
import { ideaPage } from '@/modules/hdi/api/board';
import { pendingComments } from '@/modules/hdi/api/comments';
import { runIdeaIndexJob } from '@/modules/hdi/api/jobs';
import { similarForModeration, staffIdeaCard, staffIdeaList, voteBreakdown } from '@/modules/hdi/api/staff';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools, system } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';
import { addIdea } from './isolation/ideas-fixture';

// Рабочее место по идеям (ТЗ FR-IDEA-15, 8.11; план M7, задача 6, решение 24): список для всех сотрудников,
// модерация и разбивка голосов только у product и admin, имена голосовавших не выдаются никому.

const vote = (ideaId: string, orgId: string, userId: string) => pools.root.query(`insert into hdi_votes (org_id, idea_id, user_id) values ($1, $2, $3)`, [orgId, ideaId, userId]);

test('вкладка "Модерация": идеи на проверке от старых к новым, организация автора видна всегда; "Все" с фильтрами и поиском', async () => {
  const f = await seedTwoOrgs();
  const older = await addIdea(f.orgA.orgId, f.aUser, 'pending_review', { title: 'Старая на проверке' });
  const newer = await addIdea(f.orgB.orgId, f.bUser, 'pending_review', { title: 'Новая на проверке' });
  const open = await addIdea(f.orgB.orgId, f.bUser, 'open', { title: 'Опубликованная про склад' });
  await pools.root.query(`begin; set local session_replication_role = replica; update hdi_ideas set created_on = now() - interval '3 days' where idea_id = '${older.ideaId}'; commit`);
  for (const member of [f.l1, f.care]) {
    const moderation = await staffIdeaList(staffCtx(member), { tab: 'moderation' });
    expect(moderation.items.map((i) => i.number)).toEqual([older.number, newer.number]);
    expect(moderation.items[0]).toMatchObject({ title: 'Старая на проверке', orgName: f.orgA.name, status: 'pending_review' });
  }
  const all = await staffIdeaList(staffCtx(f.l1), { tab: 'all', status: 'open' });
  expect(all.items.map((i) => i.number)).toEqual([open.number]);
  expect((await staffIdeaList(staffCtx(f.l1), { tab: 'all', q: 'склад' })).items.map((i) => i.number)).toEqual([open.number]);
  expect((await staffIdeaList(staffCtx(f.l1), { tab: 'all', orgId: f.orgA.orgId })).items.map((i) => i.number)).toEqual([older.number]);
  await expect(staffIdeaList(staffCtx(f.l1), { tab: 'nope' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('решение 24: разбивка по организациям и категориям только у product и admin, без имён голосовавших; клиенту не отдаётся', async () => {
  const f = await seedTwoOrgs();
  await pools.root.query(`update hdu_organizations set category = 'A' where org_id = $1`, [f.orgA.orgId]);
  const idea = await addIdea(f.orgB.orgId, f.bUser, 'open', { title: 'Печать накладных' });
  await vote(idea.ideaId, f.orgA.orgId, f.aUser.userId);
  await vote(idea.ideaId, f.orgA.orgId, f.aAdmin.userId);
  await vote(idea.ideaId, f.orgB.orgId, f.bUser.userId);
  const product = staffCtx(await staffWithRole('product'));
  const breakdown = await voteBreakdown(product, { number: idea.number });
  expect(breakdown.orgs).toEqual([
    { orgId: f.orgA.orgId, name: f.orgA.name, category: 'A', votes: 2 },
    { orgId: f.orgB.orgId, name: f.orgB.name, category: null, votes: 1 },
  ]);
  expect(breakdown.categories).toEqual({ A: 2, B: 0, C: 0, D: 0, none: 1 });
  expect(breakdown.more).toBeNull();
  const text = JSON.stringify(breakdown);
  for (const member of [f.aUser, f.aAdmin, f.bUser]) {
    expect(text).not.toContain(member.userId);
    expect(text).not.toContain(member.name);
  }
  for (const member of [f.l1, f.care]) await expect(voteBreakdown(staffCtx(member), { number: idea.number })).rejects.toMatchObject({ code: 'forbidden' });

  const l1Card = await staffIdeaCard(staffCtx(f.l1), { number: idea.number });
  expect(l1Card).toMatchObject({ canModerate: false, breakdown: null, orgName: f.orgB.name, voteCount: 3, orgCount: 2 });
  const productCard = await staffIdeaCard(product, { number: idea.number });
  expect(productCard?.canModerate).toBe(true);
  expect(productCard?.breakdown?.orgs).toHaveLength(2);
  expect(JSON.stringify(productCard)).not.toContain(f.aUser.userId);

  const client = JSON.stringify(await ideaPage(await clientCtx(f.aUser), { number: idea.number, locale: 'ru' }));
  expect(client).not.toContain(f.orgB.name);
  expect(client).not.toMatch(/category|"orgs"/);
});

test('карточка: оригинал и переводы, находки, организация автора при выключенном показе', async () => {
  const f = await seedTwoOrgs();
  const idea = await addIdea(f.orgA.orgId, f.aUser, 'pending_review', { title: 'Звоните +998 90 123 45 67' });
  await pools.root.query(`insert into hdi_idea_translations (idea_id, locale, title, body, is_machine, status, source_hash) values ($1, 'en', 'Old', 'Old', true, 'outdated', repeat('a', 64))`, [idea.ideaId]);
  const card = await staffIdeaCard(staffCtx(f.care), { number: idea.number });
  expect(card).toMatchObject({ orgName: f.orgA.name, showOrg: false, status: 'pending_review', findings: ['phone'] });
  expect(card?.texts.map((t) => [t.locale, t.status])).toEqual([
    ['ru', 'original'],
    ['en', 'outdated'],
  ]);
  expect(await staffIdeaCard(staffCtx(f.care), { number: 999_999 })).toBeNull();
});

const SIMILAR_TITLE = 'Печать накладных пачкой за день';

test('HDI1, Г: похожие опубликованные для объединения видят только product и admin; без самой идеи, отклонённых и идей на проверке', async () => {
  const f = await seedTwoOrgs();
  const pending = await addIdea(f.orgA.orgId, f.aUser, 'pending_review', { title: SIMILAR_TITLE });
  const twin = await addIdea(f.orgB.orgId, f.bUser, 'open', { title: 'Печать накладных пачкой' });
  const declined = await addIdea(f.orgB.orgId, f.bUser, 'declined', { title: SIMILAR_TITLE, published: true });
  const otherPending = await addIdea(f.orgB.orgId, f.bUser, 'pending_review', { title: SIMILAR_TITLE });
  for (const ref of [twin, declined, otherPending, pending]) await runIdeaIndexJob(system, { ideaId: ref.ideaId });
  await vote(twin.ideaId, f.orgA.orgId, f.aUser.userId);
  const product = staffCtx(await staffWithRole('product'));
  const found = await similarForModeration(product, { number: pending.number });
  expect(found.map((i) => i.number)).toContain(twin.number);
  expect(found.map((i) => i.number)).not.toContain(pending.number);
  expect(found.map((i) => i.number)).not.toContain(declined.number);
  expect(found.map((i) => i.number)).not.toContain(otherPending.number);
  expect(found.find((i) => i.number === twin.number)).toMatchObject({ title: 'Печать накладных пачкой', status: 'open', voteCount: 1, orgCount: 1 });
  // Опубликованная идея тоже ищет свои дубли, себя не предлагает.
  expect((await similarForModeration(product, { number: twin.number })).map((i) => i.number)).not.toContain(twin.number);
  for (const member of [f.l1, f.care]) await expect(similarForModeration(staffCtx(member), { number: pending.number })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(similarForModeration(product, { number: 999_999 })).rejects.toMatchObject({ code: 'not_found' });
});

test('HDI1, Г: карточка называет блокирующие находки и число получателей письма при отклонении и объединении', async () => {
  const f = await seedTwoOrgs();
  const pending = await addIdea(f.orgA.orgId, f.aUser, 'pending_review', { title: 'Звоните +998 90 123 45 67, договор 12345678' });
  const product = staffCtx(await staffWithRole('product'));
  expect(await staffIdeaCard(product, { number: pending.number })).toMatchObject({ findings: ['phone', 'digits'], blocking: ['phone'], recipients: 1 });
  const open = await addIdea(f.orgB.orgId, f.bUser, 'open', { title: 'Печать накладных' });
  await vote(open.ideaId, f.orgA.orgId, f.aUser.userId);
  await vote(open.ideaId, f.orgA.orgId, f.aAdmin.userId);
  await pools.root.query(`insert into hdi_subscriptions (idea_id, user_id) values ($1, $2), ($1, $3)`, [open.ideaId, f.aUser.userId, f.bUser.userId]);
  // Автор, двое проголосовавших и подписчики без повторов: три человека.
  expect(await staffIdeaCard(product, { number: open.number })).toMatchObject({ blocking: [], recipients: 3 });
});

test('HDI1, М1: вкладки "Модерация" и "Комментарии на проверке" листаются дальше первой страницы', async () => {
  const f = await seedTwoOrgs();
  const refs = [];
  for (let i = 0; i < 33; i++) refs.push(await addIdea(f.orgA.orgId, f.aUser, 'pending_review', { title: `Идея ${i}` }));
  const l1 = staffCtx(f.l1);
  const first = await staffIdeaList(l1, { tab: 'moderation' });
  expect(first.items).toHaveLength(30);
  expect(first.next).toBe(refs[29]!.number);
  const second = await staffIdeaList(l1, { tab: 'moderation', after: first.next });
  expect(second.next).toBeNull();
  expect([...first.items, ...second.items].map((i) => i.number)).toEqual(refs.map((r) => r.number));

  const open = await addIdea(f.orgB.orgId, f.bUser, 'open');
  // Время подачи задаётся явно: штамп строки под ролью replica не срабатывает.
  await pools.root.query(
    `begin; set local session_replication_role = replica;
     insert into hdi_comments (idea_id, org_id, author_id, author_name, body, status, created_on)
     select '${open.ideaId}', '${f.orgA.orgId}', '${f.aUser.userId}', 'Алишер', 'Звоните +998 90 123 45 ' || g, 'pending', now() - make_interval(mins => 100 - g) from generate_series(1, 53) g;
     commit`,
  );
  const c1 = await pendingComments(l1);
  expect(c1.items).toHaveLength(50);
  expect(c1.next).toBe(c1.items[49]!.commentId);
  const c2 = await pendingComments(l1, { after: c1.next });
  expect(c2.items).toHaveLength(3);
  expect(c2.next).toBeNull();
  expect(new Set([...c1.items, ...c2.items].map((c) => c.commentId)).size).toBe(53);
  expect(c2.items.at(-1)?.body).toBe('Звоните +998 90 123 45 53');
});

test('HDI1, У7: во вкладке "Все" порядок по голосам листается по ключу', async () => {
  const f = await seedTwoOrgs();
  const [a, b, c] = [await addIdea(f.orgB.orgId, f.bUser, 'open', { title: 'А' }), await addIdea(f.orgB.orgId, f.bUser, 'open', { title: 'Б' }), await addIdea(f.orgB.orgId, f.bUser, 'open', { title: 'В' })];
  await vote(b.ideaId, f.orgA.orgId, f.aUser.userId);
  await vote(b.ideaId, f.orgA.orgId, f.aAdmin.userId);
  await vote(a.ideaId, f.orgA.orgId, f.aUser.userId);
  const page = await staffIdeaList(staffCtx(f.l1), { tab: 'all', order: 'votes' });
  expect(page.items.map((i) => i.number)).toEqual([b.number, a.number, c.number]);
  expect((await staffIdeaList(staffCtx(f.l1), { tab: 'all' })).items.map((i) => i.number)).toEqual([c.number, b.number, a.number]);
});

test('HDI1, М2: разбивка отдаёт 50 организаций с наибольшим числом голосов, остаток одной строкой, категории по всем', async () => {
  const f = await seedTwoOrgs();
  const idea = await addIdea(f.orgB.orgId, f.bUser, 'open', { title: 'Популярная' });
  for (let i = 0; i < 52; i++) {
    const org = (
      await pools.root.query(
        `insert into hdu_organizations (server_id, external_company_id, name, category) values ($1, $2, $3, $4) returning org_id`,
        [f.server.serverId, `bd-${i}-${Date.now()}`, `Организация ${i}`, i < 2 ? 'B' : 'C'],
      )
    ).rows[0].org_id as string;
    const user = (await pools.root.query(`insert into auth."user" (name, email, "emailVerified") values ('Голос', $1, true) returning id`, [`bd-${i}-${Date.now()}@acme.example`])).rows[0].id as string;
    await pools.root.query(`insert into hdu_memberships (org_id, user_id, role, source) values ($1, $2, 'client_user', 'smartup')`, [org, user]);
    await vote(idea.ideaId, org, user);
  }
  await vote(idea.ideaId, f.orgA.orgId, f.aUser.userId);
  await vote(idea.ideaId, f.orgA.orgId, f.aAdmin.userId);
  const breakdown = await voteBreakdown(staffCtx(await staffWithRole('product')), { number: idea.number });
  expect(breakdown.orgs).toHaveLength(50);
  expect(breakdown.orgs[0]).toMatchObject({ orgId: f.orgA.orgId, votes: 2 });
  expect(breakdown.more).toEqual({ orgs: 3, votes: 3 });
  expect(breakdown.categories).toEqual({ A: 0, B: 2, C: 50, D: 0, none: 2 });
});
