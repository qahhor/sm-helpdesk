import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { dbRows, dbTransaction } from './helpers/db';
import { kbArticle, kbSection } from './helpers/kb-reader';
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

test('MET1 P1. От решения к повтору и подтверждению темы', async ({page})=>{
  const ticket=randomUUID();
  const next=randomUUID();
  const moduleId=randomUUID();
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  await dbTransaction(async query=>{
    await query('set local session_replication_role = replica');
    await query(`insert into hdr_product_modules(module_id,code,name) values ($1,$2,'{"ru":"Доставка"}')`,[moduleId,'test'+moduleId.slice(0,7)]);
    await query(`with org as (insert into hdu_organizations(name,server_id,external_company_id)
      select 'MET1',server_id,$1 from hdu_servers where code='mock' returning org_id),
    usr as (insert into auth."user"(name,email,"emailVerified") values ('MET1',$2,true) returning id),
    m as (insert into hdu_memberships(org_id,user_id,role,source) select org_id,id,'client_user','smartup' from org,usr returning *)
    insert into hdt_tickets (ticket_id,org_id,author_id,type,impact,priority,title,description,locale,source,module_id,created_on)
    select id,org_id,user_id,'question','minor','p3','MET1','MET1','ru','portal',$5,now()-age from m
      cross join (values ($3::uuid,interval '15 days'),($4::uuid,interval '10 days')) t(id,age)`,
      [moduleId,ticket+'@users.invalid',ticket,next,moduleId]);
    await query(`insert into hdt_ticket_events(ticket_id,org_id,kind,actor_type,payload,created_on)
      select ticket_id,org_id,'status','staff','{"to":"resolved","resolution":"solved"}',now()-interval '12 days'
      from hdt_tickets where ticket_id=$1`,[ticket]);
  });
  const numbers=await dbRows<{number:string}>('select number from hdt_tickets where ticket_id=$1',[ticket]);
  expect(numbers).toHaveLength(1);
  await page.goto('/ru/agent/metrics?repeats=on&topic='+moduleId+'#repeats');
  const area=page.locator('[data-review-repeats]');
  await expect(area.locator('select[name="verdict"]')).toBeVisible();
  await area.locator('select[name="verdict"]').selectOption('same');
  await area.getByRole('button',{name:'Сохранить'}).click();
  await expect(area).toContainText('1 / 1 · Новых обращений 1');
  await page.reload();
  await expect(area.locator('select[name="verdict"]')).toHaveValue('same');
  await screenshot(page,'p1-repeat','#repeats');
  if(process.env.MET1_SCREENSHOTS){
    await page.goto('/ru/agent/metrics');
    await expect(page.locator('[data-review-repeats]')).toBeVisible();
    await page.screenshot({path:`${process.env.MET1_SCREENSHOTS}/p1-dashboard-${page.viewportSize()?.width}.png`});
  }
  expect(errors).toEqual([]);
});

