import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { storageStateOf } from './helpers/staff';
import { groupTab, sideNav } from './helpers/staff-nav';

// Рабочее место открыто только сотрудникам: тесты оболочки идут от имени вошедшего сотрудника.
test.use({ storageState: storageStateOf('care') });

const HEADER_COLOR = 'rgb(7, 32, 48)';
const sections = (page: Page) => page.getByRole('navigation', { name: 'Разделы', exact: true });

test('1280: тёмная панель 52 px, четыре группы ссылками, справа поиск и шестерёнка настроек (решения 0299, 0352)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/ru/agent');
  const bar = page.getByRole('banner');
  expect((await bar.boundingBox())?.height).toBe(52);
  await expect(bar).toHaveCSS('background-color', HEADER_COLOR);
  await expect(sections(page).getByRole('link')).toHaveText(['Работа', 'Знания', 'Клиенты', 'Аналитика']);
  await expect(sections(page).getByRole('link', { name: 'Работа' })).toHaveAttribute('href', '/ru/agent/queues');
  await expect(bar.getByRole('button', { name: 'Поиск и команды' })).toBeVisible();
  // care: настройки только "Каналы" (группы проектов в Telegram).
  await expect(bar.getByRole('link', { name: 'Настройки' })).toHaveAttribute('href', '/ru/agent/settings/channels?tab=groups');
});

test('текущая группа отмечена aria-current и зелёной полосой, текущий пункт в меню группы слева (план U2, шаг U2-3)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/ru/agent/solutions');
  const knowledge = groupTab(page, 'Знания');
  await expect(knowledge).toHaveAttribute('aria-current', 'true');
  await expect(groupTab(page, 'Работа')).not.toHaveAttribute('aria-current');
  // Отметка не только цветом: полоса 3 px под ссылкой, начертание полужирное.
  expect(await knowledge.evaluate((node) => getComputedStyle(node, '::after').height)).toBe('3px');
  expect(await knowledge.evaluate((node) => getComputedStyle(node).fontWeight)).toBe('600');
  // Меню группы: название группы, пункты со значком и подписью, шириной 236 px.
  const menu = sideNav(page);
  await expect(menu.getByRole('heading', { name: 'Знания' })).toBeVisible();
  expect((await menu.boundingBox())?.width).toBe(236);
  // Решения не пункт меню: они вкладка базы знаний, отмечен пункт "База знаний".
  await expect(menu.getByRole('link', { name: 'Решения', exact: true })).toHaveCount(0);
  await expect(menu.getByRole('link', { name: 'База знаний', exact: true })).toHaveAttribute('aria-current', 'page');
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
  await expect(sections(page).locator('[aria-current]')).toHaveCount(0);
  // У настроек своя левая колонка: меню группы там нет.
  await expect(sideNav(page)).toHaveCount(0);
});

test('панель тёмная и в тёмной теме', async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: 'hub_theme', value: 'dark', url: baseURL }]);
  await page.goto('/ru/agent');
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.getByRole('banner')).toHaveCSS('background-color', HEADER_COLOR);
});

