import type { Page } from '@playwright/test';

// Сдвиги вёрстки страницы без ввода пользователя (план TQ1, задачи А и Б): сумма значений layout-shift, как CLS
// Lighthouse в пределах одной загрузки. Наблюдатель ставится до загрузки страницы.

type Shift = { value: number; hadRecentInput: boolean; sources: { node?: Node | null }[] };

export async function watchLayoutShifts(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state = window as unknown as { __shifts: { value: number; nodes: string[] }[] };
    state.__shifts = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as unknown as Shift[])
        if (!entry.hadRecentInput)
          state.__shifts.push({
            value: entry.value,
            nodes: entry.sources.map((source) => (source.node instanceof Element ? `${source.node.tagName.toLowerCase()} ${source.node.textContent?.slice(0, 40) ?? ''}` : '')),
          });
    }).observe({ type: 'layout-shift', buffered: true });
  });
}

/** Сумма сдвигов после загрузки шрифтов и двух кадров; второй элемент: что сдвинулось, для сообщения об ошибке. */
export async function layoutShiftTotal(page: Page): Promise<[number, string]> {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))));
  const shifts = await page.evaluate(() => (window as unknown as { __shifts: { value: number; nodes: string[] }[] }).__shifts);
  return [shifts.reduce((sum, shift) => sum + shift.value, 0), shifts.map((shift) => `${shift.value.toFixed(3)}: ${shift.nodes.join(' | ')}`).join('; ')];
}
