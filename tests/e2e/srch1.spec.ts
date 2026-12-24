import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { keysReady, noSideScroll } from './helpers/agent-workplace';
import { dbRows, dbTransaction } from './helpers/db';
import { storageStateOf } from './helpers/staff';

test.use({ storageState: storageStateOf('l1') });

test('p049. Поиск по пунктам памятки, нулевой результат и возврат фокуса после сброса', async ({ page }) => {
  const code = 's6' + randomUUID().slice(0, 8);
  const [book] = await dbRows<{ module_id: string }>(`with m as (
    insert into hdr_product_modules (code, name) values ($1, '{"ru":"Сверка остатков"}') returning module_id
  ) insert into hdr_l1_playbooks (module_id, ticket_type, body, owner_id)
    select module_id, 'bug', $2, (select user_id from hdu_staff where role = 'care' limit 1) from m
    returning module_id`, [code, '- Уточнён период отчёта ' + code]);
  try {
    await page.goto('/ru/agent/playbooks');
    await keysReady(page);
    const field = page.locator('#guide-query');
    await page.keyboard.press('F3');
    await expect(field).toBeFocused();
    await field.fill('период отчета ' + code);
    await expect(page.locator('[data-guide-reader]')).toContainText('Уточнён период отчёта ' + code);
    await field.fill(code + '0000');
    await expect(page.getByText('Ничего не найдено', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /Сбросить/ }).first().click();
    await expect(field).toHaveValue('');
    await expect(field).toBeFocused();
    await expect(page.locator('[data-guide-reader]')).toBeVisible();
  } finally {
    await dbTransaction(async query => {
      await query('delete from hdr_l1_playbooks where module_id = $1', [book!.module_id]);
      await query('delete from hdr_product_modules where module_id = $1', [book!.module_id]);
    });
  }
});

test.describe('Знания из кода', () => {
  test.use({ storageState: storageStateOf('l2') });

  test('p037 и p038. Явные последние 100 сканирований, поиск по всем доступным модулям до ограничения в 500', async ({ page }) => {
    const id = 's6' + randomUUID().slice(0, 8);
    const email = id + '@bot.invalid';
    await dbTransaction(async query => {
      await query(`insert into auth."user" (name, email, "emailVerified") values ($1, $2, false)`, [id, email]);
      await query(`insert into hdu_staff (user_id, role) select id, 'agent_bot' from auth."user" where email = $1`, [email]);
      await query(`insert into hda_agent_tokens (name, staff_user_id, token_hash, token_last4, tools, allowed_ips, expires_at)
        select $1, id, repeat('0', 32) || replace(uuidv7()::text, '-', ''), 'zz99', '{code_catalog_upsert}', '{192.0.2.123/32}', now() + interval '1 hour'
        from auth."user" where email = $2`, [id, email]);
      await query(`insert into hda_code_scans (token_id, scan_key, repository, commit_ref, received_on)
        select token_id, $1 || '-' || n, $1, 'abcdef0', now() - n * interval '1 millisecond'
        from hda_agent_tokens cross join generate_series(1, 101) n where name = $1`, [id]);
      await query(`insert into hda_code_module_notes (scan_id, module_code, repository, name, scan_digest, status)
        select scan_id, $1 || '-' || lpad(n::text, 3, '0'), $1, jsonb_build_object('ru', case when n >= 501 then 'Расчёты' else 'Склад' end),
          repeat('a', 64), case when n = 502 then 'removed' else 'draft' end
        from hda_code_scans cross join generate_series(1, 502) n where repository = $1 and scan_key = $1 || '-1'`, [id]);
    });
    try {
      const field = page.locator('input[name="find"]');
      await page.goto('/ru/agent/code-knowledge/scans?find=' + id + '-100');
      await expect(page.getByText('Поиск по последним 100 сканированиям.')).toBeVisible();
      await expect(page.locator('[data-code-scan]')).toHaveAttribute('data-code-scan', id + '-100');
      await field.fill(id + '-101');
      await field.press('Enter');
      await expect(page.locator('[data-code-scan]')).toHaveCount(0);
      await page.goto('/ru/agent/code-knowledge/modules?find=' + id + '-500');
      const rows = page.locator('[data-code-module]');
      await expect(rows).toHaveAttribute('data-code-module', id + '-500');
      await field.fill(id + ' Расчёты');
      await field.press('Enter');
      await expect(rows).toHaveAttribute('data-code-module', id + '-501');
      await field.fill(id + '-502');
      await field.press('Enter');
      await expect(rows).toHaveCount(0);
      await expect(field).toBeVisible();
    } finally {
      await dbTransaction(async query => {
        await query('delete from hda_code_module_notes where repository = $1', [id]);
        await query('delete from hda_code_scans where repository = $1', [id]);
        await query('delete from hda_agent_tokens where name = $1', [id]);
        await query('delete from hdu_staff where user_id in (select id from auth."user" where email = $1)', [email]);
        await query('delete from auth."user" where email = $1', [email]);
      });
    }
  });
});

