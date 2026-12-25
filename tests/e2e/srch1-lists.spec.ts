import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { keysReady } from './helpers/agent-workplace';
import { CLIENT_STATE } from './helpers/client';
import { dbRows, dbTransaction } from './helpers/db';
import { staffAccount, storageStateOf } from './helpers/staff';
import { pickBeyondFirstPage } from './helpers/srch1-picker';

const mark = () => 's6' + randomUUID().slice(0, 8);

async function moduleList() {
  const prefix = mark();
  const list = await dbRows<{ module_id: string; code: string }>(`insert into hdr_product_modules (code, name, state)
    select $1 || n, jsonb_build_object('ru', 'Справочник ' || $1 || n),
      case when n > 55 then 'passive' else 'active' end from generate_series(10,57) n returning module_id, code`, [prefix]);
  const chosen = list.find(item => item.code === prefix + '55')!;
  const label = 'Справочник ' + chosen.code;
  const passive = 'Справочник ' + prefix + '56';
  const pick = (field: Locator, saved?: (id: string) => Promise<void>) =>
    pickBeyondFirstPage(field, chosen.module_id, label, passive, { saved });
  const current = list.find(item => item.code === prefix + '57')!;
  return { prefix, label, passive, pick, chosen, current, ids: list.map(row => row.module_id) };
}

