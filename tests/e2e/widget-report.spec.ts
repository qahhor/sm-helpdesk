import { expect, test } from '@playwright/test';
import { BUDGET_BYTES, sumScriptBytes } from '../../scripts/checks/budget-rules.mjs';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { blockThirdPartyCookies, HUB, openHost, useMockContextKeys, widgetFrame, widgetPersona } from './helpers/widget';

// Панель "Сообщить" в Smartup Web (план M6, задачи 4 и 5; сценарий S1, FR-WG-01..07, UX-S-09). Страница хозяина:
// демонстрационная страница scripts/mock-smartup-host.mjs (задача 9), токен контекста ложного выпуска (ES256,
// ключи /context-jwks.json).
// Раздел "На что смотреть": пункт 5 (протокол в настоящем браузере), 6 (куки), 7 (текст ошибки только текстом).

test.beforeEach(blockThirdPartyCookies);

let key: string;
test.beforeAll(async () => {
  key = await useMockContextKeys();
});

test('ошибка в Smartup: уведомление, панель с ошибкой, обращение с контекстом без входа и кук', async ({ page, context, browser }, info) => {
  test.skip(info.project.name === 'narrow', 'ширина ноутбука проверяется проектом desktop');
  const xss = '<img src=x onerror="window.__xss=1">javascript:alert(1)';
  await openHost(page, { key, persona: widgetPersona(), hints: { module: 'orders', form: 'order_edit', appVersion: '5.12.0' } });
  await page.evaluate((message) => window.SmartupHub.reportError({ code: 'ORA-20001', message }), xss);
  // Уведомление само панель не открывает (FR-WG-07): фрейма ещё нет.
  await expect.poll(() => page.frames().some((frame) => frame.url().includes('/embed/'))).toBe(false);
  await page.evaluate(() => window.SmartupHub.open({ mode: 'report' }));

  const frame = await widgetFrame(page, '/ru/embed/report');
  await expect(frame.getByRole('heading', { name: 'Сообщить об ошибке' })).toBeVisible();
  // Текст ошибки из подсказки только текстом (пункт 7): разметка видна как есть и не выполнилась.
  await expect(frame.getByTestId('widget-error')).toContainText(`ORA-20001: ${xss}`);
  expect(await frame.evaluate(() => (window as Window & { __xss?: number }).__xss)).toBeUndefined();
  expect(await frame.locator('[data-testid="widget-error"] img').count()).toBe(0);

  await frame.getByLabel('Что вы делали перед ошибкой?').fill('Открыл заказ и нажал "Сохранить"');
  await frame.getByRole('button', { name: 'Отправить обращение' }).click();
  await expect(frame.getByTestId('widget-created')).toContainText(/Обращение SUP-\d+ создано/);
  const number = Number(/SUP-(\d+)/.exec((await frame.getByTestId('widget-created').textContent()) ?? '')?.[1]);
  // Хозяин узнал только номер (решение 8).
  await expect.poll(() => page.evaluate(() => (window as Window & { __created?: number[] }).__created)).toEqual([number]);

  const [row] = await dbRows<{ source: string; context: Record<string, string>; org: string }>(
    `select t.source, t.context, o.name as org from hdt_tickets t join hdu_organizations o on o.org_id = t.org_id where t.number = $1`,
    [number],
  );
  expect(row).toEqual({
    source: 'widget_web',
    org: 'ACME Trade',
    context: { moduleCode: 'orders', screen: 'order_edit', version: '5.12.0', errorCode: 'ORA-20001', errorText: xss, platform: 'web' },
  });
  // Ни одной куки портала: ни у страницы виджета, ни у API (решение 1, пункт 6).
  expect((await context.cookies(HUB)).map((c) => c.name)).toEqual([]);

  // Карточка сотрудника: источник "виджет" и контекст из Smartup, текст ошибки тоже только текстом (пункт 7).
  const staff = await browser.newContext({ storageState: storageStateOf('l1') });
  const agent = await staff.newPage();
  await agent.goto(`/ru/agent/tickets/SUP-${number}`);
  await expect(agent.locator('dt:text-is("Источник") + dd')).toHaveText('виджет');
  await expect(agent.locator('dt:text-is("Текст ошибки") + dd [data-context="errorText"]')).toHaveText(xss);
  expect(await agent.locator('[data-context] img').count()).toBe(0);
  expect(await agent.evaluate(() => (window as Window & { __xss?: number }).__xss)).toBeUndefined();
  await staff.close();
});

