import type { Page } from '@playwright/test';

/** Задерживает скрипты Next.js страницы, пока не вызвана возвращённая функция. */
export async function holdScripts(page: Page): Promise<() => void> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  // Только скрипты: стили тоже лежат в chunks и задерживают первую отрисовку.
  await page.route((url) => url.pathname.startsWith('/_next/static/chunks/') && url.pathname.endsWith('.js'), async (route) => {
    await gate;
    await route.continue();
  });
  return release;
}