test.describe('Формы с длинным справочником модулей', () => {
  test.use({ storageState: storageStateOf('l1') });

  test('p039, p090, p107, p141, p151, p026, p049, p078. Модуль за первой порцией и закрытые ветки', async ({ page, browser }) => {
    test.slow();
    const { label, passive, pick, chosen, ids } = await moduleList();
    const writer = await browser.newPage({ storageState: storageStateOf('l2') });
    const admin = await browser.newPage({ storageState: storageStateOf('admin') });
    const client = await browser.newPage({ storageState: CLIENT_STATE });
    try {
      await test.step('p039. Форма создания проблемы доступна второй линии', async () => {
        const path = '/ru/agent/problems?create=1';
        await page.goto(path);
        await keysReady(page);
        await expect(page.locator('#problem-new-module')).toHaveCount(0);
        await writer.goto(path);
        await keysReady(writer);
        await pick(writer.locator('#problem-new-module'));
      });
      await test.step('p090 и p107. Создание статьи и дополнительные поля обращения первой линии', async () => {
        await page.goto('/ru/agent/kb/new');
        await keysReady(page);
        await pick(page.locator('#kb-new-module'));
        const [org] = await dbRows<{ org_id: string }>("select org_id from hdu_organizations where name = 'ACME Trade' limit 1");
        await page.goto('/ru/agent/tickets/new?org=' + org!.org_id);
        await expect(page.locator('form[data-ready] #new-author')).toBeVisible();
        await expect(page.locator('#new-module')).toBeHidden();
        await page.locator('details:has(#new-module) > summary').click();
        await pick(page.locator('#new-module'));
        await expect(page.locator('#new-author')).toHaveValue('');
      });
      await test.step('p141 и p151. Клиент выбирает модуль идеи, в обращении остаётся свой поиск', async () => {
        await client.goto('/ru/ideas/new');
        await pick(client.locator('form[data-ready] #idea-module'));
        await client.goto('/ru/tickets/new');
        const field = client.locator('form[data-ready] #field-module');
        const wrapper = field.locator('..');
        await expect(field).toBeVisible();
        await expect(wrapper.locator('button[aria-haspopup=dialog]')).toHaveCount(0);
        const search = wrapper.getByRole('searchbox');
        await search.fill(label);
        await expect(field.locator('option')).toHaveCount(2);
        await expect(field).toHaveValue('');
        await field.selectOption(chosen.module_id);
        await search.fill(passive);
        await expect(field.locator('option')).toHaveCount(2);
        await expect(field).toHaveValue(chosen.module_id);
        await field.selectOption('');
        await expect(field.locator('option')).toHaveCount(1);
        await search.clear();
        await expect(field.locator(`option[value="${chosen.module_id}"]`)).toHaveCount(1);
      });
      await test.step('p026, p049 и p078. Администратор выбирает аудиторию объявления, памятку и шаблон', async () => {
        await admin.goto('/ru/agent/announcements');
        await keysReady(admin);
        await expect(admin.locator('#ann-module')).toBeHidden();
        await admin.locator('#ann-audience').selectOption('module');
        await pick(admin.locator('#ann-module'));
        await admin.locator('#ann-audience').selectOption('all');
        await expect(admin.locator('#ann-module')).toBeHidden();
        await admin.goto('/ru/agent/playbooks');
        await keysReady(admin);
        await pick(admin.locator('#regulation-module'));
        await admin.goto('/ru/agent/settings/templates/new');
        await keysReady(admin);
        await pick(admin.locator('#tpl-new-module'));
      });
    } finally {
      await Promise.all([writer.close(), admin.close(), client.close()]);
      await dbRows('delete from hdr_product_modules where module_id = any($1)', [ids]);
    }
  });

  test('p010, p139, p041, p077. Модуль в уже созданной записи доступен по правам', async ({ page, browser }) => {
    test.slow();
    const { prefix, pick, ids, current } = await moduleList();
    const admin = await browser.newPage({ storageState: storageStateOf('admin') });
    const client = await browser.newPage({ storageState: CLIENT_STATE });
    try {
      const [idea] = await dbRows<{ number: string }>(`with created as (
        insert into hdi_ideas (org_id, author_id, author_name, original_locale)
        select m.org_id, m.user_id, u.name, 'ru' from hdu_memberships m
        join auth."user" u on u.id = m.user_id join hdu_organizations o using (org_id)
        where m.state = 'active' and o.name = 'ACME Trade' and u.name = 'Алишер'
        limit 1 returning idea_id, number
      ), translated as (
        insert into hdi_idea_translations (idea_id, locale, title, body, source_hash)
        select idea_id, 'ru', $1, $1, repeat('a', 64) from created
      ) select number from created`, [prefix]);
      const path = '/ru/agent/ideas/' + idea!.number;
      await page.goto(path);
      await keysReady(page);
      await expect(page.getByTestId('idea-edit')).toHaveCount(0);
      await admin.goto(path);
      await keysReady(admin);
      await admin.getByTestId('idea-edit').locator('summary').click();
      await pick(admin.locator('#edit-module'));
      await client.goto('/ru/ideas/' + idea!.number + '/edit');
      await pick(client.locator('#idea-module'));

      const [problem] = await dbRows<{ number: string }>('insert into hdp_problems (internal_title) values ($1) returning number', [prefix]);
      const card = '/ru/agent/problems/' + problem!.number;
      await page.goto(card);
      await keysReady(page);
      await expect(page.locator('#problem-module')).toHaveCount(0);
      await admin.goto(card);
      await keysReady(admin);
      await pick(admin.locator('#problem-module'));

      const [template] = await dbRows<{ template_id: string }>(`insert into hdr_reply_templates (shortcut, title, body, module_id)
        values ($1, $1, '{"ru":"Шаблон проверки"}', $2) returning template_id`, [prefix, current.module_id]);
      await admin.goto('/ru/agent/settings/templates/' + template!.template_id);
      await keysReady(admin);
      const moduleField = admin.locator('select[name=moduleId]');
      await expect(moduleField).toHaveValue(current.module_id);
      await expect(moduleField.locator('option:checked')).toContainText(current.code + ' (скрыт)');
      await pick(moduleField);
      await expect(moduleField).toHaveValue(current.module_id);
      expect(await moduleField.evaluate((select: HTMLSelectElement) => new FormData(select.form!).get('moduleId'))).toBe(current.module_id);
      await test.step('p105. Фильтр модуля в раскрываемых условиях списка релизов', async () => {
        await admin.goto('/ru/agent/releases');
        await keysReady(admin);
        const field = admin.locator('#release-moduleId');
        if (!await field.isVisible()) await admin.locator('label[for=release-toggle]').click();
        await pick(field);
      });
    } finally {
      await Promise.all([admin.close(), client.close()]);
      await dbTransaction(async query => {
        await query(`with draft as (delete from hdi_idea_translations where title = $1 and body = $1 returning idea_id)
          delete from hdi_ideas where idea_id in (select idea_id from draft)`, [prefix]);
        await query('delete from hdp_problems where internal_title = $1', [prefix]);
        await query('delete from hdr_reply_templates where shortcut = $1 and title = $1', [prefix]);
        await query('delete from hdr_product_modules where module_id = any($1)', [ids]);
      });
    }
  });

  test('p090. Шаблоны по виду и языку, опубликованные версии для черновика', async ({ page }) => {
    const prefix = 'Шаблон ' + mark();
    const version = '9' + Math.floor(Math.random() * 10) + '.' + Math.floor(100 + Math.random() * 900) +
      '.' + Math.floor(10 + Math.random() * 90);
    const templates = await dbRows<{ template_id: string; name: string }>(`insert into hdk_templates (type, locale, name, doc, position)
      select case when n=56 then 'faq' else 'instruction' end, case when n=57 then 'en' else 'ru' end,
        $1 || n, '{"version":1,"blocks":[]}', n from generate_series(10,57) n returning template_id,name`, [prefix]);
    const chosen = templates.find(t => t.name === prefix + '55')!;
    let releases: { release_id: string }[] = [];
    try {
      // Отправка формы и постановка задачи для модели здесь не требуются.
      releases = await dbRows(`with versions as (
        insert into hdk_releases(version,released_at,status,audience)
        select $1 || n, current_date - n, case when n=57 then 'draft' else 'published' end,
          case when n=56 then 'internal' else 'clients' end from generate_series(10,58) n
        returning release_id, version
      ), translated as (
        insert into hdk_release_translations(release_id,locale,title,intro)
        select release_id, 'ru', version, '' from versions where version <> $1 || '58'
      ) select release_id from versions`, [version]);
      await page.goto('/ru/agent/kb/new?space=clients&type=instruction&lang=ru');
      await keysReady(page);
      const template = page.locator('#kb-new-template');
      await expect(template).not.toContainText(prefix + '57');
      await pickBeyondFirstPage(template, chosen.template_id, chosen.name, prefix + '56', { keep: true });
      await page.locator('#kb-new-type').selectOption('faq');
      await expect(template).not.toContainText(chosen.name);
      await expect(template).toContainText(prefix + '56');
      await page.locator('#kb-new-type').selectOption('instruction');
      await template.selectOption(chosen.template_id);
      await page.locator('#kb-new-locale').selectOption('en');
      await expect(template).not.toContainText(chosen.name);
      await expect(template).toContainText(prefix + '57');
      await page.locator('#kb-new-locale').selectOption('ru');
      await expect(template).not.toHaveValue(chosen.template_id);

      const release = page.locator('#kb-new-ai-release');
      await expect(release).toBeHidden();
      await page.locator('input[name=aiSource][value=release]').check();
      await expect(release).not.toContainText(version + '57');
      await expect(release).not.toContainText(version + '58');
      await pickBeyondFirstPage(release, version + '55', version + '55', version + '56');
      await page.locator('input[name=aiSource][value=none]').check();
      await expect(release).toBeHidden();
    } finally {
      await dbTransaction(async query => {
        await query('delete from hdk_templates where template_id = any($1)', [templates.map(t => t.template_id)]);
        await query('delete from hdk_releases where release_id = any($1)', [releases.map(r => r.release_id)]);
      });
    }
  });

  test('p106. Сохранение и сброс модуля из боковой панели обращения', async ({ page }) => {
    const { pick, ids } = await moduleList();
    const id = await ticket();
    const [row] = await dbRows<{ number: string }>('select number from hdt_tickets where ticket_id = $1', [id]);
    try {
      await page.goto('/ru/agent/tickets/SUP-' + row!.number);
      await keysReady(page);
      const field = page.locator('#ctl-module');
      await pick(field, async expected => {
        await expect(page.locator('#ctl-module-state')).toHaveAttribute('data-field-state', 'saved');
        await expect.poll(async () => (await dbRows<{ module_id: string | null }>(
          'select module_id from hdt_tickets where ticket_id = $1', [id]))[0]!.module_id ?? '').toBe(expected);
        await page.reload();
        await keysReady(page);
        await expect(field).toHaveValue(expected);
      });
    } finally {
      await page.goto('/ru/agent');
      await dbTransaction(async query => {
        await query('delete from hdt_ticket_presence where ticket_id = $1', [id]);
        await query('delete from hdt_ticket_reads where ticket_id = $1', [id]);
        await query('delete from hdt_ticket_events where ticket_id = $1', [id]);
        await query('delete from hdt_tickets where ticket_id = $1', [id]);
        await query('delete from hdr_product_modules where module_id = any($1)', [ids]);
      });
    }
  });
});