test('Esc во фрейме закрывает панель, фокус возвращается на страницу хозяина', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'поведение клавиатуры одно на всех ширинах');
  await openHost(page, { key, persona: widgetPersona() });
  await page.locator('#focus-me').focus();
  await page.evaluate(() => window.SmartupHub.open({ mode: 'report' }));
  const frame = await widgetFrame(page, '/ru/embed/report');
  await expect(frame.getByRole('heading', { name: 'Сообщить об ошибке' })).toBeVisible();
  await frame.getByLabel('Что вы делали перед ошибкой?').press('Escape');
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('focus-me');
});

test('ошибки отправки отчёта видны с клавиатуры, описание остаётся для повтора', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/embed/tickets', async (route) => {
    requests += 1;
    if (requests === 1) await route.fulfill({ status: 503, json: {} });
    else await route.fulfill({ status: 201, json: { number: 1234 } });
  });
  await openHost(page, { key, persona: widgetPersona() });
  await page.evaluate(() => window.SmartupHub.open({ mode: 'report' }));
  const frame = await widgetFrame(page, '/ru/embed/report');
  const description = frame.getByLabel('Что вы делали перед ошибкой?');
  const submit = frame.getByRole('button', { name: 'Отправить обращение' });

  await submit.click();
  await expect(description).toBeFocused();
  await expect(description).toHaveAttribute('aria-invalid', 'true');
  await expect(description).toHaveAccessibleDescription(/Опишите, что вы делали перед ошибкой/);
  const text = 'Открыл заказ и нажал «Сохранить»';
  await description.fill(text);
  await expect(description).not.toHaveAttribute('aria-invalid', 'true');
  await submit.click();
  const summary = frame.getByRole('alert').filter({ hasText: 'Не получилось отправить' });
  await expect(summary).toBeInViewport();
  await expect(summary.locator('..')).toBeFocused();
  await expect(description).toHaveValue(text);
  await submit.click();
  await expect(frame.getByTestId('widget-created')).toContainText('SUP-1234');
  expect(requests).toBe(2);
});

for (const via of ['кнопка', 'вставка', 'перетаскивание']) {
  test(`SRCH1-final: вложение при первом действии (${via}) отправляется один раз и вместе с обращением`, async ({ page }) => {
    const gate = Promise.withResolvers<void>();
    const attachmentId = '00000000-0000-4000-8000-000000000011';
    const posts: string[][] = [];
    const operations: string[] = [];
    await page.route('**/api/embed/tickets', async route => {
      posts.push(route.request().postDataJSON().attachmentIds);
      if (posts.length === 1) return route.abort('internetdisconnected');
      await route.fulfill({ status: 201, json: { number: 1234, nextReply: { at: '2026-11-11T04:00:00Z', late: false } } });
    });
    await page.route('**/api/uploads/*', async route => {
      const operation = new URL(route.request().url()).pathname.split('/').at(-1)!;
      operations.push(operation);
      if (operation === 'test-file') {
        expect(route.request().method()).toBe('PUT');
        expect(route.request().headers().authorization).toBeUndefined();
        return route.fulfill({ status: 200 });
      }
      expect(route.request().headers().authorization).toMatch(/^Bearer /);
      if (operation === 'presign') {
        expect(route.request().postDataJSON().fileName).toBe('test.txt');
        await gate.promise;
        return route.fulfill({ json: { attachmentId, url: HUB + '/api/uploads/test-file', headers: {} } });
      }
      await route.fulfill({ json: { status: 'pending' } });
    });
    await openHost(page, { key, persona: widgetPersona() });
    await page.evaluate(() => window.SmartupHub.open({ mode: 'report' }));
    const frame = await widgetFrame(page, '/ru/embed/report');
    const description = frame.getByLabel('Что вы делали перед ошибкой?');
    const submit = frame.getByRole('button', { name: 'Отправить обращение' });
    await description.fill('Приложил журнал');
    await submit.press('Enter');
    await expect.poll(() => posts).toEqual([[]]);
    await expect(frame.getByRole('status').filter({ hasText: /связи/i })).toBeVisible();
    try {
      const add = frame.getByRole('button', { name: 'Файл или скриншот' });
      if (via === 'кнопка') {
        const chooser = page.waitForEvent('filechooser');
        await add.press('Enter');
        await (await chooser).setFiles({ name: 'test.txt', mimeType: 'text/plain', buffer: Buffer.from('test') });
      } else {
        await (via === 'вставка' ? description : add).evaluate((element, paste) => {
          const files = new DataTransfer();
          files.items.add(new File(['test'], 'test.txt', { type: 'text/plain' }));
          element.dispatchEvent(paste ? new ClipboardEvent('paste', { clipboardData: files, bubbles: true }) : new DragEvent('drop', { dataTransfer: files, bubbles: true }));
        }, via === 'вставка');
      }
      await expect(submit).toBeDisabled();
      await expect.poll(() => operations).toEqual(['presign']);
      await frame.evaluate(() => window.dispatchEvent(new Event('online')));
    } finally {
      gate.resolve();
    }
    await expect(frame.locator('[data-upload="ready"]')).toContainText('test.txt');
    expect(posts).toEqual([[]]);
    await expect(submit).toBeEnabled();
    await submit.press('Enter');
    await expect(frame.getByTestId('widget-created')).toContainText(/SUP-1234.+Ответим до:/);
    expect(posts).toEqual([[], [attachmentId]]);
    expect(operations).toEqual(['presign', 'test-file', 'complete']);
  });
}

