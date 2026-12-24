import { expect, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getReleaseDraft, saveReleaseDraft } from '@/modules/hdk/api/release-editor';
import { findReleaseWork } from '@/modules/hdk/api/release-work';
import { listEditorReleases } from '@/modules/hdk/api/release-list';
import { publishRelease } from '@/modules/hdk/api/release-publication';
import { staffCtx } from '../helpers/auth';
import { asActor, clientA, pools } from '../helpers/db';
import { member } from '../helpers/kb-flow';
import { seedTwoOrgs } from './fixture';

async function fixture() {
  const f = await seedTwoOrgs();
  const editor = staffCtx(await member('product'));
  const admin = staffCtx(f.adminStaff);
  const ticket = f.tickets.aOrg;
  const { rows } = await pools.root.query("insert into hdw_dev_tasks(tracker, external_id, title, url, version) values('manual','DEV-605','Проверить склад','https://tracker.smartup.example/tasks/605','6.41') returning dev_task_id");
  const id = String(rows[0].dev_task_id);
  await pools.root.query('insert into hdw_dev_task_links(org_id, dev_task_id, ticket_id) values ($1,$2,$3)',[f.orgA.orgId, id, ticket.ticketId]);
  const draft = {
    version: '6.41', releasedAt: '2026-12-02', audience: 'public', moduleIds: [],
    translations: { ru: { title: 'Заказ', intro: '' }, uz: { title: '', intro: '' }, en: { title: '', intro: '' } },
    items: [{ kind: 'new', moduleId: null, articleNumber: null, ideaNumber: null, problemNumber: null, texts: { ru: 'Остаток в заказе', uz: '', en: '' } }],
    links: { tasks: [id], tickets: [ticket.ticketId] },
  };
  return { editor, admin, ticket, id, draft, agent: staffCtx(f.l1) };
}

test('product и admin выбирают источники отдельно, сохраняют вместе с текстом и снимают без изменения задачи', async () => {
  const { editor, admin, ticket, id, draft } = await fixture();
  expect((await findReleaseWork(editor,{ version: draft.version })).tasks).toMatchObject([{ id, ref: 'DEV-605' }]);
  expect((await findReleaseWork(editor,{ q: 'склад' })).tasks).toMatchObject([{ id }]);
  expect((await findReleaseWork(editor,{ taskId: id })).tickets).toMatchObject([{ id: ticket.ticketId }]);
  expect((await findReleaseWork(admin,{ q: `SUP-${ticket.number}` })).tickets).toMatchObject([{ id: ticket.ticketId }]);
  const saved = await saveReleaseDraft(editor,draft);
  await saveReleaseDraft(editor,{...draft,version:'6.42',items:[],links:{tasks:[],tickets:[]},
    translations:{ ...draft.translations,ru:{title:'Новая версия',intro:''} }});
  const all = await listEditorReleases(editor);
  expect(all.items.find(row=>row.version==='6.41')).toMatchObject({ titles:{ru:'Заказ'},tasks:1,tickets:1,total:1 });
  expect(all.items.find(row=>row.version==='6.42')).toMatchObject({ titles:{ru:'Новая версия'},tasks:0,tickets:0,total:0 });
  expect((await getReleaseDraft(admin,{ releaseId: saved.releaseId })).links).toEqual(draft.links);
  for (const q of ['dev-605', `SUP-${ticket.number}`]) {
    expect((await listEditorReleases(admin,{ q })).items).toMatchObject([{ version:'6.41', tasks:1, tickets:1 }]);
  }
  const changed = await saveReleaseDraft(admin, { ...draft, ...saved, links:{ tasks:[], tickets:[ticket.ticketId] } });
  await expect(saveReleaseDraft(editor, { ...draft, ...saved })).rejects.toMatchObject({ code:'conflict' });
  await expect(saveReleaseDraft(editor, { ...draft, ...changed, links:{ tasks:[randomUUID()],tickets:[] } })).rejects.toMatchObject({ code:'invalid_input' });
  await expect(saveReleaseDraft(editor, { ...draft, ...changed, links:{ tasks:[id,id],tickets:[] } })).rejects.toMatchObject({ code:'invalid_input' });
  expect(await getReleaseDraft(editor,{releaseId:saved.releaseId})).toMatchObject({revision:changed.revision,links:{tasks:[],tickets:[ticket.ticketId]}});
  expect((await pools.root.query('select version, status from hdw_dev_tasks where dev_task_id=$1',[id])).rows).toEqual([{version:'6.41',status:'todo'}]);
  expect((await pools.root.query('select ticket_id from hdw_dev_task_links where dev_task_id=$1',[id])).rows).toEqual([{ticket_id:ticket.ticketId}]);
});

test('связи доступны только редакторам и заморожены после публикации', async () => {
  const { admin, agent, draft, id } = await fixture();
  await expect(findReleaseWork(agent,{q:'DEV-605'})).rejects.toMatchObject({code:'forbidden'});
  const saved = await saveReleaseDraft(admin,draft);
  await publishRelease(admin,saved);
  for (const actor of [{type:'public'} as const,clientA,agent.actor]) {
    await asActor(pools.app,actor,async db => {
      expect((await db.query('select * from hdk_release_links')).rows).toHaveLength(0);
    });
    await expect(asActor(pools.app,actor,db => db.query('insert into hdk_release_links(release_id,dev_task_id) values($1,$2)',[saved.releaseId,id]))).rejects.toMatchObject({code:'42501'});
  }
  await asActor(pools.app,admin.actor,async db => {
    expect((await db.query('delete from hdk_release_links where release_id=$1',[saved.releaseId])).rowCount).toBe(0);
  });
  expect((await getReleaseDraft(admin,{releaseId:saved.releaseId})).links).toEqual(draft.links);
});