async function ticket() {
  const [row] = await dbRows<{ ticket_id: string }>(`insert into hdt_tickets
      (org_id, author_id, type, impact, priority, visibility, title, description, locale, source)
    select m.org_id, m.user_id, 'bug', 'minor', 'p3', 'org', $1, $1, 'ru', 'portal'
    from hdu_memberships m join hdu_organizations o using (org_id)
    where m.state = 'active' and o.name = 'ACME Trade' limit 1 returning ticket_id`, [mark()]);
  return row!.ticket_id;
}

async function find(page: Page, value: string, selector = '#list-q') {
  const field = page.locator(selector);
  const name = (await field.getAttribute('name'))!;
  await field.fill(value);
  await expect.poll(() => new URL(page.url()).searchParams.get(name) ?? '').toBe(value);
  await expect(field).toHaveValue(value);
}

// Живой ввод меняет текущую запись истории через replace. Возвращаемся с другой страницы.
async function returnToSearch(page: Page, q: string, selector = '#list-q') {
  const url = page.url();
  await page.goto('/ru/agent');
  await page.goBack();
  await keysReady(page);
  await expect(page).toHaveURL(url);
  await expect(page.locator(selector)).toHaveValue(q);
}

async function verifyPair(page: Page, path: string, selector: string, names: string[], q: string, miss = mark()) {
  await page.goto('/ru/agent/' + path);
  await keysReady(page);
  const rows = page.locator(selector);
  const first = rows.filter({ hasText: names[0]! });
  const second = rows.filter({ hasText: names[1]! });
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  await find(page, q);
  await expect(first).toBeVisible();
  await expect(second).toHaveCount(0);
  await returnToSearch(page, q);
  await expect(first).toBeVisible();
  await expect(second).toHaveCount(0);
  await find(page, miss);
  await expect(rows).toHaveCount(0);
  await expect(page.locator('form:has(#list-q)').getByRole('status')).toContainText('Совпадений нет');
  await find(page, '');
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
}