test('p026. Возврат к действующим объявлениям сохраняет поиск, следующая страница передаёт курсор', async ({ page }) => {
  const query = 'Поиск ' + randomUUID().slice(0, 8);
  const notices = await dbRows<{ announcement_id: string }>(`with planned as (
    insert into hdp_announcements (kind, audience, starts_on, ends_on, source_locale, author_id)
    select 'news', 'all', now() + interval '1 day', now() + interval '2 days', 'ru',
      (select user_id from hdu_staff where role = 'admin' limit 1)
    from generate_series(1, 51) returning announcement_id
  ) insert into hdp_announcement_translations (announcement_id, locale, title, body)
    select announcement_id, 'ru', $1, 'Тест' from planned returning announcement_id`, [query]);
  try {
    await page.goto('/ru/agent/announcements?scope=ended');
    await keysReady(page);
    const field = page.locator('#list-q');
    await field.fill(query);
    await expect.poll(() => new URL(page.url()).searchParams.get('find')).toBe(query);
    const list = page.getByTestId('agent-announcements');
    await list.locator('[data-tab=current]').click();
    await expect(list.locator('[data-tab=current]')).toHaveAttribute('aria-current', 'page');
    await expect(field).toHaveValue(query);
    expect(new URL(page.url()).searchParams.get('find')).toBe(query);
    const rows = list.locator('[data-announcement-id]');
    await expect(rows).toHaveCount(50);
    const ids = await rows.evaluateAll(items => items.map(item => item.getAttribute('data-announcement-id')));
    await list.getByRole('link', { name: 'Далее' }).click();
    await expect(rows).toHaveCount(1);
    expect(new URL(page.url()).searchParams.get('after')).toBe(ids.at(-1));
    expect(new URL(page.url()).searchParams.get('find')).toBe(query);
    expect(ids).not.toContain(await rows.getAttribute('data-announcement-id'));
    await list.locator('[data-tab=ended]').click();
    await expect(list.locator('[data-tab=ended]')).toHaveAttribute('aria-current', 'page');
    expect(new URL(page.url()).searchParams.has('after')).toBe(false);
    await expect(field).toHaveValue(query);
  } finally {
    const ids = notices.map(row => row.announcement_id);
    await dbTransaction(async execute => {
      await execute('delete from hdp_announcement_translations where announcement_id = any($1)', [ids]);
      await execute('delete from hdp_announcements where announcement_id = any($1)', [ids]);
    });
  }
});

test('IME в поиске автора не переводит фокус на выбор сотрудника раньше подтверждения', async ({ page }) => {
  const [org] = await dbRows<{ org_id: string }>("select org_id from hdu_organizations where name = 'ACME Trade' limit 1");
  await page.goto('/ru/agent/tickets/new?org=' + org!.org_id);
  await expect(page.locator('form[data-ready] #new-author')).toBeVisible();
  const query = page.locator('input[aria-controls="new-author"]');
  await query.focus();
  await query.dispatchEvent('compositionstart');
  await query.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(query).toBeFocused();
  await query.dispatchEvent('compositionend');
  await query.press('Enter');
  await expect(page.locator('#new-author')).toBeFocused();
  await expect(page.locator('#new-author')).toHaveValue('');
});

