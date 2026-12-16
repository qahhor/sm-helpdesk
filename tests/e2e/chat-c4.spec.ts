import { expect, test } from '@playwright/test';
import { dbRows, resetKbAnswerLimit, resetVisitorSessionLimit } from './helpers/db';
import { indexed, kbArticle, kbSection, paragraph } from './helpers/kb-reader';
import { storageStateOf } from './helpers/staff';

// Веха C4, сценарий SC4 (ТЗ 19.12; план C4, задача 12; решение 0269): посетитель сайта открывает чат, указывает имя и
// телефон (проверка "не робот" без ключей выключена), чат-бот отвечает по публичной статье со ссылкой на неё,
// посетитель зовёт сотрудника, обращение появляется в "Неопознанных" с именем и телефоном, сотрудник отвечает в чат
// и отмечает "Это не клиент", разговор у посетителя завершается. Страница открыта напрямую: правило встраивания
// проверяют unit-тест embed-frame и обход CSP.

const letters = () => Array.from({ length: 10 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('');

test('SC4: чат на сайте, ответ по публичной статье, "Нужен сотрудник", "Неопознанные", ответ сотрудника, "не клиент"', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'страница чата одна на всех ширинах');
  test.setTimeout(120_000);
  const topic = letters();
  const visitor = `Посетитель ${topic}`;
  const article = await kbArticle({ title: `Открытая памятка ${topic}`, section: await kbSection('help', { ru: topic }), blocks: [paragraph(`Выберите склад ${topic}.`)] });
  await indexed(article);
  await dbRows("insert into hdc_settings(code,value) values ('kb.answer_enabled','true'::jsonb) on conflict(code) do update set value=excluded.value");
  // Все браузерные тесты идут с одного адреса: пределы вопросов посетителя и начала чата по адресу (kb-answer:ip,
  // visitor-session:ip) к этому тесту выбирают поиск справки и чаты других тестов. Тест проверяет сценарий, не предел.
  await dbRows(`delete from hdc_rate_limits where code like 'kb-answer:ip:%' or code like 'visitor-session:ip:%'`);
  await dbRows(
    `insert into hdh_accounts (kind, name, webhook_key_hash, is_primary) values ('webchat_site', 'Сайт Smartup', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), true)
     on conflict do nothing`,
  );
  await dbRows(`update hdh_accounts set status = 'active' where kind = 'webchat_site' and is_primary`);

  // Посетитель: имя, телефон, вопрос; ответ по публичной статье со ссылкой на неё.
  await page.goto('/ru/embed/site-chat');
  await page.getByLabel('Как к вам обращаться').fill(visitor);
  await page.getByLabel('Телефон').fill('+998 90 765 43 21');
  await resetVisitorSessionLimit();
  await resetKbAnswerLimit();
  await page.getByRole('button', { name: 'Начать чат' }).click();
  await page.getByLabel('Ваш вопрос').fill(topic);
  await page.getByRole('button', { name: 'Отправить' }).click();
  const answer = page.getByTestId('kb-answer');
  await expect(answer).toContainText(`Выберите склад ${topic}.`, { timeout: 40_000 });
  await expect(answer.getByRole('link', { name: article.title })).toBeVisible();

  // Перезагрузка не обрывает чат: токен в sessionStorage вкладки.
  await page.reload();
  await expect(page.getByTestId('kb-answer')).toContainText(`Выберите склад ${topic}.`, { timeout: 20_000 });

  // "Нужен сотрудник": обращение в "Неопознанных".
  await page.getByTestId('site-chat-need-staff').click();
  await expect(page.getByTestId('site-chat-number')).toBeVisible();
  const number = Number(/SUP-(\d+)/.exec((await page.getByTestId('site-chat-number').textContent()) ?? '')?.[1]);
  expect(number).toBeGreaterThan(0);
  const [ticket] = await dbRows<{ source: string; mode: string; visibility: string; service: boolean }>(
    `select source, mode, visibility, org_id = '00000000-0000-7000-8000-000000000001' as service from hdt_tickets where number = $1`,
    [number],
  );
  expect(ticket).toEqual({ source: 'chat', mode: 'live', visibility: 'private', service: true });

  // Сотрудник видит посетителя в "Неопознанных": метка, имя и телефон.
  const staffContext = await browser.newContext({ storageState: storageStateOf('l1') });
  const staff = await staffContext.newPage();
  await staff.goto(`/ru/agent/queues/unidentified?number=${number}`);
  await expect(staff.getByText(`Посетитель: ${visitor}, телефон +998907654321`)).toBeVisible();

  // Ответ сотрудника приходит посетителю без обновления страницы.
  await staff.goto(`/ru/agent/tickets/SUP-${number}`);
  await expect(staff.getByText(topic).first()).toBeVisible();
  await staff.getByLabel('Текст ответа').fill(`Здравствуйте, ${visitor}`);
  await staff.getByRole('button', { name: 'Отправить', exact: true }).click();
  await expect(page.getByText(`Здравствуйте, ${visitor}`)).toBeVisible({ timeout: 15_000 });

  // "Это не клиент": разговор у посетителя завершается.
  await staff.goto(`/ru/agent/queues/unidentified?number=${number}`);
  // Закрытие без письма через вопрос (HDH1, У5): первое нажатие спрашивает, второе подтверждает.
  await staff.getByRole('button', { name: 'Это не клиент' }).click();
  await staff.getByRole('button', { name: 'Это не клиент' }).click();
  await expect(page.getByText('Разговор завершён')).toBeVisible({ timeout: 20_000 });
  await staffContext.close();
});
