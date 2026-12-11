import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';

// Замер скорости рабочего места (план IMP1, решение 8; П4 решений 0319-0321). Не проверка, а замер: в обычных прогонах
// пропускается, запускается с HUB_PERF=1 против собранного приложения. Перед замером база получает объём пилота:
// около 2500 обращений с перепиской (копии одного обращения, метка "PERF-VOL" в теме), у обращения
// замера 30 сообщений. Каждый показатель меряется 20 раз, в журнал идут медиана и 95-й перцентиль строкой "PERF".

const RUNS = 20;
const VOLUME = 2500;
const main = (page: Page) => page.getByRole('main');

test.skip(!process.env.HUB_PERF, 'замер скорости запускается только с HUB_PERF=1');
test.use({ storageState: storageStateOf('l1'), viewport: { width: 1366, height: 768 } });
test.describe.configure({ mode: 'serial', timeout: 15 * 60_000 });

function stats(name: string, values: number[]): string {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]!;
  return `PERF ${name}: медиана ${at(0.5)} мс, p95 ${at(0.95)} мс, min ${sorted[0]} мс, max ${sorted.at(-1)} мс, n=${sorted.length}`;
}

async function ttfb(page: Page): Promise<number> {
  return page.evaluate(() => Math.round((performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.responseStart ?? 0));
}

let number = 0;

test.beforeAll(async ({ browser }) => {
  number = await createClientTicket(browser, 'PERF Не проводится накладная, замер рабочего места');
  const [template] = await dbRows<{ ticket_id: string }>(`select ticket_id from hdt_tickets where number = $1`, [number]);
  const [{ count }] = await dbRows<{ count: string }>(`select count(*) from hdt_tickets where title like 'PERF-VOL %'`);
  // Переписка обращения замера: 30 сообщений клиента и поддержки.
  await dbRows(
    `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, source, created_on)
     select m.org_id, m.ticket_id, m.author_id, m.author_type, 'Сообщение переписки ' || g || ': ' || m.body, m.source, now() - (30 - g) * interval '1 minute'
       from hdt_ticket_messages m, generate_series(1, 29) g
      where m.ticket_id = $1 and m.author_type = 'user'
      limit 29`,
    [template!.ticket_id],
  );
  if (Number(count) >= VOLUME) return;
  // Объём пилота: копии обращения с разными датами, по 5 сообщений у каждой.
  {
    await dbRows(
      `insert into hdt_tickets (org_id, author_id, type, status, impact, priority, title, description, locale, source, queue, first_response_due_on, resolution_due_on, created_on, modified_on)
       select org_id, author_id, type, status, impact, priority, 'PERF-VOL ' || g || ' ' || title, description, locale, source, queue,
              now() + (g % 48) * interval '1 hour', now() + (g % 96) * interval '1 hour', now() - g * interval '7 minutes', now() - g * interval '7 minutes'
         from hdt_tickets, generate_series(1, $2::int) g
        where ticket_id = $1`,
      [template!.ticket_id, VOLUME - Number(count)],
    );
    await dbRows(
      `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, source, created_on)
       select t.org_id, t.ticket_id, t.author_id, 'user', 'Переписка ' || g || ' ' || t.title, t.source, t.created_on + g * interval '3 minutes'
         from hdt_tickets t, generate_series(1, 5) g
        where t.title like 'PERF-VOL %' and not exists (select 1 from hdt_ticket_messages x where x.ticket_id = t.ticket_id)`,
    );
  }
  await dbRows(`analyze hdt_tickets; analyze hdt_ticket_messages`);
});

test('замер: очередь, переход в обращение, загрузка обращения, возврат, действие', async ({ page }) => {
  const queueUrl = '/ru/agent/queues?queue=all';
  const ticketUrl = `/ru/agent/tickets/SUP-${number}`;
  const conversation = () => main(page).locator('article').first();
  // Прогрев: первая загрузка собирает кеш маршрутов сервера.
  await page.goto(queueUrl);
  await page.goto(ticketUrl);
  await expect(conversation()).toBeVisible();

  const queueLoad: number[] = [];
  const queueTtfb: number[] = [];
  const ticketLoad: number[] = [];
  const ticketTtfb: number[] = [];
  const queueToTicket: number[] = [];
  const ticketToQueue: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    // Загрузка очереди "Все" до видимых строк.
    let t0 = Date.now();
    await page.goto(queueUrl, { waitUntil: 'commit' });
    await expect(main(page).locator('tr[data-number] [data-row-link]').first()).toBeVisible();
    queueLoad.push(Date.now() - t0);
    queueTtfb.push(await ttfb(page));
    // Переход из очереди в обращение (без перезагрузки страницы) до видимой переписки.
    const link = main(page).locator('tr[data-number] [data-row-link]').nth(i % 10);
    t0 = Date.now();
    await link.click();
    await page.waitForURL(/\/agent\/tickets\/SUP-\d+/);
    await expect(conversation()).toBeVisible();
    queueToTicket.push(Date.now() - t0);
    // Возврат в очередь кнопкой браузера до видимых строк.
    t0 = Date.now();
    await page.goBack();
    await expect(main(page).locator('tr[data-number] [data-row-link]').first()).toBeVisible();
    ticketToQueue.push(Date.now() - t0);
    // Загрузка страницы обращения замера (30 сообщений) до видимой переписки.
    t0 = Date.now();
    await page.goto(ticketUrl, { waitUntil: 'commit' });
    await expect(conversation()).toBeVisible();
    ticketLoad.push(Date.now() - t0);
    ticketTtfb.push(await ttfb(page));
  }

  // Действие на странице обращения: "Взять себе" до сообщения об итоге (итог без перехода, решение 0321).
  const actions: number[] = [];
  // Ответ действия сервера по частям (план IMP2): до первых байтов ответа POST и до его конца (ответ несёт и итог
  // действия, и перерисованную страницу, refresh в action-location.ts).
  const actionFirstByte: number[] = [];
  const actionDone: number[] = [];
  const free = await dbRows<{ number: number }>(
    `select number from hdt_tickets where title like 'PERF-VOL %' and status = 'new' and assignee_id is null order by number desc limit $1`,
    [RUNS],
  );
  for (const row of free) {
    await page.goto(`/ru/agent/tickets/SUP-${row.number}`);
    const take = main(page).getByRole('button', { name: 'Взять себе' });
    await expect(take).toBeVisible();
    const posted = page.waitForResponse((r) => r.request().method() === 'POST' && /\/agent\/tickets\/SUP-\d+/.test(r.url()));
    const t0 = Date.now();
    await take.click();
    const response = await posted;
    actionFirstByte.push(Date.now() - t0);
    await response.finished();
    actionDone.push(Date.now() - t0);
    await expect(main(page).getByRole('status').filter({ hasText: 'Обращение у вас' })).toBeVisible({ timeout: 15_000 });
    actions.push(Date.now() - t0);
  }

  const lines = [
    stats('очередь "Все": ответ сервера', queueTtfb),
    stats('очередь "Все": до видимых строк', queueLoad),
    stats('из очереди в обращение: до видимой переписки', queueToTicket),
    stats('возврат в очередь: до видимых строк', ticketToQueue),
    stats('обращение (30 сообщений): ответ сервера', ticketTtfb),
    stats('обращение (30 сообщений): до видимой переписки', ticketLoad),
    stats('действие "Взять себе": первые байты ответа', actionFirstByte),
    stats('действие "Взять себе": ответ целиком', actionDone),
    stats('действие "Взять себе": до итога', actions),
  ];
  console.log(lines.join('\n'));
  const [{ total }] = await dbRows<{ total: string }>(`select count(*) as total from hdt_tickets`);
  console.log(`PERF объём: обращений ${total}`);
});
