import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { storageStateOf } from './helpers/staff';

// Рабочее место открыто только сотрудникам: тесты оболочки идут от имени вошедшего сотрудника.
test.use({ storageState: storageStateOf('care') });

const HEADER_COLOR = 'rgb(7, 32, 48)';
const GROUPS = /^(Работа|Знания|Клиенты|Аналитика|Настройки)$/;

test('1280: тёмная панель 52 px, четыре группы, справа поиск и шестерёнка настроек (решение 0299)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/ru/agent');
  const bar = page.getByRole('banner');
  expect((await bar.boundingBox())?.height).toBe(52);
  await expect(bar).toHaveCSS('background-color', HEADER_COLOR);
  await expect(bar.getByRole('button', { name: GROUPS })).toHaveText(['Работа', 'Знания', 'Клиенты', 'Аналитика']);
  await expect(bar.getByRole('button', { name: 'Поиск и команды' })).toBeVisible();
  // care: настройки только "Каналы" (группы проектов в Telegram).
  await expect(bar.getByRole('link', { name: 'Настройки' })).toHaveAttribute('href', '/ru/agent/settings/channels?tab=groups');
});

test('текущая группа отмечена aria-current и полосой, текущий раздел в мегаменю aria-current="page"', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/ru/agent/solutions');
  const nav = page.getByRole('navigation', { name: 'Разделы' });
  const knowledge = nav.getByRole('button', { name: 'Знания' });
  await expect(knowledge).toHaveAttribute('aria-current', 'true');
  await expect(nav.getByRole('button', { name: 'Работа' })).not.toHaveAttribute('aria-current');
  // Отметка не только цветом: полоса под кнопкой.
  expect(await knowledge.evaluate((node) => getComputedStyle(node, '::after').height)).toBe('2px');
  await knowledge.click();
  const menu = page.getByRole('menu', { name: 'Знания' });
  // Решения не пункт меню: они вкладка базы знаний, отмечен пункт "База знаний".
  await expect(menu.getByRole('menuitem', { name: 'Решения' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'База знаний' })).toHaveAttribute('aria-current', 'page');
  // Мегаменю: колонки с заголовками на фоне панели.
  await expect(menu.getByRole('group')).toHaveCount(2);
  await expect(menu).toHaveCSS('background-color', HEADER_COLOR);
  await page.keyboard.press('Escape');
  await expect(knowledge).toBeFocused();
  await expect(page.getByRole('navigation', { name: 'Статьи и решения' }).getByRole('link', { name: 'Решения' })).toHaveAttribute('aria-current', 'page');
});

test('значок поиска открывает палитру команд с разделами меню', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/ru/agent');
  await expect(page.locator('html[data-hotkeys="ready"]')).toBeAttached();
  await page.getByRole('banner').getByRole('button', { name: 'Поиск и команды' }).click();
  const palette = page.getByRole('dialog', { name: 'Палитра команд' });
  await expect(palette).toBeVisible();
  await palette.getByRole('combobox').fill('Звонки');
  await expect(palette.getByRole('option', { name: /Звонки/ })).toBeVisible();
  await palette.getByRole('combobox').fill('Решения');
  await palette.getByRole('combobox').press('Enter');
  await expect(page).toHaveURL(/\/ru\/agent\/solutions$/);
});

test('шестерёнка отмечена в разделе настроек', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/ru/agent/settings/channels');
  await expect(page.getByRole('banner').getByRole('link', { name: 'Настройки' })).toHaveAttribute('aria-current', 'page');
  // Имя точное: иначе подходит и левая колонка "Разделы настроек", где текущий подраздел отмечен по праву.
  await expect(page.getByRole('navigation', { name: 'Разделы', exact: true }).locator('[aria-current]')).toHaveCount(0);
});

test('панель тёмная и в тёмной теме', async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: 'hub_theme', value: 'dark', url: baseURL }]);
  await page.goto('/ru/agent');
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.getByRole('banner')).toHaveCSS('background-color', HEADER_COLOR);
});

test('1200 и уже: группы свёрнуты в кнопку "Разделы"', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto('/ru/agent');
  await expect(page.getByRole('button', { name: 'Работа' })).toBeHidden();
  await page.getByRole('button', { name: 'Разделы' }).click();
  await expect(page.getByRole('menu')).toContainText('Работа');
  await expect(page.getByRole('menu')).toContainText('Аналитика');
  // От 1024 px поиск и настройки значками в панели, в меню их нет.
  await expect(page.getByRole('menuitem', { name: 'Настройки' })).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  // Открытое меню скрывает остальную страницу от программ чтения с экрана: значок проверяется после закрытия.
  await expect(page.getByRole('banner').getByRole('link', { name: 'Настройки' })).toBeVisible();
});

