import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { clientTicket, main } from './helpers/agent-workplace';
import { storageStateOf } from './helpers/staff';
import { NOTICE_TIMEOUT, openSettledTicket } from './helpers/ticket-page';

// План U2, шаг U2-11б (холст "4 · Рабочее место", метки М4-М7): страница обращения сотрудника шире 1024 px.
// Переписка отдельными карточками по виду записи (заметка на жёлтой подложке без рамки, события линией
// с подписью посередине), поле ответа без видимых подписей "Куда пишем" и "Текст ответа" (они остаются
// для экранного доступа), скрепка, канал и "Ждём ответа клиента" одной строкой.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'вид страницы обращения на компьютере');
});
test.use({ storageState: storageStateOf('l1') });

test('страница обращения по холсту: переписка карточками, события линией, компактное поле ответа', async ({ page, browser }) => {
  const number = await clientTicket(browser, `Обращение U2 ${Date.now()}`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSettledTicket(page, number);
  const composer = main(page).getByRole('form', { name: 'Ответ по обращению' });
  await expect(composer).toHaveAttribute('data-ready', '');

  // Переписка не в общей карточке: у ленты нет своей подложки, описание клиента отдельной карточкой.
  const timeline = main(page).locator('[data-timeline]');
  await expect(timeline).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const description = timeline.locator('article').first();
  expect(Number.parseFloat(await description.evaluate((el) => getComputedStyle(el).borderTopLeftRadius))).toBeGreaterThan(0);
  expect(await description.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');

  // Поле ответа: подписи только для экранного доступа, поле находится по имени.
  for (const text of ['Куда пишем', 'Текст ответа']) {
    const box = await composer.getByText(text, { exact: true }).boundingBox();
    expect(box?.width ?? 0, text).toBeLessThanOrEqual(1);
  }
  await expect(composer.getByLabel('Текст ответа')).toBeVisible();
  // Скрепка и "Ждём ответа клиента" одной строкой, без пунктирной зоны перетаскивания.
  const [attach, wait] = await Promise.all([
    composer.getByRole('button', { name: 'Файл или скриншот' }).boundingBox(),
    composer.getByLabel('Ждём ответа клиента').boundingBox(),
  ]);
  expect(Math.abs((attach?.y ?? 0) + (attach?.height ?? 0) / 2 - ((wait?.y ?? 0) + (wait?.height ?? 0) / 2))).toBeLessThanOrEqual(8);
  // 340 по холсту плюс видимая подпись режима над полем (план HDT1, И5): строка 20 px и отступ 12 px.
  expect((await composer.boundingBox())?.height ?? 0).toBeLessThanOrEqual(372);

  // Заметка: жёлтая подложка без рамки.
  await composer.getByRole('radio', { name: 'Внутренняя заметка' }).check();
  await composer.getByLabel('Текст заметки').fill('Проверю настройки закрытого периода');
  await composer.getByRole('button', { name: 'Сохранить заметку' }).click();
  const note = timeline.locator('[data-internal]').last();
  await expect(note).toContainText('Проверю настройки закрытого периода', { timeout: NOTICE_TIMEOUT });
  await expect(note).toHaveCSS('border-top-width', '0px');
  expect(await note.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(await description.evaluate((el) => getComputedStyle(el).backgroundColor));

  // Событие (взял себе): строка с линиями по сторонам.
  await page.getByRole('button', { name: 'Взять себе' }).click();
  const event = timeline.locator('[data-event]').last();
  await expect(event).toBeVisible({ timeout: NOTICE_TIMEOUT });
  expect(await event.evaluate((el) => getComputedStyle(el, '::before').height)).toBe('1px');

  const axe = await new AxeBuilder({ page }).include('main').analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
});
