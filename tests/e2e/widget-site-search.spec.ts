import { expect, test } from '@playwright/test';
import { signInAsCustom, uniqueSub, withOwnAddress } from './helpers/client';
import { dbRows } from './helpers/db';
import { indexed, kbArticle, kbSection, paragraph } from './helpers/kb-reader';
import { storageStateOf } from './helpers/staff';
import { FOREIGN, HOST, HUB } from './helpers/widget';

const letters = () => Array.from({ length: 10 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('');
const configureAnswers = (enabled: boolean) => dbRows("insert into hdc_settings(code,value) values ('kb.answer_enabled',$1::jsonb) on conflict(code) do update set value=excluded.value", [JSON.stringify(enabled)]);

test('виджет сайта: открытый ответ с источником, поиск без модели и вопрос после входа', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await withOwnAddress(page);
  const topic = letters();
  const secret = letters();
  const article = await kbArticle({ title: `Открытая памятка ${topic}`, section: await kbSection('help', { ru: topic }), blocks: [paragraph(`Выберите склад ${topic}.`)] });
  const hidden = await kbArticle({ title: `Правило оператора ${secret}`, space: 'internal', section: await kbSection('internal', { ru: secret }), blocks: [paragraph(`Сверьте внутренний реестр ${secret}.`)] });
  await Promise.all([indexed(article), indexed(hidden)]);
  const [original] = await dbRows<{ value: boolean }>("select value from hdc_settings where code='kb.answer_enabled'");
  try {
    await configureAnswers(true);
    await page.goto(`${HOST}/?site-search=1`);
    const frame = page.frameLocator('iframe[title="Поиск по справке"]');
    const box = frame.getByRole('combobox');
    await box.fill(topic);
    await frame.getByRole('button', { name: 'Найти' }).click();
    const answer = frame.getByTestId('kb-answer');
    await expect(answer).toContainText(`Выберите склад ${topic}.`, { timeout: 40_000 });
    const source = answer.getByRole('link', { name: article.title });
    const opened = page.waitForEvent('popup');
    await source.click();
    const reader = await opened;
    await expect(reader.getByRole('heading', { name: article.title })).toBeVisible();
    await reader.close();
    await configureAnswers(false);
    await box.fill(`памятка ${topic}`);
    await frame.getByRole('button', { name: 'Найти' }).click();
    await expect(frame.getByTestId('kb-search-results')).toHaveAttribute('data-answer', 'missing');
    await expect(frame.getByTestId('kb-search-articles').getByRole('link', { name: new RegExp(article.title) })).toBeVisible();
    const popup = page.waitForEvent('popup');
    await frame.getByRole('link', { name: 'Создать обращение' }).click();
    const ticket = await popup;
    await expect(ticket).toHaveURL(/\/ru\/login\?next=/);
    await signInAsCustom(ticket, { sub: uniqueSub(), name: 'Поиск Сайт', company_id: '501', company_name: 'ACME Trade' }, { startAt: ticket.url() });
    await expect(ticket.getByLabel('Что случилось?')).toHaveValue(`памятка ${topic}`);

    // Настоящая сессия сотрудника на том же адресе портала. Виджет и его API остаются в открытой зоне.
    await configureAnswers(true);
    const staff = await browser.newContext({ storageState: storageStateOf('l2') });
    try {
      const tab = await staff.newPage();
      await tab.goto(`${HUB}/ru/embed/site-search?q=${secret}`);
      const results = tab.getByTestId('kb-search-results');
      await expect(results).toHaveAttribute('data-state', 'done');
      await expect(results).not.toHaveAttribute('data-answer', 'waiting', { timeout: 40_000 });
      await expect(tab.getByText(hidden.title, { exact: true })).toHaveCount(0);
      await expect(results).not.toContainText(`Сверьте внутренний реестр ${secret}.`);
      const response = await staff.request.post(`${HUB}/api/kb/answer?zone=site`, { data: { locale: 'ru', question: secret } });
      expect(response.ok()).toBe(true);
      expect(await response.text()).not.toContain(hidden.title);
    } finally {
      await staff.close();
    }
  } finally {
    if (original) await configureAnswers(original.value);
    else await dbRows("delete from hdc_settings where code='kb.answer_enabled'");
  }
});

test('только настроенный сайт встраивает поиск, серверный ключ Smartup не расширяет этот список', async ({ page, request }) => {
  const [mock] = await dbRows<{ embed_key: string }>("select embed_key from hdu_servers where code='mock'");
  const policy = (await request.get(`/en/embed/site-search?key=${mock!.embed_key}`)).headers()['content-security-policy'];
  expect(policy?.match(/(?:^|;)\s*frame-ancestors ([^;]+)/)?.[1]).toBe(HOST);
  expect((await request.get('/uz/embed/report')).headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  const blocked = page.waitForEvent('console', { predicate: (msg) => /frame-ancestors/i.test(msg.text()) });
  await page.goto(`${FOREIGN}/?site-search=1`);
  await blocked;
  expect(page.frames().some((f) => f.url().includes('/ru/embed/site-search'))).toBe(false);
});
