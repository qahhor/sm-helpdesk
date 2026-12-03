import { randomInt } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { blockThirdPartyCookies, hostUrl, useMockContextKeys, widgetFrame, widgetPersona } from './helpers/widget';

test.beforeEach(blockThirdPartyCookies);

test('SK6: метка Smartup, подписка и открытие релиза в виджете', async ({ page, request }, info) => {
  test.skip(info.project.name !== 'desktop');
  const version = `98.${randomInt(100, 1000)}.${randomInt(1000, 10000)}`;
  const title = `Обновление торговли ${version}`;
  const [release] = await dbRows<{ release_id: string }>(`with r as (
    insert into hdk_releases (version,released_at,status,audience) values ($1,current_date,'published','public') returning release_id
  ), t as (
    insert into hdk_release_translations (release_id,locale,title,intro) select release_id,'ru',$2,'' from r
  ), i as (
    insert into hdk_release_items (release_id,kind,position) select release_id,'improved',1 from r returning item_id
  ), text as (
    insert into hdk_release_item_translations (item_id,locale,text) select item_id,'ru','Печать нового заказа' from i
  ) select release_id from r`, [version, title]);
  try {
    const url = new URL(hostUrl({ key: await useMockContextKeys(), persona: widgetPersona() }));
    url.searchParams.set('releases', '1');
    await page.goto(url.toString());
    const badge = page.locator('#release-count');
    await expect(badge).toBeVisible();
    const unread = Number(await badge.textContent());
    expect(unread).toBeGreaterThan(0);
    await page.locator('#help').click();
    await page.getByRole('menuitem', { name: 'Что нового' }).click();
    const frame = await widgetFrame(page, '/ru/embed/whats-new');
    await frame.getByRole('button', { name: 'Получать письма о релизах' }).click();
    await expect(frame.getByRole('button', { name: 'Отписаться от писем о релизах' })).toBeVisible();
    await frame.getByRole('button', { name: new RegExp(title.replaceAll('.', '\\.')) }).click();
    await expect(frame.getByRole('heading', { name: title })).toBeVisible();
    await expect(frame.getByText('Печать нового заказа')).toBeVisible();
    await expect(badge).toHaveText(String(unread - 1));
    await frame.getByRole('button', { name: 'Все релизы' }).click();
    await frame.getByRole('button', { name: 'Отписаться от писем о релизах' }).click();
    await expect(frame.getByRole('button', { name: 'Получать письма о релизах' })).toBeVisible();
    for (const path of [`/ru/releases/${version}`, `/ru/help/releases/${version}`]) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.headers()['content-security-policy']).toContain("'nonce-");
    }
  } finally {
    await dbRows('delete from hdk_releases where release_id=$1', [release!.release_id]);
  }
});
