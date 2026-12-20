import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';

test.use({storageState:storageStateOf('admin')});

test('MET1. От строки глоссария до перепроверки изменённого термина',async({page})=>{
  const id=randomUUID();
  const name=page.viewportSize()?.width===360?'Создать заказ':page.viewportSize()?.width===1100?'Статус заказа':'Заказ покупателя';
  await dbRows(`insert into hdk_glossary_terms(term_id,terms) values($1,$2::jsonb)`,
    [id,JSON.stringify({ru:name,uz:'Xaridor buyurtmasi',en:'Customer order'})]);
  const root='/agent/metrics/documents?tab=inventory';
  const area=page.locator('[data-inventory]');
  const width=async()=>expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  try {
    for(const lang of ['en','uz','ru']){
      await page.goto('/'+lang+root);
      await expect(area.locator('[data-kind="glossary"]')).toBeVisible();
      await expect(area.getByRole('alert')).toHaveCount(0);
      await width();
    }
    const capture=async(name:string)=>{
      if(!process.env.MET1_SCREENSHOTS)return;
      await page.screenshot({path:`${process.env.MET1_SCREENSHOTS}/inv-${name}-${page.viewportSize()?.width}.png`});
    };
    await capture('types');
    await area.locator('[data-kind="glossary"] a').first().click();
    const row=area.locator(`article[data-material="${id}"]`);
    await expect(row).toBeVisible();
    await row.locator('summary').first().press('Enter');
    const fields=row.locator('select[name=checks]');
    await expect(fields).toHaveCount(3);
    for(let i=0;i<3;i++)await fields.nth(i).selectOption(i===1?'critical':'passed');
    await width();
    await row.getByRole('button',{name:'Сохранить'}).click();
    await expect(row.locator('[data-verdict]')).toHaveAttribute('data-verdict','critical');
    await area.locator('[data-filter="critical"]').click();
    await expect(row).toBeVisible();
    await expect(area.locator('[aria-current="page"][data-filter="critical"]')).toBeVisible();
    // Другие браузерные проекты могут одновременно проверять свои термины.
    const percent = async (key: 'invChecked' | 'invReady') => {
      const bar = area.locator('[data-inventory-stat="' + key + '"] progress');
      await expect(bar).toBeVisible();
      await expect(bar).toHaveAttribute('max', '100');
      await expect(bar).toHaveAttribute('value', /\d/);
      return bar.evaluate((el: HTMLProgressElement) => el.value);
    };
    const coverage = await percent('invChecked');
    const ready = await percent('invReady');
    expect(coverage).toBeGreaterThan(ready);
    await area.locator('h2').evaluate(el=>el.closest('div')?.scrollIntoView({block:'start',behavior:'instant'}));
    await capture('detail');
    await dbRows("update hdk_glossary_terms set terms=terms-'en' where term_id=$1",[id]);
    await page.reload();
    await expect(area.locator('[data-filter="unreviewed"]')).toBeVisible();
    await expect(row).toHaveCount(0);
    await area.locator('[data-filter="unreviewed"]').click();
    await expect(row.locator('[data-verdict]')).toHaveAttribute('data-verdict','unreviewed');
    await row.locator('[data-history] summary').click();
    await expect(row.locator('[data-history]')).toContainText('Прежняя редакция');
    await width();
    expect(errors).toEqual([]);
  } finally {
    await dbRows('delete from hdk_glossary_terms where term_id=$1',[id]);
  }
});

test('MET1. Из отдельного списка открывается только выбранное изображение',async({page})=>{
  const id=randomUUID();
  const other=randomUUID();
  await dbRows(`insert into hdk_media (media_id,space_id,storage_key,file_name,mime,size,scan_status)
    select m,space_id,'files/kb/media/'||m,'sample.png','image/png',10,'pending'
    from hdk_spaces cross join unnest($1::uuid[]) m where code='clients'`,[[id,other]]);
  try {
    await page.goto('/ru/agent/metrics/documents?tab=inventory&kind=images');
    const area=page.locator('[data-inventory]');
    await area.getByText(/Без доступной публикации/).click();
    await expect(area.getByText(/не входят в расчёт готовности/)).toBeVisible();
    await expect(area.locator(`article[data-material="${id}"]`)).toHaveCount(0);
    // Изображения предыдущих проверок могут вытеснить нужное со страницы. Идём по ссылкам списка до своего файла.
    const image = area.locator(`a[href*="${id}"]`).first();
    const pages = area.getByRole('navigation', { name: 'Без доступной публикации' });
    const next = pages.getByRole('link', { name: 'Дальше' });
    for (let n = 2; !(await image.count()) && await next.count(); n++) {
      await next.click();
      await expect(pages).toContainText(`${n} / `);
    }
    await expect(image).toBeVisible();
    await image.click();
    await expect(page.locator(`[data-media="${id}"]`)).toBeVisible();
    await expect(page.locator('[data-media]')).toHaveCount(1);
    await page.locator('form a[href$="/agent/kb/media"]').click();
    await expect(page.locator(`[data-media="${other}"]`)).toBeVisible();
  } finally {
    await dbRows('delete from hdk_media where media_id=any($1::uuid[])',[[id,other]]);
  }
});