test.describe('Управляющий двумя пространствами', () => {
  test.use({ storageState: storageStateOf('l2') });

  test('p086. Закрытое пространство не видно, ноль совпадений не закрывает страницу', async ({ page }) => {
    const prefix = mark();
    const codes = ['one', 'two', 'closed'].map(key => prefix + '_' + key);
    await dbTransaction(async query => {
      await query(`insert into hdk_spaces (code, max_audience, approval_policy, position)
          select c, 'internal', '{"steps":1,"self_publish":true}', 90 from unnest($1::text[]) c`, [codes]);
      await query(`insert into hdk_space_translations (space_id, locale, name)
          select space_id, 'ru', 'Отдел ' || code from hdk_spaces where code = any($1)`, [codes]);
      await query(`insert into hdk_space_members (space_id, user_id, level)
          select space_id, u.id, 5 from hdk_spaces cross join auth."user" u
          where code = any($1) and u.email = $2`, [codes.slice(0, 2), staffAccount('l2').email]);
      await query(`insert into hdk_reusable_blocks (space_id, name, audience, original_locale)
        select space_id, 'Регламент ' || code, 'internal', 'ru' from hdk_spaces where code = any($1)`, [codes]);
      await query(`with tree as (
        insert into hdk_sections (space_id, position)
          select space_id, n from hdk_spaces cross join generate_series(10,55) n
          where code = $1 or (code = $2 and n = 55) returning section_id, space_id, position
      ) insert into hdk_section_translations (section_id, locale, name, slug)
        select section_id, 'ru', 'Раздел ' || code || tree.position, 's-' || tree.position
        from tree join hdk_spaces using (space_id)`, [codes[0], codes[2]]);
    });
    try {
      await page.goto('/ru/agent/kb/spaces');
      await keysReady(page);
      const rows = page.getByTestId('kb-spaces').locator('[data-space]').filter({ hasText: prefix });
      await expect(rows).toHaveCount(2);
      await expect(rows.filter({ hasText: codes[2]! })).toHaveCount(0);
      await find(page, codes[0]!);
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText(codes[0]!);
      await returnToSearch(page, codes[0]!);
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText(codes[0]!);
      await find(page, codes[2]!);
      await expect(rows).toHaveCount(0);
      await expect(page.getByRole('search').getByRole('status')).toContainText('Совпадений нет');
      await find(page, '');
      await expect(rows).toHaveCount(2);
      await test.step('p091. Поле находит разрешённые блоки и исключает блок из закрытого пространства', async () => {
        await page.goto('/ru/agent/kb/blocks');
        await keysReady(page);
        const blocks = page.locator('[data-block]').filter({ hasText: prefix });
        await find(page, 'Регламент ' + prefix);
        await expect(blocks).toHaveCount(2);
        await expect(blocks.filter({ hasText: codes[2]! })).toHaveCount(0);
        await find(page, codes[2]!);
        await expect(page.locator('[data-block]')).toHaveCount(0);
      });
      await test.step('p089 и p090. Отбор разделов внутри группы, смена пространства и сброс ID', async () => {
        const label = 'Раздел ' + codes[0] + '55';
        const excluded = 'Раздел ' + codes[2] + '55';
        const [chosen] = await dbRows<{ section_id: string }>('select section_id from hdk_section_translations where name = $1', [label]);
        for (const [path, space, section] of [
          ['/ru/agent/kb', '#kb-space', '#kb-section'],
          ['/ru/agent/kb/new', '#kb-new-space', '#kb-new-section'],
        ] as const) {
          await page.goto(path + '?space=' + codes[0]);
          await keysReady(page);
          const parent = page.locator(space);
          const field = page.locator(section);
          await expect(parent).toHaveValue(codes[0]!);
          await expect(parent.locator(`option[value="${codes[2]}"]`)).toHaveCount(0);
          await pickBeyondFirstPage(field, chosen!.section_id, label, excluded);
          await field.selectOption(chosen!.section_id);
          await parent.selectOption(codes[1]!);
          await expect(field).toHaveValue('');
          await expect(field.locator('option')).toHaveCount(1);
        }
      });
      await test.step('p165. Процессы только управляемого пространства в проверке документов', async () => {
        const { pick, ids } = await moduleList();
        try {
          await page.goto('/ru/agent/metrics/documents?tab=review');
          await keysReady(page);
          const workspace = page.locator('[data-workspace]');
          await workspace.locator('summary').filter({ hasText: 'Языки и процессы' }).click();
          const summaries = workspace.locator('details details > summary');
          await expect(summaries.filter({ hasText: codes[2]! })).toHaveCount(0);
          const summary = summaries.filter({ hasText: codes[0]! });
          await summary.click();
          await pick(summary.locator('..').locator('select[name=moduleId]'));
        } finally {
          await dbRows('delete from hdr_product_modules where module_id = any($1)', [ids]);
        }
      });
    } finally {
      await dbTransaction(async query => {
        await query('delete from hdk_sections where space_id in (select space_id from hdk_spaces where code = any($1))', [codes]);
        await query('delete from hdk_reusable_blocks where space_id in (select space_id from hdk_spaces where code = any($1))', [codes]);
        await query('delete from hdk_space_members where space_id in (select space_id from hdk_spaces where code = any($1))', [codes]);
        await query('delete from hdk_space_translations where space_id in (select space_id from hdk_spaces where code = any($1))', [codes]);
        await query('delete from hdk_spaces where code = any($1)', [codes]);
      });
    }
  });
});

