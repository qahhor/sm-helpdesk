import { expect, test } from 'vitest';
import { problemsToReview, processReleaseReviews, publishRelease, releaseMailAccess } from '@/modules/hdk/api/release-publication';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';
import { addIdea } from './isolation/ideas-fixture';
import { article, readerStaff, SYSTEM } from './helpers/kb-reader';
import { withActor } from '@/db/with-actor';
import { sql } from 'drizzle-orm';
import { RELEASE_SUBJECT_MARK } from '@/modules/hdk/release-draft';
import { releaseReview } from '@/modules/hdk/api/content-review';
import { classifyRelease, releaseEvidence, resolveReleaseCheck } from '@/modules/hdk/api/release-evidence';
import { materialReport, reviewMaterial } from '@/modules/hdk/api/review-policy';
import { cleanupKbService } from '@/modules/hdk/api/service-cleanup';

test('MET1. Предпроверка отличает перевод выпуска от точности инструкции и сохраняет причины до выпуска',async()=>{
  const {id,f}=await releaseFixture();
  const admin=staffCtx(f.adminStaff);
  const load=()=>releaseEvidence(admin,{id});
  await expect(releaseEvidence(staffCtx(f.l1),{id})).rejects.toMatchObject({code:'forbidden'});
  const initial=await load();
  expect(initial.quality).toMatchObject({state:'attention',pending:1,languages:[{locale:'ru',ready:true},{locale:'uz',ready:false}]});
  const item=initial.items![0]!.id;
  const draftList=await releaseReview(admin,{status:'draft'});
  expect(draftList.items.find(i=>i.id===id)?.classified).toBe(0);
  expect((await releaseReview(admin,{status:'published'})).items.some(i=>i.id===id)).toBe(false);
  await classifyRelease(admin,{id,item,revision:1,reason:'required'});
  expect((await load()).items![0]?.proof?.ru).toBe('unlinked');
  const author=await readerStaff();
  const a=await article(author,{title:'Смена склада',space:'clients',audience:'clients'});
  await pools.root.query('update hdk_release_items set article_id=$1 where release_id=$2',[a.articleId,id]);
  expect((await load()).items![0]?.proof).toMatchObject({ru:'unreviewed',uz:'absent'});
  const pub=(await materialReport(admin,{})).items.find(i=>i.article===a.articleId&&i.locale==='ru')!;
  await reviewMaterial(admin,{version:pub.version,fingerprint:pub.fingerprint,reference:'4.8',checks:Array(5).fill('critical')});
  expect((await load()).items![0]?.proof?.ru).toBe('critical');
  await reviewMaterial(admin,{version:pub.version,fingerprint:pub.fingerprint,reference:'4.8',checks:Array(5).fill('passed')});
  expect((await load()).items![0]?.proof?.ru).toBe('passed');
  await publishRelease(admin,{releaseId:id,revision:1});
  await expect(classifyRelease(admin,{id,item,revision:1,reason:'noSteps'})).rejects.toThrow();
  const release=await load();
  expect((await releaseReview(admin,{status:'published'})).items.find(i=>i.id===id))
    .toMatchObject({classified:1,required:1,verified:0,overdue:0});
  expect(release.items![0]?.proof).toMatchObject({ru:'passed',uz:'absent'});
  expect(release.quality).toMatchObject({verified:0,required:1});
  expect(release.snapshot).toBeTruthy();
  const saved=await pools.root.query('select items from hdk_release_scopes where release_id=$1 and published',[id]);
  expect(JSON.stringify(saved.rows)).not.toMatch(/Смена склада|Выберите склад/);
});