test('после подтверждения известной проблемы сеть не повторяет обычное обращение', async ({ page }) => {
  let releaseSuggestion!: () => void;
  const gate = new Promise<void>((resolve) => { releaseSuggestion = resolve; });
  let attempts = 0;
  await page.route('**/api/suggest', async (route) => {
    await gate;
    await route.fulfill({ json: { items: [], knownProblem: { number: 2, status: 'fixing', publicTitle: 'Проверка заказа', publicBody: '', workaround: null } } });
  });
  await page.route('**/api/embed/tickets', async (route) => {
    attempts++;
    await route.abort('internetdisconnected');
  });
  await page.route('**/api/embed/problems/affected', (route) => route.fulfill({ status: 201, json: { number: 1234 } }));
  await openHost(page, { key, persona: widgetPersona() });
  await page.evaluate(() => window.SmartupHub.open({ mode: 'report' }));
  const frame = await widgetFrame(page, '/ru/embed/report');
  await frame.getByLabel('Что вы делали перед ошибкой?').fill('Сохранил заказ');
  await frame.getByRole('button', { name: 'Отправить обращение' }).click();
  try {
    await expect(frame.getByRole('status').filter({ hasText: /связи/i })).toBeVisible();
  } finally {
    releaseSuggestion();
  }
  await frame.getByRole('button', { name: 'Меня это тоже затронуло' }).click();
  await expect(frame.getByTestId('widget-created')).toContainText('SUP-1234');
  const duplicate = page.waitForRequest((r) => r.url().endsWith('/api/embed/tickets') && r.method() === 'POST', { timeout: 1000 }).then(() => true, () => false);
  await frame.evaluate(() => window.dispatchEvent(new Event('online')));
  expect(await duplicate).toBe(false);
  expect(attempts).toBe(1);
});

test('тёмная тема и язык из init (UX-S-09)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'тема одна на всех ширинах');
  await openHost(page, { key, persona: widgetPersona(), theme: 'dark', locale: 'uz' });
  await page.evaluate(() => window.SmartupHub.open());
  const frame = await widgetFrame(page, '/uz/embed/report');
  await expect(frame.getByRole('heading', { name: 'Xato haqida xabar beriş' })).toBeVisible();
  expect(await frame.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(true);
});

test('страница виджета вне фрейма никому не отвечает и не просит токен', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'одна проверка');
  await page.goto(`/ru/embed/report?key=${key}&origin=${encodeURIComponent('http://localhost:3190')}`);
  await expect(page.getByText('Эту страницу можно открыть только из Smartup.')).toBeVisible();
});

test('панель виджета на телефоне загружает не больше 170 КБ скриптов', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'бюджет считается для телефона');
  const pending: Promise<{ url: string; resourceType: string; encodedBytes: number }>[] = [];
  page.on('requestfinished', (request) => {
    // Только скрипты страницы виджета во фрейме: загрузчик и страница хозяина в бюджет портала не входят.
    if (!request.frame().url().includes('/embed/')) return;
    pending.push(request.sizes().then((sizes) => ({ url: request.url(), resourceType: request.resourceType(), encodedBytes: sizes.responseBodySize })));
  });
  await openHost(page, { key, persona: widgetPersona() });
  await page.evaluate(() => window.SmartupHub.open());
  const frame = await widgetFrame(page, '/ru/embed/report');
  await expect(frame.getByRole('heading', { name: 'Сообщить об ошибке' })).toBeVisible();
  await frame.waitForLoadState('networkidle');
  const responses = await Promise.all(pending);
  const total = sumScriptBytes(responses);
  if (total > BUDGET_BYTES)
    for (const r of responses.filter((x) => x.resourceType === 'script').sort((a, b) => b.encodedBytes - a.encodedBytes))
      console.log(`  ${Math.round(r.encodedBytes / 1024)} КБ  ${new URL(r.url).pathname}`);
  console.log(`Скрипты панели виджета: ${Math.round(total / 1024)} КБ из ${Math.round(BUDGET_BYTES / 1024)}`);
  expect(total).toBeGreaterThan(0);
  expect(total).toBeLessThanOrEqual(BUDGET_BYTES);
});

declare global {
  interface Window {
    SmartupHub: { open(opts?: { mode?: string }): void; reportError(error: { code?: string; message?: string }): void };
  }
}