test.describe('Доска клиента', () => {
  test.use({ storageState: CLIENT_STATE });

  test('p137. Двадцать строк, следующая страница, возврат и сброс без чужой идеи на проверке', async ({ page }) => {
    const id = mark();
    const email = id + '@ideas.invalid';
    await dbTransaction(async query => {
      await query(`insert into auth."user" (name, email, "emailVerified") values ($1, $2, false)`, [id, email]);
      await query(`insert into hdu_memberships (org_id, user_id, role, source)
        select o.org_id, u.id, 'client_user', 'smartup' from hdu_organizations o cross join auth."user" u
        where o.name = 'ACME Trade' and u.email = $1 limit 1`, [email]);
      await query(`with ideas as (
        insert into hdi_ideas (org_id, author_id, author_name, original_locale, status, published_on)
          select m.org_id, u.id, u.name, 'ru', case when n = 0 then 'pending_review' else 'open' end,
          case when n > 0 then now() end from hdu_memberships m join auth."user" u on u.id = m.user_id
          cross join generate_series(0, 21) n where u.email = $1 returning idea_id, number, status
      ) insert into hdi_idea_translations (idea_id, locale, title, body, source_hash)
        select idea_id, 'ru', $2 || case when status = 'open' then ' видимая ' else ' скрытая ' end || number,
        'Предложение', repeat('a', 64) from ideas`, [email, id]);
    });
    await page.goto('/ru/ideas?tab=new');
    const rows = page.locator('li[data-idea]');
    await expect(rows.first()).toBeVisible();
    await find(page, id, '#ideas-q');
    await expect(rows).toHaveCount(20);
    await expect(page.getByTestId('ideas-board')).not.toContainText('скрытая');
    const firstPage = await rows.evaluateAll(items => items.map(row => row.getAttribute('data-idea')));
    await page.locator('a[href*="/ideas?"][href*="after="]').click();
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(id + ' видимая');
    expect(new Set([...firstPage, await rows.getAttribute('data-idea')]).size).toBe(21);
    const listUrl = page.url();
    await rows.getByRole('link').first().click();
    await expect(page).toHaveURL(/\/ideas\/\d+/);
    await page.goBack();
    await expect(page).toHaveURL(listUrl);
    await expect(rows).toHaveCount(1);
    await find(page, id + ' скрытая', '#ideas-q');
    await expect(page.getByTestId('ideas-empty')).toBeVisible();
    expect(new URL(page.url()).searchParams.has('after')).toBe(false);
    await find(page, '', '#ideas-q');
    expect(new URL(page.url()).searchParams.get('tab')).toBe('new');
    await expect(rows).toHaveCount(20);
  });
});

