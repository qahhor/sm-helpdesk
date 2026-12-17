import { expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';

// Задержка отклика (план W10-ux, задача 8; ТЗ UX-C-16 "отклик не дольше 200 мс"; решение 0198). Lighthouse в замере
// загрузки INP не меряет, поэтому здесь браузер сам меряет задержку от ввода до следующей отрисовки (Event Timing API,
// PerformanceObserver типа event) на телефоне с процессором, замедленным в 4 раза через CDP. Предел 200 мс на самое
// долгое событие взаимодействия, медиана трёх попыток. Каждая попытка на свежей загрузке страницы: первое касание
// после загрузки самое дорогое (подгрузка меню, гидратация).

test.use({ storageState: CLIENT_STATE });
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'phone', 'задержка отклика меряется на телефоне, только в Chromium (CDP)');
});

const LIMIT_MS = 200;
const ATTEMPTS = 3;
const CPU_SLOWDOWN = 4;

declare global {
  interface Window {
    __latency?: { name: string; duration: number }[];
  }
}

/** Открывает страницу с замедленным процессором и включает наблюдение за событиями взаимодействия. */
async function openSlowed(page: Page, path: string, ready: (page: Page) => Promise<void>): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });
  await page.goto(path);
  await ready(page);
  await page.evaluate(() => {
    window.__latency = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as PerformanceEventTiming[]) {
        // Только события взаимодействия (касание, нажатие клавиши): по ним браузер считает INP.
        if (entry.interactionId) window.__latency!.push({ name: entry.name, duration: entry.duration });
      }
      // Меньше 16 мс браузер не сообщает: такие события и так быстрые.
    }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
  });
}

/** Самое долгое событие с момента openSlowed. Наблюдатель получает записи после отрисовки: ждём два кадра и паузу. */
async function longestEvent(page: Page): Promise<number> {
  await page.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 300)))),
  );
  const entries = await page.evaluate(() => window.__latency ?? []);
  return Math.max(0, ...entries.map((e) => e.duration));
}

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

/** Три попытки, у каждой свежая страница; печатает замеры, проверяет медиану. */
async function measure(page: Page, label: string, attempt: (page: Page, index: number) => Promise<void>): Promise<void> {
  const samples: number[] = [];
  for (let index = 0; index < ATTEMPTS; index++) {
    await attempt(page, index);
    samples.push(await longestEvent(page));
  }
  const result = median(samples);
  test.info().annotations.push({ type: 'latency', description: `${label}: ${samples.join(', ')} мс, медиана ${result} мс` });
  console.log(`задержка отклика, ${label}: ${samples.join(', ')} мс, медиана ${result} мс`);
  expect(result, `${label}: медиана ${result} мс из ${samples.join(', ')}`).toBeLessThanOrEqual(LIMIT_MS);
}

test('меню пользователя открывается без задержки', async ({ page }) => {
  await measure(page, 'меню пользователя', async (p) => {
    await openSlowed(p, '/ru', (q) => expect(q.locator('button[title="Меню пользователя"]')).toBeVisible());
    await p.locator('button[title="Меню пользователя"]').click();
    await expect(p.getByTestId('user-menu-who')).toBeVisible();
  });
});

test('набор текста в форме обращения', async ({ page }) => {
  // Попытки идут в одном браузере: черновик прошлой попытки подставился бы в поле посреди набора. Каждая попытка
  // начинает с пустой формой, как первый визит.
  await page.addInitScript(() => {
    for (const key of Object.keys(localStorage)) if (key.startsWith('hub:draft:')) localStorage.removeItem(key);
  });
  await measure(page, 'форма обращения', async (p) => {
    await openSlowed(p, '/ru/tickets/new', (q) => expect(q.locator('form[data-ready]').first()).toBeAttached());
    const field = p.getByLabel('Что случилось?');
    // Черновик прошлой попытки восстанавливается, щелчок ставил курсор в его середину (план AU2, И3-5).
    await field.fill('');
    await field.click();
    await field.pressSequentially('Не проводится накладная');
    await expect(field).toHaveValue(/накладная$/);
  });
});

test('раскрытие фильтров списка обращений', async ({ page }) => {
  await measure(page, 'фильтры списка', async (p) => {
    // С поисковым запросом форма фильтров видна и без обращений, остальные фильтры свёрнуты.
    await openSlowed(p, '/ru/tickets?q=zzzz', (q) => expect(q.locator('#filters-open')).toHaveAttribute('aria-expanded', 'false'));
    await p.getByText('Фильтры', { exact: true }).click();
    await expect(p.locator('#filters-open')).toHaveAttribute('aria-expanded', 'true');
  });
});

test('голос за идею на доске', async ({ page }) => {
  const word = `Отклик${Date.now().toString(36)}`;
  const [author] = await dbRows<{ org_id: string; user_id: string; name: string }>(
    `select m.org_id, m.user_id, u.name from hdu_memberships m join auth."user" u on u.id = m.user_id
       join hdu_organizations o on o.org_id = m.org_id where o.name in ('Globex', 'ACME Trade') and m.state = 'active'
      order by (o.name = 'Globex') desc limit 1`,
  );
  const [idea] = await dbRows<{ idea_id: string; number: string }>(
    `insert into hdi_ideas (org_id, author_id, author_name, original_locale, status, published_on) values ($1, $2, $3, 'ru', 'open', now()) returning idea_id, number`,
    [author!.org_id, author!.user_id, author!.name],
  );
  await dbRows(`insert into hdi_idea_translations (idea_id, locale, title, body, source_hash) values ($1, 'ru', $2, $3, repeat('a', 64))`, [
    idea!.idea_id,
    `${word} выгрузка остатков`,
    'Описание идеи для замера отклика',
  ]);
  await measure(page, 'голос за идею', async (p, index) => {
    await openSlowed(p, `/ru/ideas?q=${encodeURIComponent(word)}`, (q) => expect(q.getByTestId('vote-button').first()).toBeVisible());
    const button = p.getByTestId('ideas-board').locator(`[data-idea="${idea!.number}"]`).getByTestId('vote-button');
    // Попытки по очереди ставят и снимают голос.
    const pressed = index % 2 === 0 ? 'true' : 'false';
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', pressed);
  });
});
