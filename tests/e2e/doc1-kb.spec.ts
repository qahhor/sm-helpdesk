import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { dropKbSections, kbArticle, kbSection, paragraph, runMark } from './helpers/kb-reader';

// DOC1 (план docs/archive/plans/DOC1.md, решение 0490) на открытой справке:
// - DOC1-1: код с языком и подписью: шапка "order.json  JSON", кнопка "Скопировать" кладёт код в буфер;
// - DOC1-2: "Назад / Далее" по разделу ведут к соседним статьям в порядке раздела.
// Телефон и ноутбук: на телефоне ссылки встают одна под другой, без горизонтальной прокрутки.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop' && info.project.name !== 'phone', 'проверяется на телефоне и ноутбуке');
});

const code = (text: string) => ({ type: 'codeBlock', attrs: { id: `code${runMark()}`, language: 'json', title: 'order.json' }, content: [{ type: 'text', text }] });

test('код с языком и подписью копируется, "Далее" и "Назад" ведут по разделу', async ({ page, context }, info) => {
  const mark = runMark();
  const section = await kbSection('help', { ru: `Внедрение заказов ${mark}` });
  try {
    const first = await kbArticle({ title: `А: справочники ${mark}`, section });
    const middle = await kbArticle({ title: `Б: первый заказ ${mark}`, section, blocks: [paragraph(`Пример тела запроса ${mark}.`), code(`{"client_id": 7, "mark": "${mark}"}`)] });
    await kbArticle({ title: `В: отгрузка ${mark}`, section });

    await page.goto(`/ru/kb/a/${middle.ref}`);
    const block = page.locator('[data-language="json"]');
    await expect(block).toContainText('order.json');
    await expect(block).toContainText('JSON');
    if (info.project.name === 'desktop') {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await block.getByRole('button', { name: 'Скопировать' }).click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`{"client_id": 7, "mark": "${mark}"}`);
      await expect(block.getByRole('button', { name: 'Скопировано' })).toBeVisible();
    }

    const pager = page.getByRole('navigation', { name: 'Статьи раздела по порядку' });
    await expect(pager.getByTestId('reader-pager-prev')).toContainText(first.title);
    await expect(pager.getByTestId('reader-pager-next')).toContainText(`В: отгрузка ${mark}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const axe = await new AxeBuilder({ page }).include('[data-testid="reader-article"]').analyze();
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);

    await pager.getByTestId('reader-pager-prev').click();
    await expect(page).toHaveURL(`/ru/kb/a/${first.ref}`);
    await expect(page.getByTestId('reader-pager-prev')).toHaveCount(0);
    await page.getByTestId('reader-pager-next').click();
    await expect(page).toHaveURL(`/ru/kb/a/${middle.ref}`);
  } finally {
    await dropKbSections([section]);
  }
});
