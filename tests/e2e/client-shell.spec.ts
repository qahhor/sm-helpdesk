import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { CLIENT_STATE, signInAsCustom, uniqueSub } from './helpers/client';
import { dbRows } from './helpers/db';

// Кабинет открыт только вошедшему клиенту (FR-ID-05): тесты идут от его сохранённой сессии.
test.use({ storageState: CLIENT_STATE });

const PAGES = ['', '/tickets', '/help', '/ideas', '/settings'];

test.describe('телефон 360', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('нижняя панель из четырёх пунктов с областью нажатия не меньше 44 px', async ({ page }) => {
    await page.goto('/ru');
    const links = page.getByRole('navigation', { name: 'Основное меню' }).getByRole('link');
    // "Справка" вместо "Профиля" (план U1, решение 4; решение 0297): профиль в меню под аватаром.
    await expect(links).toHaveText(['Главная', 'Обращения', 'Справка', 'Идеи']);
    const boxes = await links.evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect();
        return { width: r.width, height: r.height };
      }),
    );
    for (const box of boxes) expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  });

  // Проверка интерфейса, второй проход (F11): имя и организация были простым блоком внутри role="menu".
  test('меню пользователя: имя и организация подписывают группу пунктов меню', async ({ page }) => {
    await page.goto('/ru');
    await page.locator('button[title="Меню пользователя"]').click();
    const who = page.getByTestId('user-menu-who');
    await expect(who).toBeVisible();
    const name = await who.locator('span').first().innerText();
    const group = page.getByRole('menu').locator('[role="group"][aria-labelledby]');
    await expect(group).toHaveAccessibleName(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    await expect(group.getByRole('menuitem').first()).toBeVisible();
  });

  test('текущий раздел отмечен не только цветом', async ({ page }) => {
    await page.goto('/ru/ideas');
    const nav = page.getByRole('navigation', { name: 'Основное меню' });
    await expect(nav.locator('[aria-current="page"]')).toHaveText('Идеи');
    await expect(nav.getByRole('link', { name: 'Главная' })).not.toHaveAttribute('aria-current', 'page');
  });

  test('размеры зоны клиента: шапка 52, кнопка не ниже 44, текст 16', async ({ page }) => {
    await page.goto('/ru');
    expect((await page.getByRole('banner').boundingBox())?.height).toBe(52);
    expect(
      (await page.getByRole('button', { name: 'Сообщить о проблеме' }).boundingBox())?.height,
    ).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('main') as Element).fontSize)).toBe('16px');
  });

  for (const locale of ['ru', 'uz', 'en'])
    for (const width of [320, 360])
      test(`нет горизонтальной прокрутки и обрезанных подписей: ${locale}, ${width}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 740 });
        for (const path of PAGES) {
          await page.goto(`/${locale}${path}`);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
          const clipped = await page.evaluate(() =>
            [...document.querySelectorAll('nav a, button, h1, h2')]
              .filter((e) => e.scrollWidth > e.clientWidth)
              .map((e) => e.textContent),
          );
          expect(clipped, `${locale}${path}`).toEqual([]);
        }
      });

  test('на первом экране одна главная кнопка (UX-C-01)', async ({ page }) => {
    await page.goto('/ru');
    expect(await page.locator('[data-variant="primary"]').count()).toBe(1);
  });

  test('на странице один крупный Тез (UX-B-04)', async ({ page }) => {
    for (const path of PAGES) {
      await page.goto(`/ru${path}`);
      expect(await page.locator('[data-tez="main"]').count()).toBeLessThanOrEqual(1);
    }
  });

  test('нижняя панель не закрывает содержимое', async ({ page }) => {
    await page.goto('/ru');
    // Прокрутка может идти плавно: замер, когда страница доехала до низа (в полном прогоне замер посреди прокрутки
    // давал ложное наложение).
    await expect
      .poll(async () => {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        const last = await page.locator('main > :last-child').boundingBox();
        const nav = await page.locator('[data-nav="bottom"]').boundingBox();
        return (last?.y ?? 0) + (last?.height ?? 0) - (nav?.y ?? 0);
      })
      .toBeLessThanOrEqual(0);
  });
});

test.describe('компьютер 1280', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('навигация в тёмной шапке, строки под шапкой и нижней панели нет (план U2, шаг U2-5е)', async ({ page }) => {
    await page.goto('/ru');
    await expect(page.locator('[data-nav="bottom"]')).toBeHidden();
    await expect(page.locator('[data-nav="top"]')).toBeHidden();
    await expect(page.locator('header [data-nav="header"]')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Основное меню' })).toHaveCount(1);
    await expect(page.locator('[data-nav="header"] [aria-current="page"]')).toHaveText('Главная');
  });

  test('переход по разделам', async ({ page }) => {
    await page.goto('/ru');
    await page.getByRole('navigation', { name: 'Основное меню' }).getByRole('link', { name: 'Обращения' }).click();
    await expect(page).toHaveURL(/\/ru\/tickets$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Обращения');
  });
});

test.describe('ноутбук 1024 и планшет 768', () => {
  test('1024: меню в шапке помещается, шапка не прокручивается вбок', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto('/ru/tickets');
    await expect(page.locator('header [data-nav="header"]')).toBeVisible();
    await expect(page.locator('[data-nav="header"] [aria-current="page"]')).toHaveText('Обращения');
    const header = page.locator('header').first();
    expect(await header.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('768: меню строкой под шапкой', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('/ru');
    await expect(page.locator('[data-nav="top"]')).toBeVisible();
    await expect(page.locator('[data-nav="header"]')).toBeHidden();
  });
});

test('с клавиатуры первой доступна ссылка "Перейти к содержимому"', async ({ page }) => {
  await page.goto('/ru');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Перейти к содержимому' })).toBeFocused();
});

test('доступность: нет серьёзных и критичных замечаний axe', async ({ page }) => {
  for (const path of ['/ru', '/uz/tickets', '/en/ideas', '/ru/settings']) {
    await page.goto(path);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(
      violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? '')).map((v) => `${path} ${v.id}`),
    ).toEqual([]);
  }
});

test('доступность в тёмной теме', async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: 'hub_theme', value: 'dark', url: baseURL }]);
  await page.goto('/ru');
  await expect(page.locator('html')).toHaveClass(/dark/);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? '')).map((v) => v.id)).toEqual([]);
});

test('страница идёт с запретом кеширования (угроза T4)', async ({ request }) => {
  expect((await request.get('/ru')).headers()['cache-control']).toContain('no-store');
});

test.describe('меню в кабинете клиента на телефоне', () => {
  test.use({ viewport: { width: 360, height: 740 } });
  test('пункты меню не ниже 44 px и набраны текстом 16 px (ревью I2)', async ({ page }) => {
    await page.goto('/ru');
    await page.getByRole('button', { name: 'Тема' }).click();
    const item = page.getByRole('menuitemradio', { name: 'Тёмная' });
    expect((await item.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect(await item.evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px');
  });
});

// Кабинет клиента U1-2б (план U1, решения 4 и 10; решение 0302).
test.describe('кабинет U1-2б: меню, шапка, главная', () => {
  test('профиль в меню под аватаром: имя, организация, профиль, выход; справки и чата там нет', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/ru');
    await page.locator('button[title="Меню пользователя"]').click();
    // Имя и организация видны и на компьютере, как в меню профиля Smartup Web (снимок 3.11).
    await expect(page.getByTestId('user-menu-who')).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Профиль', exact: true })).toHaveAttribute('href', '/ru/settings');
    await expect(page.getByRole('menuitem', { name: 'Выйти' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Справка', exact: true })).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: 'Чат с поддержкой' })).toHaveCount(0);
  });

  test('чат: значок в шапке (от 600 px) и кнопка на главной ведут на страницу чата', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/ru');
    await expect(page.getByRole('banner').getByRole('link', { name: 'Чат с поддержкой' })).toHaveAttribute('href', '/ru/chat');
    await expect(page.getByRole('main').getByRole('link', { name: 'Чат с поддержкой' })).toHaveAttribute('href', '/ru/chat');
  });

  test('справка, известные проблемы, объявления и идея: блоками главной, а не строкой мелких ссылок', async ({ page }) => {
    await page.goto('/ru');
    const blocks = page.getByTestId('home-blocks');
    for (const [name, href] of [
      ['Справка', '/ru/help'],
      ['Известные проблемы', '/ru/problems'],
      ['Объявления', '/ru/announcements'],
      ['Предложить идею', '/ru/ideas/new'],
    ] as const) {
      const link = blocks.getByRole('link', { name: new RegExp(`^${name}`) });
      await expect(link, name).toHaveAttribute('href', href);
      expect((await link.boundingBox())?.height, name).toBeGreaterThanOrEqual(44);
    }
  });

  test('компьютер 1440: содержимое шире, "Мои обращения" справа от действий', async ({ page }) => {
    // Подсказки первого входа у общего клиента отмечены прочитанными: раскладка меряется без них (тест подсказок
    // идёт своим клиентом, IMP1).
    await dbRows(`update auth."user" set "hintsSeenAt" = coalesce("hintsSeenAt", now()) where name = 'Алишер'`);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/ru');
    // Замер после видимости: сразу после загрузки рамок ещё нет (boundingBox давал null).
    await expect(page.getByLabel('Опишите проблему или вопрос')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Мои обращения' })).toBeVisible();
    const describe = await page.getByLabel('Опишите проблему или вопрос').boundingBox();
    const mine = await page.getByRole('heading', { name: 'Мои обращения' }).boundingBox();
    expect(describe && mine).toBeTruthy();
    // Раньше колонка была около половины экрана (768 px): теперь сетка главной шире 1100 px.
    expect((await page.locator('main > [data-wide]').boundingBox())?.width).toBeGreaterThan(1100);
    expect(mine?.x ?? 0).toBeGreaterThan((describe?.x ?? 0) + (describe?.width ?? 0));
    // Тот же ряд, что поле описания, а не отступ от верха окна: общие объявления других тестов полного прогона
    // стоят над содержимым и сдвигают всю страницу.
    expect(mine?.y ?? 0).toBeLessThan((describe?.y ?? 0) + (describe?.height ?? 0));
  });

  test('телефон 375: главное действие на первом экране, "Мои обращения" сразу за ним', async ({ page }) => {
    // Подсказки первого входа у общего клиента отмечены прочитанными: раскладка меряется без них (тест подсказок
    // идёт своим клиентом, IMP1).
    await dbRows(`update auth."user" set "hintsSeenAt" = coalesce("hintsSeenAt", now()) where name = 'Алишер'`);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/ru');
    await expect(page.getByRole('button', { name: 'Сообщить о проблеме' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Мои обращения' })).toBeVisible();
    const report = await page.getByRole('button', { name: 'Сообщить о проблеме' }).boundingBox();
    const nav = await page.locator('[data-nav="bottom"]').boundingBox();
    expect((report?.y ?? 0) + (report?.height ?? 0)).toBeLessThanOrEqual(nav?.y ?? 0);
    const mine = await page.getByRole('heading', { name: 'Мои обращения' }).boundingBox();
    expect(mine?.y ?? 0).toBeGreaterThan(report?.y ?? 0);
    // Между действием и списком нет подсказок и блоков: только кнопка чата и строка о рабочем времени.
    expect((mine?.y ?? 0) - ((report?.y ?? 0) + (report?.height ?? 0))).toBeLessThan(200);
  });

  test.describe('свой клиент', () => {
    // Без общей сессии: свой клиент входит сам (контекст теста наследует адрес и окно проекта).
    test.use({ storageState: { cookies: [], origins: [] } });

    test('подсказки первого входа: раскрыты при первом показе, потом одной строкой (UX-C-14)', async ({ page, context }) => {
      // Свой клиент: общий клиент набора (персона alisher) параллельные тесты отмечают "Понятно", и подсказки
      // пропадали между перезагрузкой и замером (полный прогон UX7).
      const name = `Клиент подсказок ${Date.now()}`;
      await signInAsCustom(page, { sub: uniqueSub(), name, company_id: '501', company_name: 'ACME Trade' });
      // После входа главная ещё может записать отметку из HintsSeen. Завершаем её
      // до сброса cookie, иначе поздний эффект меняет условия первого показа.
      await page.goto('about:blank');
      await dbRows(`update auth."user" set "hintsSeenAt" = null, "onboardedAt" = coalesce("onboardedAt", now()) where name = $1`, [name]);
      await context.clearCookies({ name: 'hub_hints_folded' });
      await page.goto('/ru');
      const hints = page.getByTestId('home-hints');
      await expect(hints).toHaveAttribute('open', '');
      await expect(hints.getByText('Сообщите о проблеме: опишите, что случилось, и приложите скриншот')).toBeVisible();
      // Отметку устройства ставит страница после первого показа.
      await expect.poll(async () => (await context.cookies()).some((c) => c.name === 'hub_hints_folded')).toBe(true);
      await page.reload();
      await expect(hints).not.toHaveAttribute('open');
      // Одна строка: подпись без переноса (строка текста 16 px высотой меньше 30 px), цель нажатия не ниже 44 px.
      // Замер после видимости: сразу после перезагрузки рамки ещё не было (boundingBox давал null).
      await expect(hints.locator('summary > span')).toBeVisible();
      await expect.poll(async () => (await hints.locator('summary > span').boundingBox())?.height ?? Infinity).toBeLessThan(30);
      await expect.poll(async () => (await hints.locator('summary').boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await hints.locator('summary').click();
      await expect(hints.getByRole('button', { name: 'Понятно' })).toBeVisible();
    });
  });
});

test('меню профиля открывается до скриптов и сохраняет раннее нажатие', async ({ page }) => {
  let resume!: () => void;
  const loading = new Promise<void>((resolve) => { resume = resolve; });
  await page.route('**/_next/static/**/*.js*', async (route) => {
    await loading;
    await route.continue();
  });
  try {
    await page.goto('/ru', { waitUntil: 'commit' });
    const summary = page.locator('summary[title="Меню пользователя"]');
    await summary.click();
    const profile = page.getByRole('link', { name: 'Профиль', exact: true });
    await expect(profile).toBeVisible();
    await expect(profile).toHaveAttribute('href', '/ru/settings');
  } finally {
    resume();
  }
  await expect(page.getByRole('menuitem', { name: 'Профиль', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Выйти' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('button[title="Меню пользователя"]')).toBeFocused();
});
