import { expect, type Page, test } from '@playwright/test';
import { dbRows, dbTransaction } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';

// Замер скорости рабочего места (план IMP1, решение 8; П4 решений 0319-0321). Не проверка, а замер: в обычных прогонах
// пропускается, запускается с HUB_PERF=1 против собранного приложения. Перед замером база получает объём пилота:
// около 2500 обращений с перепиской (копии одного обращения, метка "PERF-VOL" в теме), у обращения
// замера 30 сообщений. Каждый показатель меряется 20 раз, в журнал идут медиана и 95-й перцентиль строкой "PERF".

const RUNS = 20;
/** Сколько действий замеряется ещё раз после паузы 2,5 секунды на открытой странице (план IMP2, решение 1). */
const SETTLED_RUNS = 10;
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
  // Профили разделяют базу. Не оставляем пустые обращения при сбое заполнения.
  await dbTransaction(async query => {
    await query("select pg_advisory_xact_lock(hashtext('e2e.workspace-timing'))");
    await query(
      `insert into hdt_tickets (org_id, author_id, type, status, impact, priority, title, description, locale, source, queue, first_response_due_on, resolution_due_on, created_on, modified_on)
       select org_id, author_id, type, status, impact, priority, 'PERF-VOL ' || g || ' ' || title, description, locale, source, queue,
              now() + (g % 48) * interval '1 hour', now() + (g % 96) * interval '1 hour', now() - g * interval '7 minutes', now() - g * interval '7 minutes'
         from hdt_tickets, generate_series(1, $2::int - (select count(*)::int from hdt_tickets where title like 'PERF-VOL %')) g
        where ticket_id = $1`,
      [template!.ticket_id, VOLUME],
    );
    // У нового обращения описание хранится отдельно. Дополняем и незавершённые прошлые наборы.
    await query(
      `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, source, created_on)
       select t.org_id, t.ticket_id, t.author_id, 'client', 'Переписка ' || g || ' ' || t.title, t.source,
              case when t.ticket_id = $1 then now() - (30 - g) * interval '1 minute'
                   else t.created_on + g * interval '3 minutes' end
         from hdt_tickets t
         cross join lateral generate_series(1, (case when t.ticket_id = $1 then 30 else 5 end) -
           (select count(*)::int from hdt_ticket_messages m where m.ticket_id = t.ticket_id)) g
        where t.ticket_id = $1 or t.title like 'PERF-VOL %'`,
      [template!.ticket_id],
    );
  });
  const [volume] = await dbRows(
    `select count(*) filter (where ticket_id <> $1 and messages = 5)::int as copies,
            count(*) filter (where ticket_id <> $1)::int as total,
            max(messages) filter (where ticket_id = $1) as conversation
       from (select t.ticket_id, count(m.message_id)::int as messages
               from hdt_tickets t left join hdt_ticket_messages m using (ticket_id)
              where t.ticket_id = $1 or t.title like 'PERF-VOL %'
              group by t.ticket_id) counts`,
    [template!.ticket_id],
  );
  expect(volume).toEqual({ copies: VOLUME, total: VOLUME, conversation: 30 });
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
  // Ответ действия сервера по частям (план IMP2): до первых байтов ответа POST и до его конца. С решения 4 ответ несёт
  // только коды итога, страницу браузер перечитывает следующим запросом (TicketActionForm).
  const actionFirstByte: number[] = [];
  const actionDone: number[] = [];
  const free = await dbRows<{ number: number }>(
    `select number from hdt_tickets where title like 'PERF-VOL %' and status = 'new' and assignee_id is null order by number desc limit $1`,
    [RUNS + SETTLED_RUNS],
  );
  // Точные отметки в самой странице (план IMP2, решение 1): опрос expect идёт шагами по 0,5 с и огрубляет время
  // итога. Нажатие, ответ действия (Resource Timing), смена исполнителя в шапке и появление итога отмечаются в
  // браузере одними часами; запросы после нажатия и долгие задачи главного потока пишутся строкой PERF-RUN.
  const exact: number[] = [];
  const exactResponse: number[] = [];
  const exactHeader: number[] = [];
  // Те же действия после паузы: страница открыта и служебные запросы прошли, сервер свободен (сравнение в одном прогоне).
  const exactSettled: number[] = [];
  const responseSettled: number[] = [];
  for (const [index, row] of free.entries()) {
    const settled = index >= RUNS;
    await page.goto(`/ru/agent/tickets/SUP-${row.number}`);
    const take = main(page).getByRole('button', { name: 'Взять себе' });
    await expect(take).toBeVisible();
    if (settled) await page.waitForTimeout(2500);
    // Нажатие сразу после показа кнопки, как раньше: служебные действия открытия страницы (присутствие, просмотр,
    // активность, непрочитанные) ещё могут идти, и задержка начала POST в строке PERF-RUN показывает их очередь.
    await page.evaluate(() => {
      const w = window as unknown as { __act: { click: number; status: number; header: number; long: number[][] } };
      w.__act = { click: 0, status: 0, header: 0, long: [] };
      const header = () => document.querySelector('[data-assignee]')?.textContent ?? '';
      const before = header();
      new MutationObserver(() => {
        const a = w.__act;
        if (!a.click) return;
        if (!a.header && header() !== before) a.header = performance.now();
        if (!a.status && [...document.querySelectorAll('[role=status]')].some((e) => e.textContent?.includes('Обращение у вас'))) a.status = performance.now();
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
      document.addEventListener('click', () => (w.__act.click = performance.now()), { capture: true, once: true });
      try {
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) w.__act.long.push([Math.round(e.startTime), Math.round(e.duration)]);
        }).observe({ type: 'longtask' });
      } catch {
        // Без longtask замер всё равно идёт.
      }
    });
    const posted = page.waitForResponse((r) => r.request().method() === 'POST' && /\/agent\/tickets\/SUP-\d+/.test(r.url()));
    const t0 = Date.now();
    await take.click();
    const response = await posted;
    if (!settled) actionFirstByte.push(Date.now() - t0);
    await response.finished();
    if (!settled) actionDone.push(Date.now() - t0);
    await expect(main(page).getByRole('status').filter({ hasText: 'Обращение у вас' })).toBeVisible({ timeout: 15_000 });
    if (!settled) actions.push(Date.now() - t0);
    // Перечитанная страница (шапка с новым исполнителем) приходит после раннего итога (план IMP2, решение 4).
    await page
      .waitForFunction(() => ((window as unknown as { __act?: { header: number } }).__act?.header ?? 0) > 0, null, { timeout: 15_000 })
      .catch(() => undefined);
    const run = await page.evaluate(() => {
      const a = (window as unknown as { __act?: { click: number; status: number; header: number; long: number[][] } }).__act;
      if (!a) return null;
      const rel = (v: number) => Math.round(v - a.click);
      const requests = performance
        .getEntriesByType('resource')
        .filter((e) => (e as PerformanceResourceTiming).responseEnd >= a.click)
        .map((e) => {
          const r = e as PerformanceResourceTiming;
          return { name: r.name.replace(location.origin, '').slice(0, 60), type: r.initiatorType, start: rel(r.startTime), ttfb: rel(r.responseStart), end: rel(r.responseEnd) };
        });
      return { status: rel(a.status), header: a.header ? rel(a.header) : -1, requests, long: a.long.filter(([s]) => s >= a.click).map(([s, d]) => `${rel(s!)}+${d}`) };
    });
    if (!run) {
      console.log(`PERF-RUN ${index}: страница загружена заново (действие ушло обычной формой до готовности скриптов)`);
      continue;
    }
    // Первый запрос к странице после нажатия - само действие (POST); за ним перечитывание страницы (план IMP2, решение 4).
    const post = run.requests.find((r) => r.type === 'fetch' && r.start >= 0 && /\/agent\/tickets\/SUP-/.test(r.name));
    if (settled) {
      exactSettled.push(run.status);
      if (post) responseSettled.push(post.end);
    } else {
      exact.push(run.status);
      if (run.header >= 0) exactHeader.push(run.header);
      if (post) exactResponse.push(post.end);
    }
    const shown = run.requests.filter((r) => !r.name.includes('_rsc') && !r.name.includes('/organizations/')).map((r) => `${r.name.split('?')[0]} ${r.start}..${r.ttfb}..${r.end}`);
    console.log(`PERF-RUN ${index}${settled ? ' (после паузы)' : ''}: итог ${run.status}, долгие задачи [${run.long.join(' ')}], запросы ${shown.join('; ')}`);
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
    stats('действие "Взять себе": ответ (в браузере)', exactResponse),
    stats('действие "Взять себе": шапка после перечитывания (в браузере)', exactHeader),
    stats('действие "Взять себе": до итога (в браузере)', exact),
    stats('действие "Взять себе" после паузы 2,5 с: ответ (в браузере)', responseSettled),
    stats('действие "Взять себе" после паузы 2,5 с: до итога (в браузере)', exactSettled),
  ];
  console.log(lines.join('\n'));
  const [{ total }] = await dbRows<{ total: string }>(`select count(*) as total from hdt_tickets`);
  console.log(`PERF объём: обращений ${total}`);
});
