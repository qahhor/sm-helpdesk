import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { layoutShiftTotal, watchLayoutShifts } from './helpers/layout-shift';
import { createClientTicket } from './helpers/tickets';

// Раскладка рабочего места на ширине ноутбука (проверка интерфейса, U1; раздел 8.4 ТЗ): у страницы обращения
// сведения стоят правой колонкой, у очередей список очередей стоит слева, сводка показателей идёт в четыре колонки.
// Раньше классы lg: и sm: не давали CSS, и всё складывалось в одну колонку.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'раскладка ноутбука проверяется на 1280');
});

test.use({ storageState: storageStateOf('admin') });

test('страница обращения: сведения справа от переписки', async ({ page, browser }) => {
  const number = await createClientTicket(browser);
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  const aside = page.getByRole('complementary', { name: 'Сведения об обращении' });
  await expect(aside).toBeVisible();
  const asideBox = (await aside.boundingBox())!;
  const mainBox = (await page.locator('main').boundingBox())!;
  // Колонка сведений занимает правую треть и начинается на высоте переписки, а не под ней.
  expect(asideBox.x).toBeGreaterThan(mainBox.x + mainBox.width / 2);
  expect(asideBox.width).toBeLessThan(mainBox.width / 2);
});

// План TQ1, задачи А и Б (решение 0390): Lighthouse давал странице обращения CLS 0,57. Montserrat приходил после
// первой отрисовки, тема становилась шире, и кнопки шапки перескакивали с правого края на новую строку.
test('страница обращения с длинной темой открывается без сдвигов, кнопки шапки справа от темы', async ({ page, browser }) => {
  const number = await createClientTicket(browser, 'Не печатается накладная после обновления, ошибка в отчёте по складу');
  await page.setViewportSize({ width: 1350, height: 940 });
  await watchLayoutShifts(page);
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  const title = page.getByRole('heading', { level: 1 });
  const take = page.getByRole('button', { name: 'Взять себе' });
  await expect(take).toBeVisible();
  const [total, detail] = await layoutShiftTotal(page);
  expect(total, detail).toBeLessThan(0.05);
  const titleBox = (await title.boundingBox())!;
  const takeBox = (await take.boundingBox())!;
  expect(takeBox.x).toBeGreaterThan(titleBox.x + titleBox.width);
  expect(takeBox.y).toBeLessThan(titleBox.y + titleBox.height);
});

test('очереди: список очередей слева от таблицы', async ({ page }) => {
  await page.goto('/ru/agent/queues');
  // «Вид очереди» переключает вид и не относится к боковому списку.
  const nav = page.getByRole('navigation', { name: 'Очереди', exact: true });
  const search = page.getByRole('search').first();
  await expect(nav).toBeVisible();
  await expect(search).toBeVisible();
  const navBox = (await nav.boundingBox())!;
  const searchBox = (await search.boundingBox())!;
  expect(navBox.x + navBox.width).toBeLessThanOrEqual(searchBox.x);
  expect(Math.abs(navBox.y - searchBox.y)).toBeLessThan(40);
});

test('показатели: обзор из шести чисел в две строки по три рядом с колонкой подразделов', async ({ page }) => {
  // Обзор раздела с левой колонкой (U1-5, решение 0305): шесть главных чисел, на ноутбуке по три в строке.
  await page.goto('/ru/agent/metrics');
  const cells = page.locator('section[aria-labelledby="metrics-overview"] dl > *');
  await expect(cells.first()).toBeVisible();
  const tops = await cells.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
  expect(tops).toHaveLength(6);
  expect(new Set(tops.slice(0, 3)).size).toBe(1);
  expect(new Set(tops.slice(3)).size).toBe(1);
  expect(tops[3]).toBeGreaterThan(tops[0]!);
});

test('карточка организации на 768: страница не прокручивается вбок, все действия участников помещаются внутри карточки', async ({ page }) => {
  // Проверка интерфейса, U9: скрытая подпись столбца действий стояла вне области прокрутки таблицы и растягивала страницу.
  const [org] = await dbRows<{ org_id: string }>(`select org_id from hdu_organizations where name = 'ACME Trade' limit 1`);
  expect(org).toBeTruthy();
  await page.setViewportSize({ width: 768, height: 800 });
  await page.goto(`/ru/agent/organizations/${org!.org_id}?tab=people`);
  await expect(page.getByTestId('org-members')).toBeVisible();
  expect(await page.getByTestId('org-members').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
});

// Проверка интерфейса, второй проход (F2): строка приоритета в настройках сроков шла в пять колонок с 600 px, и в
// поле срока была видна одна цифра, а единица срока (минуты или рабочие дни) не читалась ни на одной ширине.
test('настройки сроков: число и единица срока читаются целиком на 600, 768, 1024 и 1280', async ({ page }) => {
  for (const width of [600, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/ru/agent/settings/sla');
    await expect(page.locator('#res-p1')).toBeVisible();
    const cramped = await page.evaluate(() => {
      const canvas = document.createElement('canvas').getContext('2d')!;
      /** Сколько места остаётся в поле числа после текста: отступы и кнопки числа вычтены. */
      const room = (el: HTMLElement, text: string) => {
        const style = getComputedStyle(el);
        canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const spinner = 24;
        return el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - spinner - canvas.measureText(text).width;
      };
      /** Ширина, которую браузер сам отводит списку под самую длинную подпись и стрелку. */
      const natural = (select: HTMLSelectElement) => {
        const copy = select.cloneNode(true) as HTMLSelectElement;
        copy.style.cssText = 'position:absolute;visibility:hidden;width:max-content;min-width:0;flex:none';
        select.parentElement!.append(copy);
        const width = copy.offsetWidth;
        copy.remove();
        return width;
      };
      const out: string[] = [];
      // Четыре приоритета в одной форме (план UX3, решение 0316): имя поля начинается с приоритета, "p1.kind".
      for (const form of document.querySelectorAll<HTMLFormElement>('section[aria-labelledby="sla-policies"] form')) {
        for (const select of form.querySelectorAll('select'))
          if (select.offsetWidth < natural(select)) out.push(`${select.name}: ${select.offsetWidth} px из ${natural(select)}`);
        // Пять цифр у срока решения (минуты до нескольких недель), три у часов и минут первого ответа.
        for (const input of form.querySelectorAll<HTMLInputElement>('input[type="number"]')) {
          const digits = /\.(hours|minutes)$/.test(input.name) ? '000' : '00000';
          if (room(input, digits) < 0) out.push(`${input.name}: ${digits.length} цифр в ${input.clientWidth} px`);
        }
      }
      return out;
    });
    expect(cramped, `ширина ${width}`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `ширина ${width}`).toBe(true);
  }
});
