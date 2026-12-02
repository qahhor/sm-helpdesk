import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { enableQualityCheck } from './helpers/quality';
import { storageStateOf } from './helpers/staff';

// Проверка качества Claude (веха K5, поток В, задача 10; KB-10, UX-W-08, SK1 шаг 3; решения 11-15 плана K5): автор
// запускает проверку из панели "Замечания AI", фоновый процесс отвечает заглушкой модели (AI_STUB=1: замечания со
// второго блока по четвёртый), автор применяет одно предложение, отклоняет другое, правит блок третьего и видит "Блок
// изменён после проверки". Решения пишутся в журнал аудита. Настройку kb.ai_authoring_enabled включает помощник
// helpers/quality.ts.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});

const MODULE_CODE = 'e2e-kb-quality';
const tag = () => Math.random().toString(36).slice(2, 8);

/** Решение первой линии в "Для клиентов": три абзаца формы и шаг заполнены вводом в редакторе. */
async function writeSolution(page: Page, title: string): Promise<number> {
  await dbRows(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Склад (качество)", "uz": "Ombor (sifat)", "en": "Warehouse (quality)"}') on conflict (code) do nothing`, [MODULE_CODE]);
  await page.goto('/ru/agent/solutions/new');
  await page.getByLabel('Заголовок').fill(title);
  await page.getByLabel('Модуль').selectOption({ label: 'Склад (качество)' });
  await page.getByRole('button', { name: 'Создать' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  const editor = page.locator('.doc-editor');
  await editor.locator(':scope > p').first().click();
  await page.keyboard.type('Остаток не списывается при проведении');
  await editor.locator(':scope > p').nth(1).click();
  await page.keyboard.type('Период закрыт для изменений');
  await editor.locator('.node-step p').first().click();
  await page.keyboard.type('Откройте раздел Склад и проведите документ');
  await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  return Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
}

test('author runs the quality check, applies one suggestion, rejects another and sees a block changed after the check', async ({ browser }) => {
  test.setTimeout(180_000);
  await enableQualityCheck();
  const context = await browser.newContext({ storageState: storageStateOf('l1') });
  const page = await context.newPage();
  const number = await writeSolution(page, `Остаток не списывается ${tag()}`);
  const panel = page.getByTestId('quality-panel');
  await expect(panel).toContainText('Проверка ещё не запускалась.');
  const readiness = page.getByTestId('solution-review').locator('[data-item="quality"]');
  await expect(readiness).toHaveAttribute('data-ok', 'no');

  await panel.getByRole('button', { name: 'Проверить с Claude' }).click();
  await expect(panel.getByRole('status')).toHaveText('Проверка запущена.');
  // Фоновый процесс берёт задачу kb.quality, панель опрашивает отчёт сама.
  const findings = panel.locator('li[data-finding]');
  await expect(findings).toHaveCount(3, { timeout: 60_000 });
  await expect(panel).toHaveAttribute('data-state', 'ready');
  await expect(panel.getByRole('status')).toHaveText('Проверка готова.');
  // Замечание у второго блока: первый абзац формы. Пометка "AI, не проверено", предложение простым текстом.
  const [first, second, third] = [findings.nth(0), findings.nth(1), findings.nth(2)];
  await expect(first).toContainText('AI, не проверено');
  await expect(first).toContainText('Остаток не списывается при проведении. Так понятнее.');
  await expect(panel.locator('a')).toHaveCount(0);

  // "Перейти к блоку": курсор в блоке редактора.
  await first.getByRole('button', { name: 'Перейти к блоку' }).click();
  await expect(page.locator('.doc-editor')).toBeFocused();

  // Применить: текст блока заменён, автосохранение уносит его в черновик.
  await first.getByRole('button', { name: 'Применить' }).click();
  await expect(first).toHaveAttribute('data-status', 'applied');
  await expect(page.locator('.doc-editor > p').first()).toHaveText('Остаток не списывается при проведении. Так понятнее.');
  await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  // Отклонить второе.
  await second.getByRole('button', { name: 'Отклонить' }).click();
  await expect(second).toHaveAttribute('data-status', 'rejected');
  await expect(panel.getByRole('status')).toHaveText('Замечание отклонено.');

  // Блок третьего замечания (второй абзац формы) автор правит сам: применить уже нельзя.
  await page.locator('.doc-editor > p').nth(1).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' сейчас');
  await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  await third.getByRole('button', { name: 'Применить' }).click();
  await expect(third).toHaveAttribute('data-status', 'stale');
  await expect(third).toContainText('Блок изменён после проверки');
  await expect(page.locator('.doc-editor > p').nth(1)).toHaveText('Период закрыт для изменений сейчас');
  // Открытых замечаний к неизменённым блокам нет: пункт готовности выполнен.
  await expect(readiness).toHaveAttribute('data-ok', 'yes', { timeout: 15_000 });

  // После перезагрузки то же считает сервер.
  await page.reload();
  const again = page.getByTestId('quality-panel').locator('li[data-finding]');
  await expect(again.nth(0)).toHaveAttribute('data-status', 'applied');
  await expect(again.nth(1)).toHaveAttribute('data-status', 'rejected');
  await expect(again.nth(2)).toHaveAttribute('data-status', 'stale');
  await expect(again.nth(2).getByRole('button', { name: 'Применить' })).toHaveCount(0);
  const audit = await dbRows<{ decision: string }>(
    `select diff->>'decision' as decision from hdc_audit_log where action = 'kb.quality_finding_resolved' and object_id = (select article_id::text from hdk_articles where number = $1) order by created_on`,
    [number],
  );
  expect(audit.map((row) => row.decision)).toEqual(['applied', 'rejected']);
  await context.close();
});
