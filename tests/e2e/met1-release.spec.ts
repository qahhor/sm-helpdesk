import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { dbRows, dbTransaction } from './helpers/db';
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

test('MET1. От готовности черновика к обращениям по модулю и неполному окну',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{
    // Это сообщение тестового окружения, отключившего фоновую регистрацию для изоляции сценариев.
    if(m.text()==='Service Worker registration blocked by Playwright')return;
    if(m.type()==='error'||m.type()==='warning')errors.push(m.text());
  });
  const draft=randomUUID(),published=randomUUID(),moduleId=randomUUID(),token=randomUUID().slice(0,7);
  const ticket=randomUUID();
  await dbTransaction(async query=>{
    await query('set local session_replication_role = replica');
    await query(`insert into hdr_product_modules(module_id,code,name) values ($1,$2,'{"ru":"Управление заказами"}')`,[moduleId,'mod'+token]);
    await query(`insert into hdk_releases(release_id,version,released_at,status,audience,module_ids)
      select $1,'6.12.'||i,current_date+3,'draft','clients',array[$2::uuid] from generate_series(1,9999) i
      where not exists(select from hdk_releases where version='6.12.'||i) limit 1`,[draft,moduleId]);
    await query(`insert into hdk_releases(release_id,version,released_at,status,audience,module_ids)
      select $1,'6.11.'||i,current_date-12,'published','clients',array[$2::uuid] from generate_series(1,9999) i
      where not exists(select from hdk_releases where version='6.11.'||i) limit 1`,[published,moduleId]);
    await query(`insert into hdk_release_translations(release_id,locale,title,intro)
      values ($1,'ru','Доставка заказов',''),($1,'uz','Yetkaziş','')`,[draft]);
    await query(`with rows as (
      insert into hdk_release_items(release_id,kind,position) values ($1,'new',0),($1,'new',1) returning item_id,position)
      insert into hdk_release_item_translations(item_id,locale,text)
      select item_id,'ru',case when position=0 then 'Выбор склада при оформлении заказа' else 'Изменение адреса доставки' end from rows
      union all select item_id,'uz','Omborni tanlaş' from rows where position=0`,[draft]);
    await query(`with org as (insert into hdu_organizations(name,server_id,external_company_id)
      select 'MET1',server_id,$1 from hdu_servers where code='mock' returning org_id),
      usr as (insert into auth."user"(name,email,"emailVerified") values ('MET1',$2,true) returning id),
      m as (insert into hdu_memberships(org_id,user_id,role,source) select org_id,id,'client_user','smartup' from org,usr returning *)
      insert into hdt_tickets(org_id,author_id,type,impact,priority,title,description,locale,source,module_id,context,created_on)
      select org_id,user_id,'question','minor','p3','MET1','MET1','ru','portal',$3,
        case when n%2=0 then jsonb_build_object('version',r.version) end,
        (r.released_at+n)+time '12:00' from m cross join hdk_releases r
        cross join unnest(array[-7,-6,-3,-2,-2,0,1,1,2,2,2,3,5,6,6,7]) n where r.release_id=$4`,
      [ticket,ticket+'@users.invalid',moduleId,published]);
  });
  const path='/agent/metrics/releases';
  const url=path+'?tab=review&release=';
  const fit=async()=>{
    await expect(page.locator('nextjs-portal [data-nextjs-dialog-overlay]')).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  };
  await page.goto('/ru'+path);
  await page.locator('[data-release-state="draft"]').click();
  await page.locator('[data-p1-review][href*="'+draft+'"]').click();
  await expect(page).toHaveURL(new RegExp(draft));
  expect(await page.title()).toBeTruthy();
  const report=page.locator('[data-release-quality]');
  await expect(report).toContainText('Выбор склада');
  const form=report.locator('form:has(select[name="reason"])').first();
  await form.locator('select').selectOption('required');
  await form.getByRole('button',{name:'Сохранить'}).click();
  await expect(report).toContainText('Нет связи со статьёй');
  await fit();
  await screenshot(page,'release-ready','[data-release-quality]');
  await report.locator('[data-item-filter="pending"]').click();
  await expect(report.locator('[data-release-item]')).toHaveCount(1);
  await page.goto('/ru/agent/releases?edit='+draft);
  await expect(page.locator('[data-release-preview]')).toContainText('1 / 2');
  await page.locator('[data-release-preview] a').first().click();
  await expect(report).toBeVisible();
  const impact=page.locator('[data-release-impact]');
  for(const lang of ['en','uz','ru']){
    await page.goto('/'+lang+url+published);
    await expect(impact.locator('[data-count-change]')).toContainText('+5');
    await expect(impact.locator('[data-activity-day]')).toHaveCount(14);
    const column=impact.locator('[data-activity-day] progress').first();
    await expect(column).toHaveCSS('writing-mode','vertical-lr');
    await expect(column).toHaveCSS('direction','rtl');
    await fit();
  }
  await screenshot(page,'release-impact','[data-release-impact]');
  await keysReady(page);
  const drillDown = impact.locator('[data-module-after]').first();
  await drillDown.scrollIntoViewIfNeeded();
  await drillDown.focus();
  await expect(drillDown).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#impact-list$/);
  await expect(impact.locator('[data-impact-ticket]')).toHaveCount(10);
  await fit();
  await dbRows('update hdk_releases set released_at=current_date where release_id=$1',[published]);
  await page.reload();
  await expect(impact.locator('[data-count-change]')).toHaveCount(0);
  await expect(impact.locator('[data-incomplete]')).toBeVisible();
  const section=await kbSection('help',{ru:'Проверка релиза '+token});
  const article=await kbArticle({title:'Проверка заказа',section,type:'instruction',productVersion:'6.11'});
  await dbRows(`insert into hdk_release_checks(release_id,revision,article_id,locale,due_on,verdict)
    values ($1,1,$2,'ru',now()-interval '1 day','pending'),($1,1,$2,'uz',now()+interval '1 day','pending')`,
    [published,article.articleId]);
  await page.goto('/ru'+url+published);
  const follow=page.locator('[data-release-checks]');
  await expect(follow.locator('form')).toHaveCount(2);
  await follow.locator('nav a[href*="tasks=overdue"]').click();
  await expect(follow.locator('form')).toHaveCount(1);
  await expect(follow).toContainText('Срок нарушен');
  await screenshot(page,'release-follow','[data-release-checks]');
  await fit();
  expect(errors).toEqual([]);
});