test('Две вкладки, авторы после 200 и 250, задержка ответа при переходе в другую организацию', async ({ page, context }) => {
  const id = 's6' + randomUUID().slice(0, 8);
  const [org] = await dbRows<{ org_id: string; other: string }>(`with src as (
    select org_id, server_id from hdu_organizations where name = 'ACME Trade' limit 1
  ) insert into hdu_organizations (server_id, external_company_id, name)
    select server_id, $1, $1 from src returning org_id, (select org_id from src) as other`, [id]);
  await dbRows(`with people as (
    insert into auth."user" (name, email, "emailVerified")
      select $1 || lpad(n::text, 3, '0'), $1 || n || '@s6.invalid', false from generate_series(1, 251) n
      returning id
  ) insert into hdu_memberships (org_id, user_id, role, source)
    select $2, id, 'client_user', 'smartup' from people`, [id, org!.org_id]);
  const url = '/ru/agent/tickets/new?org=';
  const other = await context.newPage();
  await other.goto(url + org!.other);
  await page.goto(url + org!.org_id);
  const options = page.locator('form[data-ready] #new-author option:not(:disabled)');
  await expect(options).toHaveCount(200);
  const field = page.locator('input[aria-controls="new-author"]');
  await field.fill(id + '251');
  await expect(options).toHaveCount(1);
  await expect(options).toHaveText(id + '251');
  await expect(page.locator('#new-author')).toHaveValue('');
  await expect(other.locator('#new-author')).not.toContainText(id);
  // Запрос с уже загруженным участником не дублирует его в нативном поле.
  await field.fill('');
  await expect(options).toHaveCount(201);
  await field.fill(id + '200');
  await expect(options).toHaveText(id + '200');
  const waiting = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const finished = Promise.withResolvers<void>();
  await page.route('**/agent/tickets/new?**', async route => {
    if (route.request().method() !== 'POST' || !route.request().postData()?.includes(id + '201')) {
      return route.continue();
    }
    const response = await route.fetch();
    waiting.resolve();
    await release.promise;
    await route.fulfill({ response }).catch(() => undefined);
    finished.resolve();
  });
  try {
    await field.fill(id + '201');
    await waiting.promise;
    await page.goto(url + org!.other);
    await expect(page.locator('form[data-ready] #new-author')).toBeVisible();
  } finally {
    release.resolve();
  }
  await finished.promise;
  await expect(page.locator('#new-author')).not.toContainText(id);
  await expect(page.locator('#new-author')).toHaveValue('');
  await expect(field).toHaveValue('');
  await expect(other.locator('#new-author')).toHaveValue('');
  await other.close();
});

