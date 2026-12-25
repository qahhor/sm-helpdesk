import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { pickBeyondFirstPage } from './helpers/srch1-picker';
import { storageStateOf } from './helpers/staff';

// Массовые действия списка статей (веха K2, задача 8; KB-55; ТЗ 18.9 строка 4531; решение 0215): автор отмечает три
// статьи в списке /agent/kb и переносит их в раздел одним действием; итог называет число сделанных и отказы.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке; узкую ширину задаёт тест');
});

const MODULE_CODE = 'e2e-kb-warehouse';
const tag = () => Math.random().toString(36).slice(2, 8);
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/** Новое решение первой линии: только заголовок и модуль. Возвращает номер. */
async function newDraft(browser: Browser, title: string): Promise<number> {
  await dbRows(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Склад (решения)", "uz": "Ombor (yechimlar)", "en": "Warehouse (solutions)"}') on conflict (code) do nothing`, [MODULE_CODE]);
  const context = await browser.newContext({ storageState: storageStateOf('l1') });
  const page = await context.newPage();
  await page.goto('/ru/agent/solutions/new');
  await page.getByLabel('Заголовок').fill(title);
  await page.getByLabel('Модуль').selectOption({ label: 'Склад (решения)' });
  await page.getByRole('button', { name: 'Создать' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  const number = Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
  await context.close();
  return number;
}

test('select three articles and move them to a section', async ({ browser }) => {
  const mark = tag();
  const numbers: number[] = [];
  for (const name of ['Возврат', 'Обмен', 'Списание']) numbers.push(await newDraft(browser, `${name} товара ${mark}`));
  const [space] = await dbRows<{ space_id: string }>(`select space_id from hdk_spaces where code = 'clients'`);
  const [section] = await dbRows<{ section_id: string }>(`insert into hdk_sections (space_id, parent_id, position) values ($1, null, 950) returning section_id`, [space!.space_id]);
  const sectionName = `Склад ${mark}`;
  await dbRows(`insert into hdk_section_translations (section_id, locale, name, slug) values ($1, 'ru', $2, $3)`, [section!.section_id, sectionName, `s-${mark}`]);
  const context = await browser.newContext({ storageState: storageStateOf('l1') });
  const page = await context.newPage();
  const prefix = 's6' + mark;
  const people = await dbRows<{ id: string; name: string }>(`with people as (
      insert into auth."user" (name,email,"emailVerified")
      select 'Владелец ' || $1 || n, $1 || n || '@bulk.invalid', false from generate_series(10,56) n returning id,name
    ), staff as (
      insert into hdu_staff (user_id,role,state)
      select id,'agent_l1',case when right(name,2) = '56' then 'passive' else 'active' end from people
    ) select id,name from people`, [prefix]);
  let tags: { tag_id: string; label: string }[] = [];
  try {
    tags = await dbRows(`insert into hdk_tags (name)
      select jsonb_build_object('ru', 'Метка ' || $1 || n) from generate_series(10,55) n
      returning tag_id, name->>'ru' as label`, [prefix]);
    await page.goto(`/ru/agent/kb?q=${encodeURIComponent(mark)}`);
    const list = page.getByTestId('kb-list');
    await expect(list.locator('tr[data-article]')).toHaveCount(3);
    const bar = page.getByTestId('kb-bulk-bar');
    await expect(bar.getByTestId('kb-bulk-count')).toHaveText('Выбрано: 0');
    await expect(bar).toBeHidden();
    await expect(bar.locator('button[type="submit"]')).toBeDisabled();
    for (const number of numbers) await page.getByRole('checkbox', { name: `Выбрать статью ${number}` }).check();
    await expect(bar.getByTestId('kb-bulk-count')).toHaveText('Выбрано: 3');
    await expect(bar.getByRole('button', { name: 'Применить' })).toBeEnabled();
    await test.step('p089. Смена действия убирает ранее выбранный ID владельца или тега', async () => {
      const action = bar.locator('select[name=action]');
      const owner = bar.locator('select[name=ownerId]');
      const tagField = bar.locator('select[name=tagId]');
      const target = people.find(p => p.name.endsWith('55'))!;
      const inactive = people.find(p => p.name.endsWith('56'))!;
      const label = tags.find(t => t.label.endsWith('55'))!;
      await action.selectOption('owner');
      await pickBeyondFirstPage(owner, target.id, target.name, inactive.name, { keep: true });
      await action.selectOption('tag');
      await expect(owner).toHaveCount(0);
      await pickBeyondFirstPage(tagField, label.tag_id, label.label, 'Метка ' + prefix + '56', { keep: true });
      await action.selectOption('owner');
      await expect(tagField).toHaveCount(0);
      await expect(owner).toHaveValue('');
      await action.selectOption('tag');
      await expect(tagField).toHaveValue('');
      await action.selectOption('move');
      expect(await action.evaluate((select: HTMLSelectElement) => {
        const data = new FormData(select.form!);
        return [data.has('ownerId'), data.has('tagId'), data.getAll('numbers').length];
      })).toEqual([false, false, 3]);
    });
    await bar.getByLabel('Действие').selectOption({ label: 'Перенести' });
    await bar.getByLabel('Пространство').selectOption('clients');
    await bar.getByLabel('Раздел').selectOption({ label: sectionName });
    await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze().then((result) => {
      expect(result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
    });
    await bar.getByRole('button', { name: 'Применить' }).click();
    await expect(page.getByTestId('kb-bulk-bar').getByText('Сделано: 3. Не сделано: 0.')).toBeVisible();
    const placed = await dbRows<{ number: string; section_id: string | null }>(`select number, section_id from hdk_articles where number = any ($1::bigint[]) order by number`, [numbers]);
    expect(placed.map((row) => row.section_id)).toEqual([section!.section_id, section!.section_id, section!.section_id]);
    const [summary] = await dbRows<{ diff: Record<string, unknown> }>(`select diff from hdc_audit_log where action = 'kb.bulk_action' and diff->>'sectionId' = $1`, [section!.section_id]);
    expect(summary?.diff).toMatchObject({ action: 'move', total: 3, done: 3, refused: 0 });
    // Список перечитан: хлебные крошки статей ведут в новый раздел. На телефоне панель не шире экрана.
    await expect(list.locator(`tr[data-article="${numbers[0]}"]`).getByTestId('kb-crumbs')).toContainText(sectionName);
    await page.setViewportSize({ width: 360, height: 800 });
    expect(await fits(page)).toBe(true);
  } finally {
    await context.close();
    await dbRows('delete from hdk_tags where tag_id = any($1)', [tags.map(t => t.tag_id)]);
    await dbRows('delete from auth."user" where id = any($1)', [people.map(p => p.id)]);
    await dbRows(`update hdk_articles set section_id = null where section_id = $1`, [section!.section_id]);
    await dbRows(`delete from hdk_section_translations where section_id = $1`, [section!.section_id]);
    await dbRows(`delete from hdk_sections where section_id = $1`, [section!.section_id]);
  }
});

test('отказ целиком оставляет отметки и действие: раздел удалили, пока список был открыт', async ({ browser }) => {
  const mark = tag();
  const number = await newDraft(browser, `Отметка ${mark}`);
  const [space] = await dbRows<{ space_id: string }>(`select space_id from hdk_spaces where code = 'clients'`);
  const [section] = await dbRows<{ section_id: string }>(`insert into hdk_sections (space_id, parent_id, position) values ($1, null, 951) returning section_id`, [space!.space_id]);
  await dbRows(`insert into hdk_section_translations (section_id, locale, name, slug) values ($1, 'ru', $2, $3)`, [section!.section_id, `Лишний ${mark}`, `x-${mark}`]);
  const context = await browser.newContext({ storageState: storageStateOf('l1') });
  const page = await context.newPage();
  await page.goto(`/ru/agent/kb?q=${encodeURIComponent(mark)}`);
  const box = page.getByRole('checkbox', { name: `Выбрать статью ${number}` });
  await box.check();
  const bar = page.getByTestId('kb-bulk-bar');
  await bar.getByLabel('Пространство').selectOption('clients');
  await bar.getByLabel('Раздел').selectOption({ label: `Лишний ${mark}` });
  await dbRows(`delete from hdk_sections where section_id = $1`, [section!.section_id]);
  await bar.getByRole('button', { name: 'Применить' }).click();
  await expect(bar.getByRole('alert')).toBeVisible();
  await expect(box).toBeChecked();
  await expect(bar.getByTestId('kb-bulk-count')).toHaveText('Выбрано: 1');
  await expect(bar.getByLabel('Пространство')).toHaveValue('clients');
  // Удачное действие снимает отметку.
  await bar.getByLabel('Раздел').selectOption('');
  await bar.getByRole('button', { name: 'Применить' }).click();
  await expect(bar).toContainText('Сделано: 1. Не сделано: 0.');
  await expect(box).not.toBeChecked();
  await context.close();
});