test.describe('Рабочее место администратора', () => {
  test.use({ storageState: storageStateOf('admin') });

  test('p051. Поиск по тексту благодарности исключает обычное сообщение с теми же словами', async ({ page }) => {
    const ticketId = await ticket();
    const id = mark();
    const names = ['Спасибо за заказ ' + id, 'Спасибо за счёт ' + id];
    await dbRows(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_thanks)
      select t.org_id, t.ticket_id, t.author_id, 'client', body, thanks
      from hdt_tickets t cross join (values ($2, true), ($3, true), ($2 || ' контроль', false)) m(body, thanks)
      where t.ticket_id = $1`, [ticketId, ...names]);
    await page.goto('/ru/agent/queues/thanks');
    await keysReady(page);
    const rows = page.locator('li[data-number]').filter({ hasText: id });
    await expect(rows).toHaveCount(2);
    await find(page, 'заказ ' + id);
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(names[0]!);
    await expect(rows).not.toContainText('контроль');
    await returnToSearch(page, 'заказ ' + id);
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(names[0]!);
    await find(page, mark());
    await expect(page.locator('li[data-number]')).toHaveCount(0);
    await find(page, '');
    await expect(rows).toHaveCount(2);
  });

  test('p054. У журнала точный ID объекта, сброс и возврат сохраняют тип', async ({ page }) => {
    const id = mark();
    const keys = [id + '1', id + '2'];
    await dbRows(`insert into hdc_audit_log (actor_type, action, object_type, object_id)
      select 'system', 'org.provisioned', 'organization', k from unnest($1::text[]) k`, [keys]);
    await page.goto('/ru/agent/settings/audit?type=organization');
    await keysReady(page);
    const rows = page.locator('main tbody tr').filter({ hasText: id });
    await expect(rows).toHaveCount(2);
    const field = page.locator('#audit-object');
    await page.keyboard.press('F3');
    await expect(field).toBeFocused();
    for (const [query, count] of [[keys[0]!, 1], [id + '3', 0], ['', 2]] as const) {
      await field.fill(query);
      await field.press('Enter');
      await expect.poll(() => new URL(page.url()).searchParams.get('object')).toBe(query);
      await expect(rows).toHaveCount(count);
      if (count === 1) await expect(rows).toContainText(keys[0]!);
      expect(new URL(page.url()).searchParams.get('type')).toBe('organization');
    }
    await page.goBack();
    await expect.poll(() => new URL(page.url()).searchParams.get('object')).toBe(id + '3');
    await expect(field).toHaveValue(id + '3');
    await expect(rows).toHaveCount(0);
  });

  test('p059. У AI-сотрудника ищется имя, служебный адрес не участвует', async ({ page }) => {
    const id = mark();
    const names = ['Экспорт ' + id, 'Импорт ' + id];
    await dbTransaction(async query => {
      await query(`insert into auth."user" (name, email, "emailVerified") values ($1, $2, false)`, [id, id + '@bot.invalid']);
      await query(`insert into hdu_staff (user_id, role) select id, 'agent_bot' from auth."user" where email = $1`, [id + '@bot.invalid']);
      await query(`insert into hda_agent_tokens (name, staff_user_id, token_hash, token_last4, tools, allowed_ips, expires_at)
        select n, u.id, replace(uuidv7()::text,'-','') || replace(uuidv7()::text,'-',''), 'zz99',
        '{search_tickets}', '{192.0.2.123/32}', now() + interval '1 hour'
        from unnest($1::text[]) n cross join auth."user" u where email = $2`, [names, id + '@bot.invalid']);
    });
    await verifyPair(page, 'settings/agents', '[data-agent-token-row]', names, names[0]!, '192.0.2.123');
  });

  test('p066. Почтовая очередь отличает адреса, не ищет в письме и сохраняет шаблон', async ({ page }) => {
    const ticketId = await ticket();
    const id = mark();
    const body = mark();
    const addresses = [id + '-one@queue.invalid', id + '-two@queue.invalid'];
    await dbRows(`insert into hdn_outbox (ticket_id, channel, recipient_kind, recipient, template, payload, status, attempts, sent_on)
      select $1, 'email', 'oncall', address, 'ticket_reply', $3, 'sent', 1, now() from unnest($2::text[]) address`,
      [ticketId, addresses, JSON.stringify({ template: 'ticket_reply', body })]);
    await page.goto('/ru/agent/settings/mail/queue?template=ticket_reply');
    await keysReady(page);
    const rows = page.locator('[data-queue-entry]:visible').filter({ hasText: id });
    await expect(rows).toHaveCount(2);
    await find(page, addresses[0]!, '#queue-q');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(addresses[0]!);
    await returnToSearch(page, addresses[0]!, '#queue-q');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(addresses[0]!);
    for (const miss of [id + '-oen@queue.invalid', body]) {
      await find(page, miss, '#queue-q');
      await expect(page.locator('[data-queue-entry]')).toHaveCount(0);
    }
    await find(page, '', '#queue-q');
    await expect(rows).toHaveCount(2);
    expect(new URL(page.url()).searchParams.get('template')).toBe('ticket_reply');
  });

  test('p076. Подбор модуля с фильтром переводов и копия из скрытого модуля', async ({ page }) => {
    const { prefix, label, passive, chosen, current, ids } = await moduleList();
    try {
      await dbRows(`insert into hdr_reply_templates (shortcut, title, body, module_id, is_enabled) values
        ($1 || '-one', 'Первый', '{"ru":"Текст","en":"Text"}', $2, false),
        ($1 || '-two', 'Второй', '{"ru":"Текст","en":"Text","uz":"Matn"}', $2, true),
        ($1 || '-old', 'Прежний', '{"ru":"Текст"}', $3, true)`, [prefix, chosen.module_id, current.module_id]);
      await page.goto('/ru/agent/settings/templates?q=/' + prefix);
      await keysReady(page);
      const rows = page.locator('main tbody tr').filter({ hasText: '/' + prefix });
      await expect(rows).toHaveCount(3);
      const field = page.locator('#templates-module');
      await expect(field.locator('option[value="' + current.module_id + '"]')).toContainText(current.code + ' (скрыт)');
      await pickBeyondFirstPage(field, chosen.module_id, label, passive, { keep: true });
      const translation = page.locator('#templates-translation');
      await translation.selectOption('uz');
      await page.locator('form:has(#templates-q) button[type=submit]').click();
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText('/' + prefix + '-one');
      await expect(field).toHaveValue(chosen.module_id);
      await expect(translation).toHaveValue('uz');
      await page.locator('form:has(#templates-q) + div a').click();
      await expect(page.locator('#templates-q')).toHaveValue('');
      await expect(field).toHaveValue('');
      await expect(translation).toHaveValue('');
      await expect(rows).toHaveCount(3);
      await rows.filter({ hasText: '/' + prefix + '-old' }).locator('a[href*="copy="]').click();
      const copy = page.locator('#tpl-new-module');
      await expect(copy).toHaveValue('');
      await expect(copy.locator('option[value="' + current.module_id + '"]')).toHaveCount(0);
      await expect(page.locator('[name=isEnabled]')).not.toBeChecked();
    } finally {
      await dbTransaction(async query => {
        await query('delete from hdr_reply_templates where module_id = any($1)', [ids]);
        await query('delete from hdr_product_modules where module_id = any($1)', [ids]);
      });
    }
  });

  test('p075. Сброс поиска возвращает оба тега, отмена удаления не меняет записи', async ({ page }) => {
    const id = mark();
    const names = ['Оплата ' + id, 'Доставка ' + id];
    await dbRows("insert into hdr_tags (name, color) values ($1, 'blue'), ($2, 'teal')", names);
    try {
      await verifyPair(page, 'settings/tags', '[data-tag-row]', names, names[0]!);
      await find(page, id);
      await page.locator('#tag-filter-color').selectOption('blue');
      await expect(page.locator('[data-tag-row]')).toHaveCount(1);
      await page.locator('#tag-sort').selectOption('popular');
      await expect.poll(() => new URL(page.url()).searchParams.get('sort')).toBe('popular');
      await expect(page.locator('#list-q')).toHaveValue(id);
      await expect(page.locator('#tag-filter-color')).toHaveValue('blue');
      await expect(page.locator('[data-tag-row]')).toContainText(names[0]!);
      await page.locator('form:has(#tag-sort)').getByRole('link').click();
      await expect(page.locator('#list-q')).toHaveValue('');
      await expect(page.locator('#tag-filter-color')).toHaveValue('');
      await expect(page.locator('#tag-sort')).toHaveValue('');
      await expect(page.locator('[data-tag-row]').filter({ hasText: names[1]! })).toBeVisible();
      await page.locator('[data-tag-row]').filter({ hasText: names[0]! }).getByRole('button', { name: /Удалить/ }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();
      await page.reload();
      await expect(page.locator('[data-tag-row]').filter({ hasText: id })).toHaveCount(2);
    } finally {
      await dbRows('delete from hdr_tags where name = any($1)', [names]);
    }
  });

  test('p101. Допустимое и запрещённое написание возвращают нужный термин', async ({ page }) => {
    const id = mark();
    const term = 'Счёт ' + id;
    const variants = ['Баланс ' + id, 'Дебет ' + id];
    await dbRows(`insert into hdk_glossary_terms (terms, allowed, forbidden) values
      ($1, $2, $3), ($4, '{}', '{}')`, [JSON.stringify({ ru: term }), JSON.stringify({ ru: [variants[0]] }),
      JSON.stringify({ ru: [variants[1]] }), JSON.stringify({ ru: 'Счета ' + id })]);
    await page.goto('/ru/agent/kb/glossary');
    await keysReady(page);
    const rows = page.locator('[data-term]').filter({ hasText: id });
    await expect(rows).toHaveCount(2);
    for (const variant of variants) {
      await find(page, variant, '#glossary-q');
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText(term);
    }
    await returnToSearch(page, variants[1]!, '#glossary-q');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(term);
    await find(page, mark(), '#glossary-q');
    await expect(page.locator('[data-term]')).toHaveCount(0);
    await find(page, '', '#glossary-q');
    await expect(rows).toHaveCount(2);
  });

  test('p067. Названия правил и отсутствие результата при непустом справочнике', async ({ page }) => {
    const id = mark();
    const names = ['Доставка ' + id, 'Оплата ' + id];
    await dbRows(`insert into hdw_rules (name, event, actions, order_no, is_enabled)
      select n, 'ticket_created', '[{"action":"set_queue","queue":"care"}]', 100, false from unnest($1::text[]) n`, [names]);
    try {
      await verifyPair(page, 'settings/rules', '[data-rule]', names, names[0]!);
    } finally {
      await dbRows('delete from hdw_rules where name = any($1)', [names]);
    }
  });

  test('p070. По коду сервера не исправляется опечатка, скрытый идентификатор не ищется', async ({ page }) => {
    const id = mark();
    const key = id.replace(/[0-9]/g, digit => String.fromCharCode(103 + Number(digit)));
    const codes = ['north' + key, 'south' + key];
    const names = ['Сервер 1 ' + id, 'Сервер 2 ' + id];
    const hidden = mark();
    await dbRows(`insert into hdu_servers (name, code, base_url, issuer, oauth_client_id, oauth_client_secret, state)
      select name, code, 'https://' || code || '.invalid', 'https://' || code || '.invalid', $3, 'v1.aXY.dGFn.ZGF0YQ', 'passive'
      from unnest($1::text[], $2::text[]) pair(name, code)`, [names, codes, hidden]);
    try {
      await verifyPair(page, 'settings/servers', 'main tbody tr', names, codes[0]!, 'nroth' + key);
      await find(page, hidden);
      await expect(page.locator('main tbody tr')).toHaveCount(0);
    } finally {
      await dbRows('delete from hdu_servers where code = any($1)', [codes]);
    }
  });

  test('p079. Вебхуки ищутся по переводу события и коду без отправки', async ({ page }) => {
    const id = mark();
    const names = ['Вход ' + id, 'Выход ' + id];
    await dbRows(`insert into hdw_webhook_endpoints (name, url, events, is_enabled)
        values ($1, 'https://one.invalid/in', '{ticket_created}', false),
               ($2, 'https://two.invalid/in', '{status_changed}', false)`, names);
    try {
      await verifyPair(page, 'settings/webhooks', '[data-webhook]', names, 'Обращение создано');
      await find(page, 'ticket_created');
      await expect(page.locator('[data-webhook]').filter({ hasText: names[0]! })).toBeVisible();
      await expect(page.locator('[data-webhook]').filter({ hasText: names[1]! })).toHaveCount(0);
    } finally {
      await dbRows('delete from hdw_webhook_endpoints where name = any($1)', [names]);
    }
  });

  test('p091. Видимая аудитория блока отличает внутренний текст от клиентского', async ({ page }) => {
    const id = mark();
    const names = ['Выдача ' + id, 'Заказ ' + id];
    await dbRows(`insert into hdk_reusable_blocks (space_id, name, audience, original_locale)
      select space_id, case when code = 'internal' then $1 else $2 end,
        case when code = 'internal' then 'internal' else 'clients' end, 'ru'
      from hdk_spaces where code in ('internal', 'clients')`, names);
    try {
      await verifyPair(page, 'kb/blocks', '[data-block]', names, 'Только сотрудникам');
    } finally {
      await dbRows('delete from hdk_reusable_blocks where name = any($1)', [names]);
    }
  });

  test('p057. Имя и номер сотрудника Verifix с очисткой и без исправления цифр', async ({ page }) => {
    const name = 'Сотрудник ' + mark();
    const employeeId = String(Date.now());
    const email = mark() + '@directory.invalid';
    const [person] = await dbRows<{ id: string }>(`with person as (
        insert into auth."user" (name, email, "emailVerified") values ($1, $2, false) returning id
      ), staff as (
        insert into hdu_staff (user_id, role) select id, 'agent_l1' from person
      ) insert into hdu_staff_hrm (user_id, employee_id, linked_by)
        select person.id, $3, u.id from person cross join auth."user" u where u.email = $4 returning user_id as id`,
      [name, email, employeeId, staffAccount('admin').email]);
    try {
      await page.goto('/ru/agent/settings/hrm');
      await keysReady(page);
      const rows = page.locator('[data-hrm-user]');
      const target = page.locator('[data-hrm-user="' + person!.id + '"]');
      await find(page, name);
      await expect(rows).toHaveCount(1);
      await expect(target).toContainText(name);
      await find(page, employeeId + '0');
      await expect(rows).toHaveCount(0);
      await find(page, employeeId);
      await expect(rows).toHaveCount(1);
      await expect(target).toContainText(employeeId);
      await find(page, '');
      await expect(target).toBeVisible();
      await expect(rows.filter({ hasText: staffAccount('l2').email })).toBeVisible();
    } finally {
      await dbTransaction(async query => {
        await query('delete from hdu_staff_hrm where user_id = $1', [person!.id]);
        await query('delete from auth."user" where id = $1', [person!.id]);
      });
    }
  });

  test('p057. Поиск HRM по роли и адресу, пустая выдача и сброс', async ({ page }) => {
    await page.goto('/ru/agent/settings/hrm');
    await keysReady(page);
    const rows = page.locator('[data-hrm-user]');
    const first = rows.filter({ hasText: staffAccount('l1').email });
    const second = rows.filter({ hasText: staffAccount('l2').email });
    await expect(first).toBeVisible();
    await expect(second).toBeVisible();
    await find(page, 'Первая линия');
    await expect(first).toBeVisible();
    await expect(second).toHaveCount(0);
    await find(page, staffAccount('l2').email);
    await expect(rows).toHaveCount(1);
    await expect(second).toBeVisible();
    await find(page, mark());
    await expect(rows).toHaveCount(0);
    await find(page, '');
    await expect(first).toBeVisible();
    await expect(second).toBeVisible();
  });

  test('p073. Часовой пояс из второй порции в редакторе рабочей недели', async ({ page }) => {
    await page.goto('/ru/agent/settings/sla?tab=calendar');
    await keysReady(page);
    const field = page.locator('form[data-week-editor] #field-timeZone');
    const zone = 'Pacific/Tahiti';
    await pickBeyondFirstPage(field, zone, zone, 'Pacific/' + mark());
  });

  test('p057, p073, p074. Первая линия не видит поля административных настроек', async ({ browser }) => {
    const l1 = await browser.newPage({ storageState: storageStateOf('l1') });
    try {
      for (const path of ['hrm', 'sla', 'staff']) {
        const response = await l1.goto('/ru/agent/settings/' + path);
        expect(response!.status()).toBeLessThan(500);
        await expect(l1.locator('[data-hrm-user], #field-timeZone, #staff-role-filter')).toHaveCount(0);
      }
    } finally {
      await l1.close();
    }
  });

  test('p074. Поиск по подписи роли отличает первую линию от второй', async ({ page }) => {
    await page.goto('/ru/agent/settings/staff');
    await keysReady(page);
    const rows = page.locator('[data-staff]');
    const first = rows.filter({ hasText: staffAccount('l1').email });
    const second = rows.filter({ hasText: staffAccount('l2').email });
    await expect(first).toBeVisible();
    await expect(second).toBeVisible();
    await find(page, 'Первая линия');
    await expect(first).toBeVisible();
    await expect(second).toHaveCount(0);
    await returnToSearch(page, 'Первая линия');
    await expect(first).toBeVisible();
    await expect(second).toHaveCount(0);
    await find(page, mark());
    await expect(rows).toHaveCount(0);
    await expect(page.getByRole('search').getByRole('status')).toContainText('Совпадений нет');
    await find(page, '');
    await expect(first).toBeVisible();
    await expect(second).toBeVisible();
    const role = page.locator('#staff-role-filter');
    const flag = page.locator('#staff-flag');
    if (!await role.isVisible()) await page.locator('button[aria-controls=staff-filters]').click();
    await role.selectOption('agent_l1');
    await expect(first).toBeVisible();
    await expect(second).toHaveCount(0);
    await flag.selectOption('on');
    await expect.poll(() => new URL(page.url()).searchParams.get('flag')).toBe('on');
    await page.locator('a[data-scope=pending]').click();
    await expect(flag).toHaveCount(0);
    await expect(role).toHaveValue('agent_l1');
    await expect(rows).toHaveCount(0);
    await page.locator('a[data-scope=all]').click();
    await expect(flag).toHaveValue('');
    await role.selectOption('');
    await expect(first).toBeVisible();
    await expect(second).toBeVisible();
  });
});
