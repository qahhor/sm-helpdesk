import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { dbRows } from './helpers/db';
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

test('MET1. Изменения API, затронутая статья и выбор для черновика',async({page})=>{
  const suffix=randomUUID().slice(0,6),service='Orders '+suffix;
  const section=await kbSection('help',{ru:'Заказы '+suffix});
  const article=await kbArticle({title:'Как создать заказ',section,type:'instruction',productVersion:'5.12'});
  const [release]=await dbRows<{id:string}>(`insert into hdk_releases(version,released_at,audience)
    select '5.14.'||i,current_date,'clients' from generate_series(1,9999) i
    where not exists(select from hdk_releases r where r.version='5.14.'||i) limit 1 returning release_id id`);
  const path='/ru/agent/metrics/api';
  const area=page.locator('[data-workspace]');
  const upload=async(next:boolean)=>{
    await page.goto(path+'?tab=review');
    const details=area.locator('details:has(input[name="file"])');
    await expect(details).toBeVisible();
    if(await details.getAttribute('open')===null)await details.locator('summary').click();
    await details.locator('[name="space"]').selectOption({label:'help'});
    await details.locator('[name="service"]').fill(service);
    await details.locator('[name="expected"]').fill('3');
    const schema={type:'object',properties:{quantity:{type:next?'integer':'number'}},required:next?['quantity']:[]};
    const responses={204:{description:'OK'}};
    const spec={openapi:'3.1.0',info:{version:next?'5.14':'5.13'},paths:{
      '/orders':{post:{responses,requestBody:{content:{'application/json':{schema}}}}},
      '/orders/{id}':{get:{responses,summary:next?'Найти заказ':'Заказ'}},
      [next?'/orders/export':'/orders/archive']:{get:{responses}},
    }};
    await details.locator('[name="file"]').setInputFiles({name:'api.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(spec))});
    await details.locator('[name="confirmed"]').check();
    await details.getByRole('button',{name:'Сохранить'}).click();
    await expect(area.locator('h3').filter({hasText:service}).first()).toContainText(spec.info.version);
    return new URL(page.url()).searchParams.get('catalog')!;
  };
  const base=await upload(false);
  await area.locator('summary').filter({hasText:'POST /orders'}).click();
  const op=area.locator('form:has(input[value="POST /orders"])');
  await op.locator('[name="number"]').fill(String(article.number));
  await op.locator('[name="section"]').fill('Создание заказа');
  await op.getByRole('button',{name:'Сохранить'}).click();
  await expect(op.getByRole('status')).toContainText('Сохранено');
  const target=await upload(true);
  await area.locator('[data-compare]').click();
  const panel=page.locator('[data-api-diff]');
  await expect(panel.locator('select[name="base"]')).toHaveValue(base);
  await expect(panel.locator('[data-diff-row]')).toHaveCount(4);
  const row=panel.locator('[data-diff-row]').filter({hasText:'POST /orders'});
  await row.locator('summary').press('Enter');
  await expect(row).toContainText('$.quantity');
  await expect(row.getByRole('link',{name:/Создание заказа/})).toBeVisible();
  await screenshot(page,'diff','[data-api-diff]');
  await panel.locator('[data-filter="removed"]').click();
  await expect(panel.locator('[data-diff-row]')).toHaveCount(1);
  await expect(panel.locator('[data-diff-row]')).toContainText('GET /orders/archive');
  await panel.locator('[data-filter="articles"]').click();
  await expect(panel.locator('[data-diff-row]')).toHaveCount(1);
  await row.locator('summary').press('Enter');
  await row.locator('[data-method]').first().click();
  await expect(area.locator('form:has(input[value="POST /orders"])')).toBeVisible();
  const url=`/agent/metrics/api?tab=compare&catalog=${target}&base=${base}&release=${release!.id}`;
  for(const language of ['uz','en','ru']){
    await page.goto('/'+language+url);
    await expect(panel.locator('[data-filter="breaking"]')).toContainText('2');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  }
  await panel.locator('[data-pair] button').click();
  await expect(panel.locator('[data-pair]')).toContainText('Выбрано');
  await panel.locator('[data-draft]').click();
  const risk=page.locator('[data-draft-risks]');
  await expect(risk).toContainText(service);
  await screenshot(page,'diff-release','[data-draft-risks]');
  await page.goto('/ru/agent/releases?edit='+release!.id);
  await expect(risk).toContainText(service);
  await risk.getByRole('link',{name:/Orders/}).click();
  await panel.locator('[data-pair] button').click();
  await expect(panel.locator('[data-pair] button')).toHaveText('Добавить к релизу');
  await panel.locator('[name="catalog"]').selectOption(base);
  await expect(panel.locator('select[name="base"]')).toHaveValue('');
  await panel.locator('select[name="base"]').selectOption(target);
  await panel.getByRole('button',{name:'Сравнить версии'}).click();
  await expect(panel.locator('#changes h3').first()).toContainText('5.14 → 5.13');
  await expect(panel.locator('[data-filter="breaking"]')).toContainText('1');
  await expect(panel.locator('[data-pair] button')).toHaveText('Добавить к релизу');
});
