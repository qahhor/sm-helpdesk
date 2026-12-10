import { type Browser, expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { staffAccount, storageStateOf } from './helpers/staff';

// Блокировка черновика (веха K1, задача 3; KB-45; решение 0203). Два сотрудника в двух браузерах: второй видит, кто
// правит, и просит передать черновик; первый видит просьбу при следующем сигнале (до 30 секунд) и передаёт его.
// Закрытая вкладка держателя освобождает черновик по истечении блокировки: 2 минуты тест не ждёт, срок строки
// блокировки сдвигается в базе, как если бы они прошли.

const editorArea = (page: Page) => page.locator('.doc-editor');
const saveStatus = (page: Page) => page.getByTestId('save-status');
const tag = () => Math.random().toString(36).slice(2, 8);

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место на ноутбуке');
});

async function open(browser: Browser, key: 'l1' | 'l2' | 'admin'): Promise<Page> {
  const context = await browser.newContext({ storageState: storageStateOf(key) });
  return context.newPage();
}

/** Черновик, который правит первая линия: создан и сохранён, блокировка взята первым сохранением. */
async function heldBy(page: Page): Promise<number> {
  await page.goto('/ru/agent/solutions/new');
  await page.getByLabel('Заголовок').fill(`Черновик с блокировкой ${tag()}`);
  await page.getByRole('button', { name: 'Создать' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  const number = Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
  await editorArea(page).locator(':scope > p').first().click();
  await page.keyboard.type('Текст первой линии');
  await expect(saveStatus(page)).toHaveText(/Сохранено в/, { timeout: 15_000 });
  return number;
}

test('two staff in two browsers: the second sees who edits and asks for the draft, the first hands it over', async ({ browser }) => {
  test.setTimeout(120_000);
  const first = await open(browser, 'l1');
  const number = await heldBy(first);
  const second = await open(browser, 'l2');
  await second.goto(`/ru/agent/solutions/${number}`);
  const banner = second.getByTestId('lock-banner');
  await expect(banner).toHaveAttribute('data-lock', 'other');
  await expect(banner).toContainText(`Правит ${staffAccount('l1').name} с`);
  await expect(editorArea(second)).toHaveAttribute('contenteditable', 'false');
  await banner.getByRole('button', { name: 'Попросить передать' }).click();
  await expect(banner).toContainText('Просьба отправлена');

  // Просьба приходит со следующим сигналом редактора (раз в 30 секунд).
  const incoming = first.getByTestId('lock-banner');
  await expect(incoming).toHaveAttribute('data-lock', 'request', { timeout: 45_000 });
  await expect(incoming).toContainText(`${staffAccount('l2').name} просит передать черновик.`);
  // Первая линия дописывает и сразу передаёт, до автосохранения: "Передать" сначала сохраняет (проверка K1-K2, F3, M4).
  await editorArea(first).locator(':scope > p').first().click();
  await first.keyboard.press('End');
  await first.keyboard.type(' перед передачей');
  await incoming.getByRole('button', { name: 'Передать' }).click();
  // У первой линии черновик теперь чужой; текст перед передачей сохранён.
  await expect(first.getByTestId('lock-banner')).toHaveAttribute('data-lock', 'other', { timeout: 15_000 });
  await expect(first.getByTestId('lock-banner')).toContainText(`Правит ${staffAccount('l2').name} с`);

  // Вторая линия получает черновик без перезагрузки руками и правит его.
  await expect(editorArea(second)).toHaveAttribute('contenteditable', 'true', { timeout: 15_000 });
  await expect(editorArea(second)).toContainText('Текст первой линии перед передачей');
  await editorArea(second).locator(':scope > p').first().click();
  await second.keyboard.press('End');
  await second.keyboard.type(' и правка второй линии');
  await expect(saveStatus(second)).toHaveText(/Сохранено в/, { timeout: 15_000 });
  const [row] = await dbRows<{ n: number }>(`select count(*)::int as n from hdc_audit_log where action = 'kb.lock_handed_over' and object_id = (select article_id::text from hdk_articles where number = $1)`, [number]);
  expect(row?.n).toBe(1);
  await first.context().close();
});

test('closing the holder tab frees the lock after the timeout', async ({ browser }) => {
  const first = await open(browser, 'l1');
  const number = await heldBy(first);
  await first.context().close();
  const second = await open(browser, 'l2');
  await second.goto(`/ru/agent/solutions/${number}`);
  await expect(second.getByTestId('lock-banner')).toHaveAttribute('data-lock', 'other');
  // Две минуты без сигнала: срок блокировки прошёл.
  await dbRows(`update hdk_draft_locks set expires_at = now() - interval '1 second' where article_id = (select article_id from hdk_articles where number = $1)`, [number]);
  await second.reload();
  await expect(second.getByTestId('lock-banner')).toHaveCount(0);
  await editorArea(second).locator(':scope > p').first().click();
  await second.keyboard.press('End');
  await second.keyboard.type(' после истечения');
  await expect(saveStatus(second)).toHaveText(/Сохранено в/, { timeout: 15_000 });
  const [lock] = await dbRows<{ user_id: string }>(`select user_id from hdk_draft_locks where article_id = (select article_id from hdk_articles where number = $1)`, [number]);
  expect(lock?.user_id).toBeTruthy();
  await second.context().close();
});

test('the former holder whose lock was taken gets a read-only editor with an explanation', async ({ browser }) => {
  // Проверка K1-K2, F5: после ответа "занято" текст больше не уходит только в браузер незаметно.
  const first = await open(browser, 'l1');
  const number = await heldBy(first);
  // Блокировка истекла, и её взял другой сотрудник (он ещё ничего не сохранил): так её берёт его открытый редактор.
  const [l2User] = await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [staffAccount('l2').email]);
  await dbRows(
    `update hdk_draft_locks set user_id = $2, expires_at = now() + interval '2 minutes' where article_id = (select article_id from hdk_articles where number = $1)`,
    [number, l2User!.id],
  );
  // Прежний держатель пишет дальше: сохранение отвечает "занято".
  await editorArea(first).locator(':scope > p').first().click();
  await first.keyboard.press('End');
  await first.keyboard.type(' первая линия');
  await expect(editorArea(first)).toHaveAttribute('contenteditable', 'false', { timeout: 15_000 });
  await expect(first.getByTestId('lock-lost')).toContainText('Черновик теперь правит');
  await expect(first.getByTestId('lock-lost')).toContainText('сохранены только в этом браузере');
  await first.context().close();
});

test('the space manager releases a lock held by another author; the holder sees it in the editor', async ({ browser }) => {
  // Решение владельца 0220, пункт 5; решение 0209. Управляющий пространством (администратор, уровень 5) снимает
  // блокировку первой линии с записью в журнал; держатель узнаёт об этом со следующим сигналом редактора (до 30 секунд).
  test.setTimeout(120_000);
  const first = await open(browser, 'l1');
  const number = await heldBy(first);
  // Вторая линия (автор, не управляющий) кнопки снятия не видит.
  const author = await open(browser, 'l2');
  await author.goto(`/ru/agent/solutions/${number}`);
  await expect(author.getByTestId('lock-banner')).toHaveAttribute('data-lock', 'other');
  await expect(author.getByRole('button', { name: 'Снять блокировку' })).toHaveCount(0);
  await author.context().close();

  const manager = await open(browser, 'admin');
  await manager.goto(`/ru/agent/solutions/${number}`);
  const banner = manager.getByTestId('lock-banner');
  await expect(banner).toContainText(`Правит ${staffAccount('l1').name} с`);
  // Подтверждение общим окном (план UX8, решение 8): заголовок называет держателя.
  await banner.getByRole('button', { name: 'Снять блокировку' }).click();
  const confirm = manager.getByRole('dialog', { name: `Снять блокировку ${staffAccount('l1').name}?` });
  await expect(confirm).toContainText('останутся только в его браузере');
  await confirm.getByRole('button', { name: 'Снять блокировку' }).click();
  // Черновик свободен: страница открывается для правки.
  await expect(manager.getByTestId('lock-banner')).toHaveCount(0, { timeout: 15_000 });
  await expect(editorArea(manager)).toHaveAttribute('contenteditable', 'true');
  const [audit] = await dbRows<{ n: number; holder: string }>(
    `select count(*)::int as n, max(diff ->> 'holder') as holder from hdc_audit_log where action = 'kb.lock_force_released' and object_id = (select article_id::text from hdk_articles where number = $1)`,
    [number],
  );
  expect(audit?.n).toBe(1);

  // Держатель видит, кто снял блокировку, и редактор у него только для чтения.
  const released = first.getByTestId('lock-released');
  await expect(released).toContainText(`Блокировку черновика снял ${staffAccount('admin').name}`, { timeout: 45_000 });
  await expect(editorArea(first)).toHaveAttribute('contenteditable', 'false');

  // Управляющий правит черновик сам: блокировка теперь его.
  await editorArea(manager).locator(':scope > p').first().click();
  await manager.keyboard.press('End');
  await manager.keyboard.type(' и правка управляющего');
  await expect(saveStatus(manager)).toHaveText(/Сохранено в/, { timeout: 15_000 });
  const [lock] = await dbRows<{ email: string }>(
    `select u.email from hdk_draft_locks l join auth."user" u on u.id = l.user_id where l.article_id = (select article_id from hdk_articles where number = $1)`,
    [number],
  );
  expect(lock?.email).toBe(staffAccount('admin').email);
  await first.context().close();
  await manager.context().close();
});
