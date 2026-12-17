import { expect, type Locator, type Page, type Response, type Route } from '@playwright/test';
import { dbRows } from './db';

// Страница обращения сотрудника в браузерных тестах (план IMP1, решение 7). Сразу после создания обращения фоновый
// процесс разбирает его (AI-разбор, первая линия, правила автоматизации) и пишет события, а живое обновление страницы
// (поток /api/stream?topic=ticket, запасной опрос раз в 5 секунд, src/ui/realtime/LiveRefresh.tsx) перечитывает
// страницу. Тест, открывший страницу в это время, получал отказ "обращение изменилось" на своё действие или видел
// страницу, перечитанную между шагами. Помощники ниже: дождаться фоновых задач, при проверке "страница устарела"
// заморозить живое обновление, после действия ждать ответ сервера на него.

/** Сколько фоновой работы по обращению ещё не сделано: задачи pg-boss с его ticketId и неразобранные события. */
async function pendingWork(number: number): Promise<number> {
  const [row] = await dbRows<{ jobs: number; events: number }>(
    `select (select count(*)::int from pgboss.job j
              where j.data ->> 'ticketId' = t.ticket_id::text and j.state < 'completed' and j.start_after <= now()) as jobs,
            (select count(*)::int from hdc_domain_events e
              where e.ticket_id = t.ticket_id and e.processed_on is null and (e.next_attempt_on is null or e.next_attempt_on <= now())) as events
       from hdt_tickets t where t.number = $1`,
    [number],
  );
  return row ? row.jobs + row.events : 0;
}

/**
 * Ждёт, пока фоновый процесс закончит работу по обращению: задач pg-boss с его ticketId в очереди и в работе нет
 * (отложенные, например сторожевая проверка помощника через 60 секунд, не в счёт), события для правил автоматизации
 * разобраны. Задача ставит следующую до своего завершения, а правило пишет новое событие в той же транзакции, что и
 * отметку разбора, поэтому пустая очередь дважды подряд значит, что цепочка закончилась.
 */
export async function waitTicketJobs(number: number, timeout = 30_000): Promise<void> {
  await expect
    .poll(
      async () => {
        if ((await pendingWork(number)) > 0) return false;
        await new Promise((resolve) => setTimeout(resolve, 300));
        return (await pendingWork(number)) === 0;
      },
      { timeout, message: `фоновые задачи по обращению SUP-${number} не закончились` },
    )
    .toBe(true);
}

/** Адрес потока событий обращения и его запасного опроса (src/ui/realtime/urls.ts, poll-check.ts: тот же адрес с check=1). */
const TICKET_STREAM = /\/api\/stream\?topic=ticket(&|$)/;

/**
 * Замораживает живое обновление страницы обращения: поток и запасной опрос получают отказ, страница сама не
 * перечитывается. Ставится до открытия страницы: уже открытый поток перехват не закрывает. Возвращает снятие заморозки.
 */
export async function freezeLive(page: Page): Promise<() => Promise<void>> {
  const abort = (route: Route) => route.abort();
  await page.route(TICKET_STREAM, abort);
  return () => page.unroute(TICKET_STREAM, abort);
}

/**
 * Открывает страницу обращения сотрудника, когда фоновая работа по нему закончена. query: продолжение адреса
 * ("?queue=all"). freeze: заморозить живое обновление до открытия (проверки "пока страница была открыта").
 */
export async function openSettledTicket(page: Page, number: number, opts: { query?: string; freeze?: boolean } = {}): Promise<(() => Promise<void>) | null> {
  await waitTicketJobs(number);
  const unfreeze = opts.freeze ? await freezeLive(page) : null;
  await page.goto(`/ru/agent/tickets/SUP-${number}${opts.query ?? ''}`);
  return unfreeze;
}

/**
 * Действие на странице обращения: act (нажатие кнопки отправки) и ответ сервера на него. Действия страницы - действия
 * сервера Next.js, запрос POST на адрес самой страницы. Итог (решение 0321) приходит без перехода по адресу: сообщение
 * об итоге проверяет тест после этого ответа.
 */
export async function ticketAction(page: Page, number: number, act: () => Promise<unknown>, timeout = 15_000): Promise<Response> {
  const response = page.waitForResponse(
    (r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith(`/agent/tickets/SUP-${number}`),
    { timeout },
  );
  await act();
  return response;
}

/** Ожидание сообщения об итоге действия на тяжёлой странице обращения после ответа сервера. */
export const NOTICE_TIMEOUT = 10_000;

/**
 * Подтверждение ответа клиенту (план U2, шаг U2-4г; решение 0384): после "Отправить" в обращении сотрудника окно
 * "Отправить ответ клиенту ...?", кнопка "Отправить" в нём.
 */
export async function confirmReply(page: Page): Promise<void> {
  await page.getByRole('dialog', { name: /Отправить ответ клиенту/ }).getByRole('button', { name: 'Отправить', exact: true }).click();
}

/**
 * Смена статуса уходит через 8 с с "Отменить" (план U2, шаг U2-4в; решение 0384): "Применить сейчас" отправляет сразу.
 */
export async function applyStatusNow(page: Page): Promise<void> {
  const bar = page.locator('[data-pending-action]');
  await expectAboveComposer(page, bar);
  await bar.getByRole('button', { name: 'Применить сейчас' }).click();
}

/**
 * Элемент виден над полем ответа: ниже 1024 px поле прилипает к низу экрана и закрывало плашку "Применить сейчас" и
 * напоминание об отметке (решение 0575, пункт 17). Проверка toBeInViewport этого не видит: закрытый элемент тоже в окне.
 */
export async function expectAboveComposer(page: Page, locator: Locator): Promise<void> {
  await expect(locator).toBeInViewport();
  const dock = page.locator('[data-composer-dock]');
  if ((await dock.count()) === 0) return;
  await expect
    .poll(async () => {
      const [box, dockBox] = await Promise.all([locator.boundingBox(), dock.boundingBox()]);
      if (!box || !dockBox) return 'нет размеров';
      const over = Math.round(box.y + box.height - dockBox.y);
      return over <= 0 ? 'выше поля' : `поле ответа закрывает ${over} px`;
    })
    .toBe('выше поля');
}
