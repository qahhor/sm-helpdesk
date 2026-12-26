import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { indexed, kbArticle, kbSection } from './helpers/kb-reader';
import { layoutShiftTotal, watchLayoutShifts } from './helpers/layout-shift';

// Выдача открытой справки не прыгает при загрузке Montserrat (план HDK3; полный прогон 26.12.2026: CLS 0,164 при пороге
// 0,1). Причина: заголовок на границе переноса занимал в запасном шрифте одно число строк, а в Montserrat другое, и
// последнее слово перескакивало через всю строку. Решение 0390, дополнение 26.12.2026.

// Заголовки на границе переноса при ширине 412 px, как у телефона в Lighthouse: первая четвёрка расходилась с прежними
// метриками запасного шрифта, вторая расходится и с метриками по весам.
const TITLES = [
  'Как закрыть сверкамарж смены за день',
  'Как закрыть сверкамарж кассы у агента',
  'Где найти сверкамарж остатков за день',
  'Где найти сверкамарж клиента в отчёте',
  'Как закрыть сверкамарж кассы без сети',
  'Как закрыть сверкамарж склада за день',
  'Где найти сверкамарж остатков у агента',
  'Где найти сверкамарж клиента за месяц',
];

test('412: шрифт идёт вместе со стилями, выдача поиска открывается без сдвигов', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'ширину задаёт сам тест');
  test.setTimeout(90_000);
  const section = await kbSection('help', { ru: 'Сверкамарж' });
  for (const title of TITLES) await indexed(await kbArticle({ title, section }));
  const context = await browser.newContext({ viewport: { width: 412, height: 823 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await watchLayoutShifts(page);
  // Медленная сеть: стили идут 900 мс, шрифт 500 мс. Шрифт, который браузер узнаёт только из стилей, опоздал бы к первой
  // отрисовке на 500 мс.
  const late = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  await page.route(/\.css(\?|$)/, async (route) => (await late(900), route.continue()));
  await page.route(/\.woff2(\?|$)/, async (route) => (await late(500), route.continue()));
  await page.goto(`/ru/kb/search?${new URLSearchParams({ q: 'сверкамарж' })}`);
  await expect(page.getByTestId('kb-search-articles').getByRole('listitem')).not.toHaveCount(0);
  const [total, detail] = await layoutShiftTotal(page);
  expect(total, detail).toBeLessThan(0.01);
  // Файл, загруженный заранее, тот же, что в стилях: второй загрузки нет.
  const fonts = await page.evaluate(() => performance.getEntriesByType('resource').filter((e) => e.name.includes('.woff2')).map((e) => [new URL(e.name).pathname.split('/').pop()!.slice(0, 14), (e as PerformanceResourceTiming).initiatorType]));
  expect(fonts.sort()).toEqual([
    ['montserrat-500', 'link'],
    ['montserrat-600', 'link'],
    ['montserrat-700', 'link'],
  ]);
  await context.close();
});

test('ширина запасного шрифта совпадает с Montserrat у каждого веса', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  const texts: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === 'string') {
      if (value.length > 12 && !/[{<]/.test(value)) texts.push(value);
    } else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(JSON.parse(readFileSync('messages/ru.json', 'utf8')));
  await page.goto('/ru/kb');
  const ratios = await page.evaluate(async (list) => {
    const context = document.createElement('canvas').getContext('2d')!;
    const width = async (weight: number, family: string) => {
      const font = `${weight} 100px "${family}"`;
      await document.fonts.load(font, 'Жя a');
      context.font = font;
      return list.reduce((sum, text) => sum + context.measureText(text).width, 0);
    };
    const out: Record<number, number> = {};
    for (const weight of [400, 500, 600, 700]) out[weight] = (await width(weight, 'Montserrat Fallback')) / (await width(weight, 'Montserrat'));
    return out;
  }, texts.slice(0, 2000));
  for (const [weight, ratio] of Object.entries(ratios)) expect(Math.abs(ratio - 1), `вес ${weight}: ${ratio.toFixed(4)}`).toBeLessThan(0.007);
});
