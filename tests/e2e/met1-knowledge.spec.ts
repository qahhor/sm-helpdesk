import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { dbTransaction } from './helpers/db';
import { kbArticle, kbSection } from './helpers/kb-reader';
import { keysReady } from './helpers/agent-workplace';
import { storageStateOf } from './helpers/staff';

test.use({ storageState: storageStateOf('admin') });

async function screenshot(page: Page, name: string, selector: string) {
  if (!process.env.MET1_SCREENSHOTS) return;
  const section=page.locator(selector).first();
  await expect(section).toBeVisible();
  const viewport=page.viewportSize()!;
  const height=await section.evaluate(element=>element.getBoundingClientRect().height);
  try {
    await page.setViewportSize({...viewport,height:Math.max(viewport.height,Math.ceil(height)+200)});
    await section.evaluate(element=>element.scrollIntoView({block:'center',behavior:'instant'}));
    await section.screenshot({path:`${process.env.MET1_SCREENSHOTS}/${name}-${viewport.width}.png`});
  } finally {
    await page.setViewportSize(viewport);
  }
}

test('MET1. От сравнения статей к подтверждённым повторам и темам для редактора',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{
    // Это сообщение тестового окружения, отключившего фоновую регистрацию для изоляции сценариев.
    if(m.text()==='Service Worker registration blocked by Playwright')return;
    if(m.type()==='error'||m.type()==='warning')errors.push(m.text());
  });
  const moduleId=randomUUID(), prefix=randomUUID(), gap=randomUUID();
  const section=await kbSection('help',{ru:'Продажи '+prefix.slice(0,6)});
  const article=await kbArticle({section,title:'Как изменить адрес доставки в заказе',type:'instruction'});
  await dbTransaction(async query=>{
    await query('set local session_replication_role = replica');
    await query(`insert into hdr_product_modules(module_id,code,name) values($1,$2,'{"ru":"Заказы и доставка"}')`,
      [moduleId,'m'+prefix.slice(0,7)]);
    await query(`insert into hdk_gaps(gap_id,module_id,topic,topic_key,source,locale,count,last_seen_on)
      values ($1,$2,'Как перенести заказ на другой день',$3,'search','ru',18,now())`,[gap,moduleId,prefix]);
    await query(`with org as (insert into hdu_organizations(name,server_id,external_company_id)
      select 'MET1',server_id,$1 from hdu_servers where code='mock' returning org_id),
      usr as (insert into auth."user"(id,name,email,"emailVerified")
        select uuidv7(),'MET1',$1||'-'||i||'@users.invalid',true from generate_series(1,24) i returning id),
      members as (insert into hdu_memberships(org_id,user_id,role,source)
        select org_id,id,'client_user','smartup' from usr,org returning org_id,user_id)
      insert into hdt_tickets(org_id,author_id,type,impact,priority,title,description,locale,source,module_id,created_on)
        select org_id,user_id,'question','minor','p3','MET1','MET1','ru','portal',$2,now()-interval '15 days' from members`,[prefix,moduleId]);
    await query(`insert into hdt_ticket_events(ticket_id,org_id,kind,actor_type,payload,created_on)
      select ticket_id,org_id,'status','staff','{"to":"resolved","resolution":"solved"}',now()-interval '12 days'
      from hdt_tickets where module_id=$1`,[moduleId]);
    await query(`insert into hdk_deflection_events(org_id,user_id,session_id,query_hash,ticket_id,outcome,shown_article_ids,opened_article_ids,created_on)
      select org_id,author_id,uuidv7(),repeat('f',64),ticket_id,'ticket_created',array[$2::uuid],array[$2::uuid],now()-interval '16 days'
      from hdt_tickets where module_id=$1 order by number limit 12`,[moduleId,article.articleId]);
    // Старше двух суток подсказки читает ночной свод. Строим его по тем же событиям.
    await query(`insert into hdk_article_metrics_daily(article_id,day,shown,helped,tickets_after,answers)
      select $1::uuid,(created_on at time zone 'UTC')::date,count(*),0,count(*),0 from hdk_deflection_events
      where $1::uuid=any(opened_article_ids) group by (created_on at time zone 'UTC')::date`,[article.articleId]);
    await query(`insert into hdk_article_views(article_id,locale,zone,day,count)
      select article_id,'ru','cabinet',day,shown from hdk_article_metrics_daily where article_id=$1`,[article.articleId]);
    await query(`with origins as (select *,row_number() over(order by number) n from hdt_tickets where module_id=$1),
      following as (insert into hdt_tickets(org_id,author_id,type,impact,priority,title,description,locale,source,module_id,created_on)
        select org_id,author_id,type,impact,priority,title,description,locale,source,module_id,now()-interval '10 days'
        from origins where n in (1,2,13,14,15,16) returning ticket_id,author_id)
      insert into hdt_repeat_reviews(ticket_id,next_id,reviewer_id,verdict,basis,expires_on)
        select o.ticket_id,f.ticket_id,o.author_id,'same','author',now()+interval '70 days'
        from origins o join following f using(author_id)`,[moduleId]);
  });
  const fit=async()=>{
    await expect(page.locator('nextjs-portal [data-nextjs-dialog-overlay]')).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  };
  const path='/agent/metrics/knowledge';
  await page.goto('/ru'+path);
  await page.locator('[data-knowledge-tab="impact"]').click();
  await expect(page).toHaveURL(/tab=impact/);
  expect(await page.title()).toBeTruthy();
  const report=page.locator('[data-knowledge-impact]');
  await report.locator('select[name="module"]').selectOption(moduleId);
  await report.locator('[data-apply]').click();
  await expect(page).toHaveURL(new RegExp(moduleId));
  await expect(report.locator('[data-comparison]')).toContainText('16,7');
  await fit();
  await screenshot(page,'knowledge-impact','[data-knowledge-impact]');
  await keysReady(page);
  const drillDown = report.locator('[data-open-article]').first();
  await drillDown.scrollIntoViewIfNeeded();
  await drillDown.focus();
  await expect(drillDown).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#kb-detail$/);
  const detail=page.locator('[data-knowledge-detail]');
  await expect(detail).toContainText('Как изменить адрес');
  await expect(detail.locator('[data-comparison]')).toContainText('16,7');
  await expect(detail.locator('[data-after-reading]')).toHaveText('12');
  await detail.locator('[data-outcome="repeat"]').click();
  await expect(detail.locator('[data-origin]')).toHaveCount(2);
  await fit();
  await screenshot(page,'knowledge-article','[data-knowledge-detail]');
  await page.locator('[data-knowledge-tab="gaps"]').click();
  await expect(report.locator('[data-open-gap]')).toContainText('Заказы и доставка');
  await expect(page.locator('[data-topic-link]').first()).toContainText('Как перенести заказ');
  await fit();
  await screenshot(page,'knowledge-gaps','[data-knowledge-impact]');
  await report.locator('[data-open-gap]').click();
  await expect(detail.locator('[data-origin]')).toHaveCount(10);
  await detail.locator('[data-next]').click();
  await expect(detail.locator('[data-origin]')).toHaveCount(2);
  await page.locator('[data-topic-link]').first().click();
  await expect(page.locator('[data-gap="'+gap+'"]')).toBeVisible();
  for(const lang of ['uz','en','ru']){
    await page.goto('/'+lang+path+'?tab=impact&module='+moduleId);
    await expect(report.locator('[data-open-article]')).toContainText('Как изменить адрес');
    await report.locator('[data-channel="staff"]').click();
    await expect(report.locator('[data-empty-articles]')).toBeVisible();
    await fit();
  }
  expect(errors).toEqual([]);
});