test('ниже 1024: поиск и настройки в меню "Разделы", значков в панели нет', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.goto('/ru/agent');
  const bar = page.getByRole('banner');
  await expect(bar.getByRole('button', { name: 'Поиск и команды' })).toBeHidden();
  await expect(bar.getByRole('link', { name: 'Настройки' })).toBeHidden();
  await page.getByRole('button', { name: 'Разделы' }).click();
  await expect(page.getByRole('menuitem', { name: 'Настройки' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Поиск и команды' }).click();
  await expect(page.getByRole('dialog', { name: 'Палитра команд' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Палитра команд' }).getByRole('combobox')).toBeFocused();
});

test('1201: группы видны, кнопки "Разделы" нет', async ({ page }) => {
  await page.setViewportSize({ width: 1201, height: 800 });
  await page.goto('/ru/agent');
  await expect(page.getByRole('button', { name: 'Работа' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Разделы' })).toBeHidden();
});

test('группа открывает своё меню', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/ru/agent');
  await page.getByRole('button', { name: 'Знания' }).click();
  await expect(page.getByRole('menu', { name: 'Знания' })).toBeVisible();
});

test('код меню разделов не загрузился: рабочее место на месте, второе нажатие открывает меню', async ({ page }) => {
  // Проверка W15, I2 (решение 0228). Меню разделов подгружается по первому обращению к кнопке. Отказ загрузки (вышла
  // новая сборка, оборвалась сеть) ронял весь макет рабочего места на экран ошибки, и повторное нажатие не помогало.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/ru/agent');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const heading = await page.getByRole('heading', { level: 1 }).innerText();
  await page.waitForLoadState('networkidle');
  // Всё, что страница запросит из скриптов после этого, это подгружаемый код: он не приходит.
  let refused = 0;
  await page.route('**/_next/static/**/*.js', (route) => {
    refused += 1;
    return route.abort();
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => void errors.push(String(error)));
  const knowledge = page.getByRole('navigation', { name: 'Разделы' }).getByRole('button', { name: 'Знания' });
  await knowledge.click();
  await expect(page.getByRole('navigation', { name: 'Разделы' }).getByRole('status')).toContainText('Меню не загрузилось');
  expect(refused).toBeGreaterThan(0);
  // Страница и панель те же: экрана ошибки нет, кнопки на месте.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(knowledge).toBeVisible();
  expect(errors).toEqual([]);
  // Сеть вернулась: то же нажатие открывает меню без перезагрузки страницы.
  await page.unroute('**/_next/static/**/*.js');
  await knowledge.click();
  await expect(page.getByRole('menu', { name: 'Знания' })).toBeVisible();
  // Открытое меню скрывает остальную страницу от программ экранного доступа: сообщение ищется по тексту.
  await expect(page.getByText('Меню не загрузилось')).toHaveCount(0);
});

test('меню разделов с клавиатуры: Enter открывает и ставит фокус на первый пункт, Escape возвращает его на кнопку', async ({ page }) => {
  // Проверка W15, M2 (решение 0228).
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/ru/agent');
  const nav = page.getByRole('navigation', { name: 'Разделы' });
  const knowledge = nav.getByRole('button', { name: 'Знания' });
  // Первое открытие, код меню ещё не загружен: фокус с кнопки не теряется.
  await knowledge.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: 'Знания' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(knowledge).toBeFocused();
  // Соседняя группа стрелкой вниз, как у меню: первый пункт в фокусе.
  await page.keyboard.press('Tab');
  const clients = nav.getByRole('button', { name: 'Клиенты' });
  await expect(clients).toBeFocused();
  await page.keyboard.press('ArrowDown');
  const second = page.getByRole('menu', { name: 'Клиенты' });
  await expect(second).toBeVisible();
  await expect(second.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(clients).toBeFocused();
});

test('стрелка вниз открывает меню разделов и до первого нажатия', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/ru/agent');
  const work = page.getByRole('navigation', { name: 'Разделы' }).getByRole('button', { name: 'Работа' });
  await work.focus();
  await page.keyboard.press('ArrowDown');
  const menu = page.getByRole('menu', { name: 'Работа' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
});

test('ниже 1024: упрощённый вид', async ({ page }) => {
  await page.setViewportSize({ width: 1023, height: 800 });
  await page.goto('/ru/agent');
  await expect(page.locator('[data-layout="compact"]')).toHaveCount(1);
  await page.setViewportSize({ width: 1024, height: 800 });
  await expect(page.locator('[data-layout="compact"]')).toHaveCount(0);
});

test('длинные узбекские названия групп не ломают панель на 1280', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/uz/agent');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect((await page.getByRole('banner').boundingBox())?.height).toBe(52);
});

test('страница рабочего места: заголовок, путь и текст 14 px (UX-S-07)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/ru/agent');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Рабочее место');
  await expect(page.getByRole('navigation', { name: 'Путь' })).toContainText('Рабочее место');
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('main') as Element).fontSize)).toBe('14px');
});

test('доступность рабочего места', async ({ page }) => {
  await page.goto('/ru/agent');
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? '')).map((v) => v.id)).toEqual([]);
});

// Телефон 360 px (волна 5, задача 1): верхняя панель и страницы рабочего места не прокручиваются вбок.
// Проверяются и сама панель (её правый край в окне), и страница целиком, в трёх языках. Ширина сравнивается с
// заданной шириной экрана, а не с innerWidth: на телефоне окно раздвигается под слишком широкую страницу.
test('360: панель и страницы рабочего места помещаются в окно без прокрутки вбок', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'ширина телефона');
  const paths = ['/ru/agent', '/ru/agent/queues', '/ru/agent/notifications', '/ru/agent/account', '/uz/agent', '/en/agent/queues'];
  const width = page.viewportSize()?.width ?? 360;
  for (const path of paths) {
    await page.goto(path);
    const bar = page.getByRole('banner');
    await expect(bar).toBeVisible();
    const sizes = await page.evaluate(() => {
      const header = document.querySelector('header') as HTMLElement;
      return {
        page: document.documentElement.scrollWidth,
        barRight: Math.max(...[...header.querySelectorAll('*')].map((node) => node.getBoundingClientRect().right)),
      };
    });
    expect(sizes.page, `${path}: ширина страницы`).toBeLessThanOrEqual(width);
    expect(sizes.barRight, `${path}: правый край панели`).toBeLessThanOrEqual(width);
    // Пункты панели на месте: разделы, язык, тема, уведомления и меню пользователя.
    await expect(bar.getByRole('button', { name: /Разделы|Bõlimlar|Sections/ })).toBeVisible();
  }
});
