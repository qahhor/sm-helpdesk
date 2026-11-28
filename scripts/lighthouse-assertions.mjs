// Пороги и настройки Lighthouse после входа (план W10-ux, задача 7; решение 0197). Их читает проект Playwright
// lighthouse (tests/e2e/lighthouse.spec.ts), который входит клиентом и сотрудником и запускает lhci collect и assert.
// Числа из ТЗ: производительность 85 и доступность 95 (8.9), главное содержимое не позже 2,5 с, вёрстка не прыгает,
// отклик не дольше 200 мс (UX-C-16; INP в замере загрузки заменяет TBT, решение 0198).

/** Замеров на страницу: оценка по медиане. */
export const LIGHTHOUSE_RUNS = 3;

/** Пороги одним объектом: оценки категорий снизу, показатели сверху. */
export const THRESHOLDS = {
  'categories:performance': { minScore: 0.85 },
  'categories:accessibility': { minScore: 0.95 },
  'largest-contentful-paint': { maxNumericValue: 2500 },
  'cumulative-layout-shift': { maxNumericValue: 0.1 },
  'total-blocking-time': { maxNumericValue: 200 },
};

/**
 * Уровни по набору страниц. Кабинет клиента: всё ошибка. Рабочее место: доступность ошибка, остальное только
 * предупреждает до первых настоящих замеров (решение владельца 0188, пункт 4).
 * @param {'client' | 'agent'} set
 * @returns {Record<keyof typeof THRESHOLDS, ['error' | 'warn', Record<string, number | string>]>}
 */
export function assertionsFor(set) {
  /** @type {Record<string, ['error' | 'warn', Record<string, number | string>]>} */
  const result = {};
  for (const [key, limit] of Object.entries(THRESHOLDS)) {
    const level = set === 'client' || key === 'categories:accessibility' ? 'error' : 'warn';
    result[key] = [level, { ...limit, aggregationMethod: 'median' }];
  }
  return /** @type {Record<keyof typeof THRESHOLDS, ['error' | 'warn', Record<string, number | string>]>} */ (result);
}

/**
 * Настройки lhci для одного набора. Клиент: настройки Lighthouse по умолчанию (телефон, медленная 4G, процессор
 * медленнее в 4 раза: "телефон среднего класса в сети 4G" UX-C-16). Сотрудник: preset desktop (рабочее место открывают
 * с ноутбука, решение 0040, пункт 10). Кука сессии уходит заголовком (settings.extraHeaders), хранилище перед каждым
 * замером очищается, как у Lighthouse по умолчанию. Сервер не запускается: его держит webServer Playwright.
 * @param {{ set: 'client' | 'agent'; urls: string[]; chromePath: string; cookie?: string }} input
 */
export function lighthouseConfig({ set, urls, chromePath, cookie }) {
  return {
    ci: {
      collect: {
        url: urls,
        numberOfRuns: LIGHTHOUSE_RUNS,
        chromePath,
        settings: {
          chromeFlags: '--headless=new --no-sandbox',
          onlyCategories: ['performance', 'accessibility'],
          ...(set === 'agent' ? { preset: 'desktop' } : {}),
          ...(cookie ? { extraHeaders: { Cookie: cookie } } : {}),
        },
      },
      assert: { assertions: assertionsFor(set) },
    },
  };
}