test('от 1024 до 1280: группы ссылками, меню группы свёрнуто до значков с подсказкой (решение владельца 12.12.2026)', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.goto('/ru/agent/queues');
  await expect(groupTab(page, 'Работа')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Разделы' })).toBeHidden();
  const menu = sideNav(page);
  // Название группы и подписи пунктов только для программы экранного доступа (размер 1 px).
  expect((await menu.getByRole('heading', { name: 'Работа' }).boundingBox())?.width).toBeLessThanOrEqual(1);
  const queues = menu.getByRole('link', { name: 'Очереди', exact: true });
  await expect(queues).toHaveAttribute('aria-current', 'page');
  await expect(queues).toHaveAttribute('title', 'Очереди');
  // Только значок: подпись читает программа экранного доступа, ширина меню по значку.
  expect((await queues.getByText('Очереди').boundingBox())?.width).toBeLessThanOrEqual(1);
  expect((await menu.boundingBox())?.width).toBeLessThanOrEqual(64);
  // Кнопка внизу разворачивает меню: подписи видны, выбор помнится после перехода.
  await menu.getByRole('button', { name: 'Развернуть меню' }).click();
  await expect(menu.getByRole('button', { name: 'Свернуть меню' })).toHaveAttribute('aria-expanded', 'true');
  expect((await menu.boundingBox())?.width).toBe(236);
  expect((await queues.getByText('Очереди').boundingBox())?.width).toBeGreaterThan(1);
  await page.reload();
  await expect(sideNav(page).getByRole('button', { name: 'Свернуть меню' })).toBeVisible();
  await sideNav(page).getByRole('button', { name: 'Свернуть меню' }).click();
  expect((await sideNav(page).boundingBox())?.width).toBeLessThanOrEqual(64);
  // От 1024 px поиск и настройки значками в панели.
  await expect(page.getByRole('banner').getByRole('link', { name: 'Настройки' })).toBeVisible();
  await expect(page.getByRole('banner').getByRole('button', { name: 'Поиск и команды' })).toBeVisible();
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

test('1024: группы видны, кнопки "Разделы" нет; 1023: наоборот, меню группы нет', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.goto('/ru/agent');
  await expect(groupTab(page, 'Работа')).toBeVisible();
  await expect(sideNav(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Разделы' })).toBeHidden();
  await page.setViewportSize({ width: 1023, height: 800 });
  await expect(groupTab(page, 'Работа')).toBeHidden();
  await expect(sideNav(page)).toBeHidden();
  await expect(page.getByRole('button', { name: 'Разделы' })).toBeVisible();
});

test('группа ведёт на свой первый раздел, меню слева меняется на её пункты', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/ru/agent');
  // Страница вне групп: меню первой группы без отмеченного пункта.
  await expect(sideNav(page).getByRole('heading', { name: 'Работа' })).toBeVisible();
  await expect(sideNav(page).locator('[aria-current]')).toHaveCount(0);
  await groupTab(page, 'Знания').click();
  await expect(page).toHaveURL(/\/ru\/agent\/kb$/);
  await expect(sideNav(page).getByRole('heading', { name: 'Знания' })).toBeVisible();
  await expect(sideNav(page).getByRole('link', { name: 'База знаний', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('код меню "Разделы" не загрузился: рабочее место на месте, второе нажатие открывает меню', async ({ page }) => {
  // Проверка W15, I2 (решение 0228). Меню подгружается по первому обращению к кнопке. Отказ загрузки (вышла новая
  // сборка, оборвалась сеть) ронял весь макет рабочего места на экран ошибки, и повторное нажатие не помогало.
  await page.setViewportSize({ width: 1000, height: 800 });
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
  const button = sections(page).getByRole('button', { name: 'Разделы' });
  await button.click();
  await expect(sections(page).getByRole('status')).toContainText('Меню не загрузилось');
  expect(refused).toBeGreaterThan(0);
  // Страница и панель те же: экрана ошибки нет, кнопка на месте.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(button).toBeVisible();
  expect(errors).toEqual([]);
  // Сеть вернулась: то же нажатие открывает меню без перезагрузки страницы.
  await page.unroute('**/_next/static/**/*.js');
  await button.click();
  await expect(page.getByRole('menu', { name: 'Разделы' })).toBeVisible();
  // Открытое меню скрывает остальную страницу от программ экранного доступа: сообщение ищется по тексту.
  await expect(page.getByText('Меню не загрузилось')).toHaveCount(0);
});

test('меню "Разделы" с клавиатуры: Enter открывает и ставит фокус на первый пункт, Escape возвращает его на кнопку', async ({ page }) => {
  // Проверка W15, M2 (решение 0228).
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.goto('/ru/agent');
  const button = sections(page).getByRole('button', { name: 'Разделы' });
  // Первое открытие, код меню ещё не загружен: фокус с кнопки не теряется.
  await button.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: 'Разделы' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(button).toBeFocused();
});

test('стрелка вниз открывает меню "Разделы" и до первого нажатия', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.goto('/ru/agent');
  const button = sections(page).getByRole('button', { name: 'Разделы' });
  await button.focus();
  await page.keyboard.press('ArrowDown');
  const menu = page.getByRole('menu', { name: 'Разделы' });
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