test('MET1. Окна в часовом поясе SLA, исключения, пересечения и обезличенный разбор нагрузки',async()=>{
  const {id,f}=await releaseFixture();
  const ctx=staffCtx(f.adminStaff);
  const {rows:[mod]}=await pools.root.query(`insert into hdr_product_modules(code,name) values ('rel-qa','{"ru":"Заказы"}') returning module_id id`);
  const moduleId=mod.id;
  await pools.root.query("update hdk_releases set released_at='2024-03-10',module_ids=array[$2::uuid] where release_id=$1",[id,moduleId]);
  await pools.root.query("update hdk_release_items set module_id=$2 where release_id=$1",[id,moduleId]);
  await pools.root.query(`insert into hdk_releases(version,released_at,status,audience,module_ids)
    values('4.8.2','2024-03-11','published','clients',array[$1::uuid]),('4.8.3','2024-03-11','draft','clients',array[$1::uuid])`,[moduleId]);
  await pools.root.query(`insert into hdp_problems(module_id,internal_title,kind,started_on,restored_on)
    values ($1,'Ошибка сети','outage','2024-03-12','2024-03-13')`,[moduleId]);
  const db=await pools.root.connect();
  // Триггер stamp_row всегда проставляет текущую дату. Задаём исторические дни только в подготовке данных.
  try {
    await db.query('begin');
    await db.query('set local session_replication_role = replica');
    const make=async(day:string,mod:string|null,sig:string|null,version:string|null,queue='l1')=>{
      await db.query(`insert into hdt_tickets(org_id,author_id,type,impact,priority,title,description,locale,source,
        module_id,error_signature,context,queue,created_on) values ($1,$2,'bug','minor','p3','Закрытый текст','Текст','ru','portal',
        $3,$4,jsonb_build_object('version',$5::text),$6,$7::date+time '12:00')`,[f.orgA.orgId,f.aUser.userId,mod,sig,version,queue,day]);
    };
    await make('2024-03-03',moduleId,'a'.repeat(32),null);
    await make('2024-03-09',null,null,null);
    await make('2024-03-10',moduleId,null,null);
    await make('2024-03-11',moduleId,'a'.repeat(32),'4.8.1');
    await make('2024-03-17',moduleId,'b'.repeat(32),'  ');
    await make('2024-03-17',moduleId,null,null,'sales');
    await make('2024-03-18',moduleId,null,null);
    await db.query('commit');
  } finally {
    await db.query('rollback');
    db.release();
  }
  await publishRelease(ctx,{releaseId:id,revision:1});
  const r=await releaseEvidence(ctx,{id,window:'after',module:moduleId});
  expect(r.impact).toMatchObject([{total:2,affected:1,complete:true},{total:2,affected:2,versions:1,matched:1,novel:1}]);
  expect(r.impact![1]?.days).toHaveLength(7);
  expect(r.analysis?.delta).toEqual({count:1,points:50});
  expect(r.analysis?.outages).toHaveLength(1);
  expect(r.analysis?.overlap.map(o=>o.version)).toEqual(['4.8.2']);
  expect(r.analysis?.list?.total).toBe(2);
  expect(JSON.stringify(r.analysis)).not.toMatch(/Закрытый текст|Ошибка сети|aaaaaaaaaa/);
  await expect(releaseEvidence(ctx,{id,module:crypto.randomUUID()})).rejects.toThrow();
  await pools.root.query("update hdk_releases set released_at=current_date where release_id=$1",[id]);
  const recent=await releaseEvidence(ctx,{id});
  expect(recent.analysis?.delta).toBeNull();
  expect(recent.impact?.[1]?.complete).toBe(false);
  expect(recent.impact?.[1]?.days.every(d=>d.value===null)).toBe(true);
});