test.describe('Выдача очереди', () => {
  let number: number;
  const marker = 'rfccf' + randomUUID().slice(0, 8);
  test.beforeAll(async () => {
    const [ticket] = await dbRows<{ number: string }>(`insert into hdt_tickets
        (org_id, author_id, type, impact, priority, visibility, title, description, locale, source)
      select m.org_id, m.user_id, 'bug', 'blocker', 'p1', 'org', $1, $1, 'ru', 'portal'
      from hdu_memberships m join hdu_organizations o using (org_id)
      where m.state = 'active' and o.name = 'ACME Trade' limit 1 returning number`, [marker]);
    number = Number(ticket!.number);
  });
  test.afterAll(async () => {
    await dbTransaction(async query => {
      await query('delete from hdt_ticket_presence where ticket_id in (select ticket_id from hdt_tickets where number = $1 and title = $2)', [number, marker]);
      await query('delete from hdt_ticket_reads where ticket_id in (select ticket_id from hdt_tickets where number = $1 and title = $2)', [number, marker]);
      await query('delete from hdt_tickets where number = $1 and title = $2', [number, marker]);
    });
  });

  test('p106. Меню макросов ищет по словам и раскладке, отключённый макрос не появляется после сброса', async ({ page }) => {
    const mark = randomUUID().slice(0, 8);
    const macros = await dbRows<{ macro_id: string }>(`insert into hdw_macros (name, actions, order_no, is_enabled)
      select 'Касса ' || $1 || '-' || n, '[{"action":"add_note","text":"Черновик"}]'::jsonb, 9000 + n, n < 11
      from generate_series(1, 11) n returning macro_id`, [mark]);
    try {
      await page.goto('/ru/agent/tickets/SUP-' + number);
      await keysReady(page);
      await page.locator('[data-macros] button').click();
      const search = page.locator('[data-macro-filter]');
      const rows = page.getByRole('menuitem').filter({ hasText: mark });
      await expect(rows).toHaveCount(10);
      await search.fill(mark + '-10 rfccf');
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText('Касса ' + mark + '-10');
      await search.fill(mark + '-11');
      await expect(rows).toHaveCount(0);
      await search.clear();
      await expect(rows).toHaveCount(10);
      await search.press('Escape');
      await expect(search).toBeHidden();
    } finally {
      await dbRows('delete from hdw_macros where macro_id = any($1)', [macros.map(row => row.macro_id)]);
    }
  });

  for (const locale of ['ru', 'uz', 'en']) for (const width of [360, 768, 1280]) for (const theme of ['dark', 'light']) {
    test(`Поиск и фильтры очереди, ${locale}, ${width}, ${theme}`, async ({ page, context, baseURL }) => {
      await page.setViewportSize({ width, height: 870 });
      await context.addCookies([{ name: 'hub_theme', value: theme, url: baseURL! }]);
      await page.goto('/' + locale + '/agent/queues?queue=all&priority=p1&q=missing' + marker);
      await keysReady(page);
      const result = 'main tr[data-number="' + number + '"], main li[data-card="' + number + '"]';
      await expect(page.locator('main [data-empty="no-results"]').first()).toBeVisible();
      await expect(page.locator(result)).toHaveCount(0);
      const search = page.locator('#queue-q');
      await page.keyboard.press('F3');
      await expect(search).toBeFocused();
      // Поле обновляется раньше таблицы под Suspense. Ждём новую строку или мобильную карточку.
      await search.evaluate((element, selector) => element.addEventListener('input', () => {
        const start = performance.now();
        const check = () => {
          const visible = Array.from(document.querySelectorAll(selector)).some(row => row.getClientRects().length && getComputedStyle(row).visibility === 'visible');
          if (visible) {
            performance.measure('srch1-queue', { start });
          } else if (performance.now() - start < 10000) requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      }, { once: true }), result);
      await search.fill(marker);
      await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(marker);
      expect(new URL(page.url()).searchParams.get('priority')).toBe('p1');
      expect(new URL(page.url()).searchParams.get('queue')).toBe('all');
      await expect(search).toBeFocused();
      await expect(search).toHaveValue(marker);
      await expect(page.locator(result).filter({ visible: true })).toContainText(marker);
      await expect.poll(() => page.evaluate(() => performance.getEntriesByName('srch1-queue').length)).toBe(1);
      const elapsed = await page.evaluate(() => performance.getEntriesByName('srch1-queue')[0]!.duration);
      test.info().annotations.push({ type: 'srch1-queue-ms', description: String(Math.round(elapsed)) });
      await page.keyboard.press('F4');
      const expand = page.locator('button[aria-controls="queue-filters"]');
      if (await expand.isVisible()) {
        await expect(expand).toHaveAttribute('aria-expanded', 'true');
        await expect(expand).toBeFocused();
      } else {
        await expect(page.locator('#queue-sort')).toBeFocused();
      }
      await expect.poll(() => noSideScroll(page)).toBe(true);
      await page.keyboard.press('F3');
      await search.fill('');
      await expect.poll(() => new URL(page.url()).searchParams.has('q')).toBe(false);
    });
  }
});

test.describe('Касание', () => {
  test.use({ hasTouch: true, viewport: { width: 360, height: 800 } });

  test('Явный выбор в длинном списке после 2000 строк без потери фокуса', async ({ page }) => {
    await page.goto('/ru/dev/ui?section=input');
    const field = page.locator('select[name=demo]').first();
    await expect(field).toBeVisible();
    await field.evaluate((select: HTMLSelectElement) => {
      for (let n = 1; n <= 2001; n++) select.add(new Option('Позиция ' + n, 'test-' + n));
    });
    const previous = await field.inputValue();
    await field.locator('..').getByRole('button', { name: 'Быстрый подбор' }).tap();
    const dialog = page.getByRole('dialog', { name: 'Быстрый подбор' });
    await dialog.getByRole('combobox').fill('Позиция 2001');
    await expect(dialog.getByRole('option')).toHaveCount(1);
    await expect(field).toHaveValue(previous);
    await dialog.getByRole('option').tap();
    await expect(dialog).toBeHidden();
    await expect(field).toHaveValue('test-2001');
    await expect(field).toBeFocused();
  });
});

test('p118. При изменении 9, 8, 9 вариантов сохраняются открытый подбор и выбранный ID', async ({ page }) => {
  await page.goto('/ru/dev/ui?section=input&search-agent=8');
  const field = page.locator('select[name=demo]').first();
  const options = field.locator('option');
  await expect(options).toHaveCount(9);
  await field.selectOption('80');
  await field.locator('..').getByRole('button', { name: 'Быстрый подбор' }).click();
  const dialog = page.getByRole('dialog', { name: 'Быстрый подбор' });
  await expect(dialog.getByRole('option')).toHaveCount(9);
  // Во время подбора обновляется исходный список. Данные витрины 1..80 дают 9 и 8 совпадений.
  for (const [query, count] of [['0', 8], ['8', 9]] as const) {
    await page.locator('#demo-q-agent').evaluate((input: HTMLInputElement, value) => {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, query);
    await expect(options).toHaveCount(count);
    await expect.soft(field).toHaveValue('80');
    await expect(dialog.getByRole('option')).toHaveCount(count);
    await expect(dialog.getByRole('option', { selected: true })).toContainText('80');
  }
  await page.keyboard.press('Escape');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('80');
});

test('p118. Быстрый подбор исключает скрытые группы и перепроверяет доступ при выборе', async ({ page }) => {
  await page.goto('/ru/dev/ui?section=input');
  const field = page.locator('select[name=demo]').first();
  const before = await field.inputValue();
  await field.evaluate((select: HTMLSelectElement) => {
    for (const group of ['visible', 'hidden', 'disabled']) {
      const node = document.createElement('optgroup');
      node.label = group;
      node.hidden = group === 'hidden';
      node.disabled = group === 'disabled';
      node.append(new Option('Пакет ' + group, group));
      select.append(node);
    }
  });
  await field.locator('..').getByRole('button', { name: 'Быстрый подбор' }).click();
  const dialog = page.getByRole('dialog', { name: 'Быстрый подбор' });
  const input = dialog.getByRole('combobox');
  await input.fill('Пакет');
  await expect.soft(dialog.getByRole('option')).toHaveCount(1);
  await input.fill('Пакет visible');
  await expect(dialog.getByRole('option')).toHaveCount(1);
  await field.locator('optgroup[label=visible]').evaluate((group: HTMLOptGroupElement) => { group.disabled = true; });
  await input.press('Enter');
  await expect(field).toHaveValue(before);
  await expect(dialog.getByRole('option')).toHaveCount(0);
});

test('быстрый подбор длинного списка сохраняет значение исходного поля', async ({ page }) => {
  await page.goto('/ru/dev/ui?section=input');
  const field = page.locator('select[name=demo]').first();
  await expect(field).toBeVisible();
  const opener = field.locator('..').getByRole('button', { name: 'Быстрый подбор' });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Быстрый подбор' });
  const input = dialog.getByRole('combobox');
  await input.fill('79');
  await expect(dialog.getByRole('option')).toHaveCount(1);
  await input.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(field).toHaveValue('79');
  await expect(field).toBeFocused();
  await opener.click();
  await dialog.getByRole('combobox').fill('999');
  await expect(dialog.getByRole('status')).toContainText('Совпадений нет');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(field).toHaveValue('79');
});

test('F3 и F4 работают в активном списке и не уходят в соседний', async ({ page }) => {
  await page.goto('/ru/agent/queues');
  await keysReady(page);
  // Отдельный блок в том же документе специально без привязки к порядку форм в очереди.
  await page.locator('main').first().evaluate(root => {
    const section = document.createElement('section');
    section.dataset.searchScope = '';
    section.id = 'another-list';
    section.innerHTML = '<form role="search"><input type="search"><select><option>1</option></select></form><button>2</button>';
    root.append(section);
  });
  const section = page.locator('#another-list');
  await section.locator('button').focus();
  await page.keyboard.press('F3');
  await expect(section.locator('input')).toBeFocused();
  await page.keyboard.press('F4');
  await expect(section.locator('select')).toBeFocused();
});