test('MET1 P1. С клавиатуры доступен список регламентов и локальный прогон поиска',async({page})=>{
  await page.goto('/ru/agent/metrics/documents?tab=review');
  const toggle=page.locator('[data-workspace] summary').filter({hasText:'Языки и процессы'});
  await expect(toggle).toBeVisible();
  await toggle.press('Enter');
  const internal=page.locator('summary').filter({hasText:'internal'}).first();
  await expect(internal).toBeVisible();
  await internal.press('Enter');
  await expect(page.locator('input[name="process"]:visible')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await page.goto('/ru/agent/metrics/documents?tab=rules');
  await expect(page.getByText('Уникальные сочетания')).toBeVisible();
  await page.goto('/ru/agent/metrics/knowledge');
  const section=page.locator('[data-eval]');
  await section.locator('summary').click();
  await section.locator('input[type="file"]').setInputFiles({name:'search.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({locales:[{locale:'ru',total:10,hits:7}],falseShow:{total:4,shown:1}}))});
  await expect(section.getByRole('status')).toContainText('7 / 10');
  await expect(section.getByRole('status')).toContainText('1 / 4');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('MET1 P1. Три языка, дополнительные материалы и импорт эталона',async ({page})=>{
  const suffix=randomUUID().slice(0,7);
  const section=await kbSection('help',{ru:'Доставка '+suffix});
  const article=await kbArticle({title:'Как изменить адрес доставки',section,type:'instruction',productVersion:'5.12',
    blocks:[
      {type:'heading',attrs:{id:randomUUID(),level:2},content:[{type:'text',text:'GET /delivery'}]},
      {type:'codeBlock',attrs:{id:randomUUID(),language:'json',title:'200 application/json'},content:[{type:'text',text:'{"count":"wrong-article"}'}]},
    ]});
  for(const language of ['ru','uz','en']) {
    await page.goto(`/${language}/agent/metrics/documents?tab=review`);
    await expect(page.locator('[data-workspace] dl')).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    if(language==='ru') await screenshot(page,'p1-documents','[data-workspace] > div');
  }
  await page.goto('/ru/agent/metrics/documents?tab=inventory');
  await expect(page.locator('[data-inventory]')).toContainText('Глоссарий');
  await expect(page.locator('[data-inventory] [role=alert]')).toHaveCount(0);
  await page.goto('/ru/agent/metrics/api?tab=review');
  const area=page.locator('[data-workspace]');
  const form=area.locator('form:has(input[name="file"])');
  const upload=area.locator('details:has(input[name="file"])');
  await expect(upload.locator('summary')).toBeVisible();
  if(await upload.getAttribute('open')===null)await upload.locator('summary').click();
  await expect(form).toBeVisible();
  await form.locator('[name="service"]').fill('Delivery '+suffix);
  await form.locator('[name="expected"]').fill('2');
  await form.locator('[name="space"]').selectOption({label:'help'});
  const entity={type:'object',required:['count'],properties:{count:{type:'integer'}}};
  const response={description:'OK',content:{'application/json':{schema:entity,example:{count:2}}}};
  const spec={openapi:'3.1.0',info:{version:'5.12'},security:[],paths:{'/delivery':{
    get:{summary:'Получить',responses:{200:response,404:{description:'Not found'}}},
    post:{summary:'Добавить',requestBody:{content:{'application/json':{schema:entity,example:{count:'wrong-contract'}}}},
      responses:{201:response,400:{description:'Bad request'}}},
  }}};
  const fixture={name:'test.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(spec))};
  await form.locator('[name="file"]').setInputFiles(fixture);
  await form.locator('[name="confirmed"]').check();
  await form.getByRole('button',{name:'Сохранить'}).click();
  await expect(area).toContainText('Delivery '+suffix);
  const activeLanguage=area.getByRole('link',{name:'RU',exact:true});
  await expect(activeLanguage).toHaveAttribute('aria-current','page');
  await expect(activeLanguage).toHaveCSS('font-weight','600');
  await expect(area).toContainText('GET /delivery');
  await expect(area).toContainText('POST /delivery');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await expect(area.locator('[data-auto-state="invalid"]')).toHaveCount(1);
  await area.locator('[data-auto-filter="invalid"]').click();
  await expect(area.locator('[data-auto-state]')).toHaveCount(1);
  const issue=area.locator('[data-auto-state="invalid"]');
  await issue.locator('summary').first().press('Enter');
  await expect(issue).toContainText('$.count');
  await expect(issue).toContainText('integer');
  await expect(area).not.toContainText('wrong-contract');
  await screenshot(page,'api-checks','[data-api-checks]');
  await expect(issue).toContainText('string');
  await area.locator('[data-auto-filter="all"]').click();
  await expect(area.locator('[data-auto-state]')).toHaveCount(2);
  await screenshot(page,'p1-api','[data-workspace]');
  await area.locator('summary').filter({hasText:'GET /delivery'}).click();
  await expect(area.locator('select[name="checks"]:visible')).toHaveCount(7);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  const operation=area.locator('form:has(input[value="GET /delivery"])');
  await operation.locator('[name="number"]').fill(String(article.number));
  await operation.locator('[name="section"]').fill('Доставка');
  await operation.getByRole('button',{name:'Сохранить'}).click();
  await expect(operation.getByRole('status')).toContainText('Сохранено');
  const verify=area.locator('[data-api-articles]');
  await verify.locator('summary').first().click();
  await verify.locator('[name="source"]').setInputFiles(fixture);
  await verify.locator('button[type="submit"]').click();
  await expect(verify).toContainText('$.count');
  await expect(verify).not.toContainText('wrong-article');
  await screenshot(page,'api-publication','[data-api-articles]');
  await verify.locator('[name="source"]').setInputFiles({...fixture,buffer:Buffer.from('{}')});
  await verify.locator('button[type="submit"]').click();
  await expect(verify.getByRole('alert')).toBeVisible();
  const href=new URL(page.url());
  for (const lang of ['uz','en']) {
    await page.goto('/'+lang+'/agent/metrics/api'+href.search);
    await expect(area.locator('[data-auto-state]')).toHaveCount(2);
    await expect(area).not.toContainText('metrics.p1.');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  }
});