test('MET1 P1. У одной статьи независимые сроки двух выпусков, после очистки остаются открытые задачи', async () => {
  const {id,f}=await releaseFixture();
  const admin=staffCtx(f.adminStaff);
  const author=await readerStaff();
  const a=await article(author,{title:'Смена склада',space:'clients',audience:'clients'});
  await pools.root.query('update hdk_release_items set article_id=$1 where release_id=$2',[a.articleId,id]);
  const record=async()=> (await materialReport(admin,{})).items.find(row=>row.article===a.articleId&&row.locale==='ru')!;
  async function complete(releaseId:string,late:boolean){
    await publishRelease(admin,{releaseId,revision:1});
    const item=await record();
    const task=item.tasks.find(t=>t.release==='4.8.'+(late?2:1))!;
    expect(task).toBeDefined();
    expect(new Date(task.due).getTime()).toBeGreaterThan(Date.now());
    const work={id:task.id,version:item.version,unaffected:false};
    await expect(resolveReleaseCheck(admin,work)).rejects.toMatchObject({code:'not_ready'});
    await reviewMaterial(admin,{version:item.version,fingerprint:item.fingerprint,reference:'4.8',checks:Array(5).fill('passed')});
    if(late)await pools.root.query("update hdk_release_checks set due_on=now()-interval '1 day' where check_id=$1",[task.id]);
    await resolveReleaseCheck(admin,work);
    const evidence=await releaseEvidence(admin,{id:releaseId});
    expect(evidence.checks.find(c=>c.id===task.id)).toMatchObject({done:true,late,verdict:'unchanged'});
    await expect(resolveReleaseCheck(admin,work)).rejects.toMatchObject({code:'not_ready'});
  }
  await complete(id,false);
  const other=(await pools.root.query("insert into hdk_releases(version,released_at,audience) values('4.8.2',current_date,'clients') returning release_id")).rows[0].release_id;
  await pools.root.query("insert into hdk_release_translations(release_id,locale,title,intro) values ($1,'ru','Склады','')",[other]);
  await pools.root.query(`with item as (insert into hdk_release_items(release_id,kind,position,article_id) values ($1,'new',1,$2) returning item_id)
    insert into hdk_release_item_translations(item_id,locale,text) select item_id,'ru','Смена склада' from item`,[other,a.articleId]);
  await complete(other,true);
  expect((await releaseEvidence(admin,{id})).checks.find(c=>c.locale==='ru')?.late).toBe(false);
  await cleanupKbService(SYSTEM,new Date(Date.now()+450*86400000));
  expect((await pools.root.query('select locale from hdk_release_checks where article_id=$1',[a.articleId])).rows)
    .toEqual([{locale:'uz'},{locale:'uz'}]);
});

test('MET1 P1. Решение по пункту сохраняется при публикации, повтор не удваивает снимок', async () => {
  const {product,id}=await releaseFixture();
  const r=await releaseEvidence(product,{id});
  await classifyRelease(product,{id,item:r.items![0]!.id,revision:r.revision,reason:'required'});
  await publishRelease(product,{releaseId:id,revision:1});
  await publishRelease(product,{releaseId:id,revision:1});
  expect((await releaseEvidence(product,{id})).items).toMatchObject([{reason:'required',ready:false}]);
  expect((await pools.root.query('select * from hdk_release_scopes where published and release_id=$1',[id])).rowCount).toBe(1);
});

async function releaseFixture() {
  const f = await seedTwoOrgs();
  const release = await pools.root.query<{release_id: string}>(`insert into hdk_releases
    (version, released_at, audience) values ('4.8.1', current_date, 'clients') returning release_id`);
  const id = release.rows[0]!.release_id;
  await pools.root.query("insert into hdk_release_translations (release_id, locale, title, intro) values ($1, 'ru', 'Оформление заказа', '')", [id]);
  const item = await pools.root.query("insert into hdk_release_items (release_id, kind, position) values ($1,'new',1) returning item_id", [id]);
  await pools.root.query("insert into hdk_release_item_translations (item_id, locale, text) values ($1, 'ru', 'Выберите склад')", [item.rows[0].item_id]);
  await pools.root.query('insert into hdk_release_subscriptions (user_id) values ($1)', [f.aUser.userId]);
  return { f, id, product: staffCtx(await staffWithRole('product')) };
}

test('MET1: готовность выпуска без подстановки русского перевода', async () => {
  const { product, f, id } = await releaseFixture();
  const report = await releaseReview(product, {});
  const row = report.items.find((r) => r.id === id)!;
  expect(row.languages.ru.ready).toBe(true);
  expect(row.languages.uz).toMatchObject({ ready: false, missing: 1 });
  await expect(releaseReview(staffCtx(f.l1), {})).rejects.toMatchObject({ code: 'forbidden' });
});

