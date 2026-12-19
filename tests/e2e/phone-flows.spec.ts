import { expect, type Locator, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { holdScripts } from './helpers/hold-scripts';
import { dbRows, resetKbAnswerLimit, resetVisitorSessionLimit } from './helpers/db';
import { dropKbSections, indexed, kbArticle, type KbSection, kbSection, paragraph, runMark, table } from './helpers/kb-reader';

// Сценарии, которые раньше шли только на ноутбуке, на телефоне 360 px (план EXT1-1, задача 2; EXT1 раздел 4, A-2):
// чат на сайте (SC4 до ответа бота), живой чат клиента в кабинете, чтение справки в кабинете. Только путь до результата:
// полные сценарии остаются в chat-c4, chat-c3 и kb-reading. На каждом шаге страница не шире экрана, а поле ввода и
// главная кнопка видны в окне.

test.beforeEach(({}, info) => {
  test.skip(!['phone', 'iphone'].includes(info.project.name), 'телефон: Chromium 360 px и Safari на iPhone');
});

const letters = () => Array.from({ length: 10 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('');

/**
 * Страница не шире экрана: прокрутки вбок нет. Сравнение с заданной шириной экрана, а не с window.innerWidth: на
 * телефоне окно раздвигается под слишком широкую страницу (как в agent-narrow.spec.ts).
 */
async function noSideScroll(page: Page, where: string): Promise<void> {
  const doc = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(doc, where).toBeLessThanOrEqual(page.viewportSize()!.width);
}

/** Элемент целиком в окне по горизонтали и, после прокрутки к нему, по вертикали. */
async function inWindow(page: Page, target: Locator, where: string): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  const size = page.viewportSize()!;
  expect(box, where).not.toBeNull();
  expect(box!.x, where).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, where).toBeLessThanOrEqual(size.width + 0.5);
  expect(box!.y + box!.height, where).toBeLessThanOrEqual(size.height + 0.5);
}

const sections: KbSection[] = [];
test.afterAll(async () => {
  await dropKbSections(sections);
});

test('чат на сайте на телефоне: начало, ответ бота со ссылкой, поле вопроса и "Нужен сотрудник" в окне', async ({ page }) => {
  test.setTimeout(90_000);
  const topic = letters();
  const section = await kbSection('help', { ru: topic });
  sections.push(section);
  const article = await kbArticle({ title: `Памятка для телефона ${topic}`, section, blocks: [paragraph(`Выберите склад ${topic} и проведите документ.`)] });
  await indexed(article);
  await dbRows("insert into hdc_settings(code,value) values ('kb.answer_enabled','true'::jsonb) on conflict(code) do update set value=excluded.value");
  await dbRows(`insert into hdh_accounts (kind, name, webhook_key_hash) values ('webchat_site', 'Сайт Smartup', encode(sha256(gen_random_uuid()::text::bytea), 'hex')) on conflict do nothing`);
  await dbRows(`update hdh_accounts set status = 'active' where kind = 'webchat_site'`);

  await page.goto('/ru/embed/site-chat');
  await noSideScroll(page, 'форма начала');
  await inWindow(page, page.getByRole('button', { name: 'Начать чат' }), 'кнопка "Начать чат"');
  await page.getByLabel('Как к вам обращаться').fill(`Посетитель ${topic}`);
  await page.getByLabel('Телефон').fill('+998 90 765 43 21');
  await resetVisitorSessionLimit();
  await resetKbAnswerLimit();
  await page.getByRole('button', { name: 'Начать чат' }).click();
  await page.getByLabel('Ваш вопрос').fill(topic);
  await page.getByRole('button', { name: 'Отправить' }).click();
  const answer = page.getByTestId('kb-answer');
  await expect(answer).toContainText(`Выберите склад ${topic}`, { timeout: 40_000 });
  await expect(answer.getByRole('link', { name: article.title })).toBeVisible();
  await noSideScroll(page, 'разговор с ответом');
  await inWindow(page, page.getByLabel('Ваш вопрос'), 'поле вопроса');
  await inWindow(page, page.getByTestId('site-chat-need-staff'), 'кнопка "Нужен сотрудник"');
});

test.describe('клиент', () => {
  test.use({ storageState: CLIENT_STATE });

  test('живой чат в кабинете на телефоне: сообщение в ленте, поле ответа в окне', async ({ page }) => {
    const text = `Не добавляется товар в заказ на телефоне ${runMark()}`;
    await page.goto('/ru/chat');
    // Открытый чат клиента (от прошлого прогона или соседнего теста) сразу открывает его обращение: тогда проверяется
    // только страница чата.
    if (!/\/tickets\/SUP-\d+/.test(page.url())) {
      await noSideScroll(page, 'начало чата');
      await inWindow(page, page.getByLabel('Сообщение'), 'поле сообщения');
      // На медленном телефоне первое сообщение успевают набрать до загрузки скриптов.
      const release = await holdScripts(page);
      try {
        await page.reload({ waitUntil: 'commit' });
        await page.getByLabel('Сообщение').fill(text);
      } finally {
        release();
      }
      const send = page.getByRole('button', { name: 'Отправить' });
      await expect(send).toBeEnabled();
      await expect(page.getByLabel('Сообщение')).toHaveValue(text);
      await send.click();
      await expect(page).toHaveURL(/\/ru\/tickets\/SUP-\d+/);
      await expect(page.getByText(text).first()).toBeVisible();
    }
    await noSideScroll(page, 'страница чата');
    await inWindow(page, page.getByRole('textbox').last(), 'поле ответа');
    await expect(page.locator('[data-nav="bottom"]')).toBeVisible();
    // Открытый чат клиента уводит /ru/chat на обращение в других тестах (csp-all-pages ждёт 200): закрывается здесь же.
    const number = Number(/SUP-(\d+)/.exec(page.url())?.[1]);
    await dbRows(`update hdt_tickets set status = 'closed', closed_on = now(), resolved_on = now() where number = $1 and source = 'chat'`, [number]);
  });

  test('чтение справки в кабинете на телефоне: статья, широкая таблица внутри, оценка в окне', async ({ page }) => {
    const mark = runMark();
    const section = await kbSection('clients', { ru: `Склад ${mark}` });
    sections.push(section);
    const article = await kbArticle({
      title: `Инвентаризация склада ${mark}`,
      section,
      space: 'clients',
      blocks: [
        paragraph(`Проведите инвентаризацию склада ${mark} до закрытия месяца.`),
        table([
          ['Склад', 'Ответственный', 'Срок', 'Документ', 'Комментарий'],
          ['Основной склад дистрибьютора', 'Кладовщик смены', 'До 25 числа', 'Инвентаризационная опись', 'Сверка с учётом'],
        ]),
      ],
    });
    await page.goto(`/ru/help/a/${article.ref}`);
    await expect(page.getByRole('heading', { level: 1, name: article.title })).toBeVisible();
    await noSideScroll(page, 'статья справки в кабинете');
    await inWindow(page, page.getByTestId('article-feedback').getByRole('button').first(), 'оценка статьи');
  });
});
