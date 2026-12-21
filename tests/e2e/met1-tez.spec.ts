import AxeBuilder from '@axe-core/playwright';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { dbTransaction } from './helpers/db';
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

test('MET1. От нагрузки Теза до разбора ответа и очереди передач',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{
    // Это сообщение тестового окружения, отключившего фоновую регистрацию для изоляции сценариев.
    if(m.text()==='Service Worker registration blocked by Playwright')return;
    if(m.type()==='error'||m.type()==='warning')errors.push(m.text());
  });
  const id=randomUUID();
  await dbTransaction(async query=>{
    await query('set local session_replication_role = replica');
    await query(`insert into hdr_product_modules(module_id,code,name) values ($1,$2,'{"ru":"Склад и остатки","uz":"Ombor","en":"Inventory"}')`,[id,'tez'+id.slice(0,7)]);
    await query(`create temporary table tez_cases on commit drop as
      select n,uuidv7() ticket,uuidv7() run,
        case when n between 13 and 18 then 'no_solution' when n between 19 and 21 then 'low_confidence'
          when n=22 then 'staff_replied' when n in (23,24) then 'p1' when n=25 then 'ai_failure'
          when n in (26,27) then 'customer_request' when n=28 then 'not_helped' end reason
      from generate_series(1,50) n`);
    await query(`with org as (insert into hdu_organizations(name,server_id,external_company_id)
      select 'MET1',server_id,$1 from hdu_servers where code='mock' returning org_id),
      usr as (insert into auth."user"(name,email,"emailVerified") values('MET1',$2,true) returning id)
      insert into hdt_tickets(ticket_id,org_id,author_id,module_id,type,impact,priority,title,description,locale,source,status,
        ai_state,ai_handoff_on,ai_handoff_reason,created_on,resolution_type,resolved_on,csat_score)
      select ticket,org_id,id,$3,'question','minor',case when reason='p1' then 'p1' else 'p3' end,'MET1','MET1','ru','portal',
        case when n in (13,28,29,30) then 'in_progress' else 'resolved' end,
        case when n<=12 then 'resolved_by_ai' when reason is not null then 'handed_off' when n<=30 then 'active' else 'none' end,
        case when reason is not null then now()-interval '50 minutes' end,reason,now()-interval '2 hours',
        case when n not in (13,28,29,30) then 'solved' end,
        case when n not in (13,28,29,30) then now()-interval '5 minutes' end,case when n<=8 then 5 when n=9 then 2 end
      from org,usr,tez_cases`,[id,id+'@users.invalid',id]);
    await query(`insert into hdt_ticket_messages(org_id,ticket_id,author_id,author_type,body,created_on)
      select org_id,ticket,author_id,'staff','MET1',now()-interval '50 minutes'+(n%12+i)*interval '1 minute'
      from tez_cases join hdt_tickets on ticket_id=ticket cross join generate_series(1,2) i
      where (n between 14 and 27 or n>30) and (i=1 or n>30 or n%4=0)`);
    await query(`insert into hda_runs(run_id,org_id,ticket_id,purpose,model,outcome,decision,solution_id,flagged_by,flagged_on,flag_reason,review_result)
      select run,org_id,ticket,'first_line','stub-model','ok','answer',uuidv7(),case when n in (2,6,28) then author_id end,
        case when n in (2,6,28) then now() end,case when n in (2,6) then 'wrong_solution' when n=28 then 'should_handoff' end,
        case when n=6 then 'solution_fixed' when n=4 then 'no_change' end
      from tez_cases join hdt_tickets on ticket_id=ticket where n<=11 or n in (28,29)`);
    await query(`insert into hdt_ticket_messages(org_id,ticket_id,author_type,body,ai_payload,created_on)
      select org_id,ticket,'ai','MET1',jsonb_build_object('kind',case when n=30 then 'clarify' else 'answer' end,'runId',run),
        now()-interval '110 minutes' from tez_cases join hdt_tickets on ticket_id=ticket where n<=12 or n between 28 and 30`);
    await query(`insert into hdt_ticket_events(org_id,ticket_id,kind,actor_type,is_internal,payload,created_on)
      select org_id,ticket,'ai_feedback','client',true,jsonb_build_object('choice',case when n=28 then 'not_helped' else 'helped' end),
        now()-interval '90 minutes' from tez_cases join hdt_tickets on ticket_id=ticket where n<=12 or n=28`);
  });
  const path='/agent/metrics/ai';
  const accessible=async()=>{
    const result=await new AxeBuilder({page}).include('[data-tez-report]').analyze();
    expect(result.violations.filter(v=>v.impact==='critical'||v.impact==='serious').map(v=>v.id)).toEqual([]);
  };
  const fit=async()=>{
    await expect(page.locator('nextjs-portal [data-nextjs-dialog-overlay]')).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  };
  await page.goto('/ru'+path);
  await page.locator('[data-tez-tab="tez"]').click();
  await expect(page).toHaveURL(/tab=tez/);
  await expect(page).toHaveTitle(/AI и Тез/);
  const panel=page.locator('[data-tez-report]');
  await panel.locator('select[name="module"]').selectOption(id);
  await panel.locator('[data-apply]').click();
  await expect(page).toHaveURL(new RegExp(id));
  await expect(panel.locator('[data-focus="handled"]').first()).toContainText('30');
  await expect(panel.locator('[data-focus="solved"]').first()).toContainText('40%');
  await fit();
  await expect(panel.locator('[data-tez-controls]')).toContainText('20');
  await expect(panel.locator('[data-tez-difference]')).toHaveText('-34');
  await accessible();
  await screenshot(page,'tez-workload','[data-tez-report]');
  await panel.locator('[data-focus="matched"]').click();
  await expect(panel.locator('[data-tez-case]')).toHaveCount(10);
  await expect(panel.locator('[data-tez-case]').first()).toContainText('В среднем ответов без Теза · 2');
  await page.locator('[data-tez-close]').click();
  await panel.locator('[data-focus="solved"]').first().press('Enter');
  const rows=page.locator('[data-tez-case]');
  await expect(rows).toHaveCount(10);
  await page.locator('[data-tez-next]').click();
  await expect(rows).toHaveCount(2);
  await page.locator('[data-tez-tab="answers"]').click();
  await expect(panel.locator('[data-focus="unlinked"]').first()).toContainText('1');
  await accessible();
  await screenshot(page,'tez-answers','[data-tez-report]');
  await panel.locator('[data-flag="wrong_solution"]').click();
  await expect(rows).toHaveCount(2);
  await fit();
  await page.locator('[data-tez-close]').click();
  await panel.locator('[data-focus="unreviewed"]').first().click();
  await expect(rows).toHaveCount(2);
  await page.locator('[data-tez-tab="handoffs"]').click();
  await expect(panel.locator('[data-reason="no_solution"]')).toContainText('6');
  await accessible();
  await screenshot(page,'tez-handoffs','[data-tez-report]');
  await panel.locator('[data-reason="no_solution"]').click();
  await expect(rows).toHaveCount(6);
  await expect(panel.locator('a[href*="tab=gaps"]')).toHaveAttribute('href',new RegExp('module='+id));
  await screenshot(page,'tez-reason','[data-tez-list]');
  await fit();
  await page.locator('[data-tez-close]').click();
  await panel.locator('[data-focus="waiting"]').first().click();
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({hasText:'Реакция клиента'})).toHaveCount(1);
  await accessible();
  await screenshot(page,'tez-waiting','[data-tez-list]');
  for(const locale of ['en','uz','ru']){
    await page.goto('/'+locale+path+'?tab=handoffs&module='+id);
    await expect(panel.locator('[data-reason="p1"]')).toBeVisible();
    await fit();
    await panel.locator('select[name="language"]').selectOption('en');
    await panel.locator('[data-apply]').click();
    await expect(page.locator('[data-tez-empty]')).toBeVisible();
    await fit();
  }
  expect(errors).toEqual([]);
});

test.describe('Права на подробности',()=>{
  test.use({storageState:storageStateOf('l1')});
  test('Тез. Прямая ссылка не раскрывает номера сотруднику без доступа к срезу',async({page})=>{
    await page.goto('/ru/agent/metrics/ai?tab=answers&focus=flagged');
    await expect(page.locator('h1')).toContainText('AI и Тез');
    await expect(page.locator('[data-block="assistant"]')).toBeVisible();
    await expect(page.locator('[data-tez-report]')).toHaveCount(0);
    await expect(page.locator('[data-tez-tab]')).toHaveCount(0);
    await expect(page.locator('[data-tez-case]')).toHaveCount(0);
  });
});