test('только редактор выпускает проверенную ревизию, повтор публикации не дублирует письма', async () => {
  const { f, id, product } = await releaseFixture();
  const input = { releaseId: id, revision: 1 };
  await expect(publishRelease(staffCtx(f.l1), input)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(publishRelease(product, { ...input, revision: 9 })).rejects.toMatchObject({ code: 'conflict' });
  const results = await Promise.all([publishRelease(product, input), publishRelease(product, input)]);
  expect(results.map((r) => r.published).sort()).toEqual([false, true]);
  expect((await pools.root.query('select status from hdk_releases where release_id=$1', [id])).rows).toEqual([{status:'published'}]);
  const current = await withActor(SYSTEM, (tx) => tx.execute<{version: string}>(sql`select app.kb_current_product_version() as version`));
  expect(current.rows[0]?.version).toBe('4.8.1');
  expect((await pools.root.query("select recipient_user_id from hdn_outbox where template='release_published'")).rows).toEqual([{ recipient_user_id: f.aUser.userId }]);
  const mail = { userId: f.aUser.userId, template: 'release_published', payload: { releaseId: id } };
  expect(await releaseMailAccess(mail)).toBe(true);
  await pools.root.query('delete from hdk_release_subscriptions where user_id=$1', [f.aUser.userId]);
  expect(await releaseMailAccess(mail)).toBe(false);
});

test('релиз обновляет идею, уведомляет проголосовавшего и помечает статьи затронутого экрана', async () => {
  const { f, id, product } = await releaseFixture();
  const staff = await readerStaff();
  const a = await article(staff, { title: 'Проверка заказов', space: 'clients', audience: 'clients' });
  await pools.root.query("insert into hdr_product_modules (code, name) values ('release-module', '{\"ru\":\"Заказы\"}')");
  await pools.root.query("insert into hdk_context_links(article_id,module_code,position) values ($1,'release-module',0)", [a.articleId]);
  const idea = await addIdea(f.orgB.orgId, f.bUser, 'in_development');
  await pools.root.query('insert into hdi_votes (org_id,idea_id,user_id) values ($1,$2,$3)', [f.orgA.orgId,idea.ideaId,f.aUser.userId]);
  await pools.root.query("update hdk_release_items set idea_id=$1,module_id=(select module_id from hdr_product_modules where code='release-module') where release_id=$2", [idea.ideaId,id]);
  await publishRelease(product, {releaseId:id, revision:1});
  expect((await pools.root.query('select status,released_in from hdi_ideas where idea_id=$1',[idea.ideaId])).rows).toEqual([{status:'released',released_in:'4.8.1'}]);
  expect((await pools.root.query("select 1 from hdn_outbox where template='idea_status' and recipient_user_id=$1", [f.aUser.userId])).rowCount).toBe(1);
  await processReleaseReviews(SYSTEM, id);
  expect((await pools.root.query('select needs_review_reason from hdk_articles where article_id=$1',[a.articleId])).rows).toEqual([{needs_review_reason:'release'}]);
  expect((await pools.root.query('select 1 from hdk_release_review_queue where release_id=$1', [id])).rowCount).toBe(0);
  const evidence=await releaseEvidence(staffCtx(f.adminStaff),{id});
  expect(evidence.impact?.map(row=>row.before)).toEqual([true,false]);
  expect(evidence.checks.map(row=>row.locale).sort()).toEqual(['ru','uz']);
  expect(evidence.checks.every(row=>!row.late&&row.verdict==='pending')).toBe(true);
});

test('служебный релиз не создаёт клиентских писем', async () => {
  const { id, product } = await releaseFixture();
  await pools.root.query("update hdk_releases set audience='internal' where release_id=$1", [id]);
  await publishRelease(product, {releaseId:id, revision:1});
  expect((await pools.root.query("select 1 from hdn_outbox where template='release_published'")).rowCount).toBe(0);
});

test('служебный выпуск с клиентской идеей остаётся черновиком и сохраняет прежний статус идеи', async () => {
  const { f, id, product } = await releaseFixture();
  const idea = await addIdea(f.orgB.orgId, f.bUser, 'in_development');
  await pools.root.query("update hdk_releases set audience='internal' where release_id=$1", [id]);
  await pools.root.query('update hdk_release_items set idea_id=$2 where release_id=$1', [id, idea.ideaId]);
  await expect(publishRelease(product, {releaseId:id, revision:1})).rejects.toMatchObject({code:'release_audience_conflict'});
  expect((await pools.root.query('select status from hdk_releases where release_id=$1', [id])).rows[0].status).toBe('draft');
  expect((await pools.root.query('select released_in from hdi_ideas where idea_id=$1', [idea.ideaId])).rows[0].released_in).toBeNull();
  expect((await pools.root.query("select 1 from hdn_outbox where template in ('release_published','idea_status')")).rowCount).toBe(0);
});

test('пункт с меткой вместо формулировки не публикуется: релиз остаётся черновиком (решение 0254)', async () => {
  const { id, product } = await releaseFixture();
  await pools.root.query(`update hdk_release_item_translations set text = $1 where item_id in (select item_id from hdk_release_items where release_id = $2)`,
    [`Добавлено: ${RELEASE_SUBJECT_MARK}`, id]);
  await expect(publishRelease(product, { releaseId: id, revision: 1 })).rejects.toMatchObject({ code: 'not_ready' });
  expect((await pools.root.query('select status from hdk_releases where release_id=$1', [id])).rows[0].status).toBe('draft');
  expect((await pools.root.query("select 1 from hdn_outbox where template = 'release_published'")).rowCount).toBe(0);
});

test('KB-52: после публикации релиза его открытые известные проблемы предлагается закрыть, чужие и закрытые нет', async () => {
  // Веха CA, поток А (решение 0311): экран публикации (ReleasePublication) показывает номера из problemsToReview.
  const { f, id, product } = await releaseFixture();
  const problem = async (title: string, status?: string) => {
    const row = (await pools.root.query(`insert into hdp_problems (internal_title) values ($1) returning problem_id, number`, [title])).rows[0] as { problem_id: string; number: number };
    if (status) await pools.root.query(`update hdp_problems set status = $2 where problem_id = $1`, [row.problem_id, status]);
    return { problem_id: row.problem_id, number: Number(row.number) };
  };
  const open = await problem('Склад не выбирается');
  const closed = await problem('Уже закрыта', 'closed');
  const foreign = await problem('Из другого релиза');
  const item = async (releaseId: string, problemId: string, position: number) => {
    const row = await pools.root.query("insert into hdk_release_items (release_id, kind, position, known_problem_id) values ($1, 'fixed', $2, $3) returning item_id", [releaseId, position, problemId]);
    await pools.root.query("insert into hdk_release_item_translations (item_id, locale, text) values ($1, 'ru', 'Исправлено')", [row.rows[0].item_id]);
  };
  await item(id, open.problem_id, 2);
  await item(id, closed.problem_id, 3);
  // Одна проблема в двух пунктах релиза предлагается один раз.
  await item(id, open.problem_id, 4);
  const other = (await pools.root.query<{ release_id: string }>(`insert into hdk_releases (version, released_at, audience) values ('4.8.0', current_date, 'clients') returning release_id`)).rows[0]!.release_id;
  await item(other, foreign.problem_id, 1);
  await pools.root.query(`update hdk_releases set status = 'published' where release_id = $1`, [other]);

  // До публикации предлагать нечего.
  expect(await problemsToReview(product, id)).toEqual([]);
  await publishRelease(product, { releaseId: id, revision: 1 });
  expect(await problemsToReview(product, id)).toEqual([open.number]);
  expect(await problemsToReview(product, other)).toEqual([foreign.number]);
  // Закрыли предложенную: больше не предлагается.
  await pools.root.query(`update hdp_problems set status = 'closed' where problem_id = $1`, [open.problem_id]);
  expect(await problemsToReview(product, id)).toEqual([]);
  // Только роль product; идентификатор проверяется схемой.
  await expect(problemsToReview(staffCtx(f.l1), id)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(problemsToReview(product, 'не-идентификатор')).rejects.toMatchObject({ code: 'invalid_input' });
});
