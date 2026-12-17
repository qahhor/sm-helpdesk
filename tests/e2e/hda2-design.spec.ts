import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Locator, type Page, test } from '@playwright/test';
import { seedAgentForE2e } from './helpers/agent';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';

// HDA2, часть К "Дизайн" (docs/archive/plans/HDA2.md; решение 0568). Д1: списки модуля hda листаются общим Pagination в режиме
// курсора: навигация с именем, ссылки не ниже 24 px (WCAG 2.5.8). Д7: уровни заголовков правой колонки обращения идут
// по порядку (axe heading-order).

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});

const main = (page: Page) => page.getByRole('main');
const height = async (link: Locator) => (await link.boundingBox())?.height ?? 0;

test.describe('Д1: листание сводок', () => {
  test.use({ storageState: storageStateOf('l1') });

  test('51 сводка: навигация "Страницы сводок", "Далее" и "В начало" не ниже 24 px', async ({ page }) => {
    const agent = await seedAgentForE2e(['create_report']);
    const stamp = Date.now();
    // Страница сводок 50 строк (DIGESTS_PAGE): 51 свежая сводка даёт вторую страницу.
    await dbRows(
      `insert into hda_agent_reports (kind, title, body, token_id)
       select 'morning', 'Листание ' || $1 || ' ' || n, 'Текст', $2 from generate_series(1, 51) as n`,
      [String(stamp), agent.tokenId],
    );
    await page.goto('/ru/agent/digests');
    const nav = main(page).getByRole('navigation', { name: 'Страницы сводок' });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('link', { name: 'В начало' })).toHaveCount(0);
    const next = nav.getByRole('link', { name: 'Далее' });
    expect(await height(next)).toBeGreaterThanOrEqual(24);

    await next.click();
    await expect(page).toHaveURL(/\/ru\/agent\/digests\?after=[0-9a-f-]{36}$/);
    const first = main(page).getByRole('navigation', { name: 'Страницы сводок' }).getByRole('link', { name: 'В начало' });
    await expect(first).toBeVisible();
    expect(await height(first)).toBeGreaterThanOrEqual(24);
    await first.click();
    await expect(page).toHaveURL(/\/ru\/agent\/digests$/);
  });
});

async function shadowTicket(browser: Browser, subject: string) {
  const number = await createClientTicket(browser, subject);
  const [ticket] = await dbRows<{ ticket_id: string; org_id: string }>(`select ticket_id, org_id from hdt_tickets where number = $1`, [number]);
  await dbRows(
    `begin; set local session_replication_role = replica;
     update hdt_tickets set ai_state = 'handed_off', ai_handoff_reason = 'no_solution' where number = ${Number(number)}; commit`,
  );
  await dbRows(
    `insert into hda_free_answers (org_id, ticket_id, mode, locale, status, answer_text, sources)
     values ($1, $2, 'shadow', 'ru', 'passed', 'Откройте «Склад». [1]', $3::jsonb)`,
    [ticket!.org_id, ticket!.ticket_id, JSON.stringify([{ ref: 1, kind: 'solution', id: '7d0c8f5e-2a6b-4c1e-9f3a-1b2c3d4e5f60', number: 12, title: 'Остаток на складе' }])],
  );
  return number;
}

test.describe('Д7: заголовки правой колонки', () => {
  test.use({ storageState: storageStateOf('l2') });

  test('блок Теза со свободным ответом: подзаголовки h4 и h5 по порядку, axe heading-order без нарушений', async ({ browser, page }) => {
    const number = await shadowTicket(browser, 'Остаток на складе расходится с отчётом за день');
    await page.goto(`/ru/agent/tickets/${number}`);
    const block = page.getByTestId('ai-block');
    await expect(block.getByRole('heading', { level: 3, name: 'Тез' })).toBeVisible();
    await expect(block.getByRole('heading', { level: 4, name: 'Тез ответил бы так' })).toBeVisible();
    await expect(block.getByRole('heading', { level: 5, name: 'Источники' })).toBeVisible();
    await expect(block.getByRole('link', { name: '№12. Остаток на складе' })).toHaveAttribute('href', '/ru/agent/solutions/12');
    const result = await new AxeBuilder({ page }).withRules(['heading-order']).analyze();
    expect(result.violations.map((v) => v.nodes.map((n) => n.target.join(' ')))).toEqual([]);
  });
});
