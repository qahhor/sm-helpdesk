import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// Браузерные тесты идут против собранного приложения (pnpm build, затем pnpm start).
// Три ширины экрана: телефон клиента, ноутбук агента и узкое окно, где меню агента сворачивается.
const PORT = 3100;
const baseURL = `http://localhost:${PORT}`;
// Каталог писем браузерных тестов. Его же читают помощники тестов.
export const MAIL_DIR = resolve('test-results/mail');
/** Секрет вебхука почты браузерных тестов: whsec_ и 24 байта в base64. */
export const E2E_WEBHOOK_SECRET = `whsec_${Buffer.alloc(24, 7).toString('base64')}`;
// Имя базы задаёт E2E_DB_NAME: параллельные рабочие копии одной машины не делят журнал миграций.
const E2E_DB = process.env.E2E_DB_NAME || 'hub_e2e';
/** Тот же адрес подключения, другая база. */
const withDatabase = (url: string, db: string): string => {
  const parsed = new URL(url);
  parsed.pathname = `/${db}`;
  return parsed.toString();
};

// База нужна проверке /api/ready. Адреса лежат в .env, базу из compose.yaml готовит tests/e2e/global-setup.ts.
// Путь один для машины разработчика и для CI: два способа подготовки расходились (решение 0041, пункт 8).
{
  // Здесь создаётся только файл .env, если его нет. Базу поднимает tests/e2e/global-setup.ts:
  // чтение настроек (список тестов, среда разработки) не запускает Docker.
  if (!existsSync('.env')) execFileSync(process.execPath, ['scripts/dev-up.mjs', '--env-only'], { stdio: 'inherit' });
  process.loadEnvFile('.env');
  // Своя база браузерных тестов на том же сервере: тесты не пишут в базу разработки (проверка main, Q7).
  // Переменные наследуют подготовка базы, команда hub, портал и помощники тестов.
  process.env.HUB_DB_NAME = E2E_DB;
  for (const name of ['DATABASE_URL_APP', 'DATABASE_URL_AUTH', 'DATABASE_URL_OWNER']) {
    const value = process.env[name];
    if (value) process.env[name] = withDatabase(value, E2E_DB);
  }
}
const need = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`Браузерные тесты: не задана переменная ${name}`);
  return value;
};

/** Секрет вебхука заглушки канала связи (веха C0). */
export const E2E_TEST_CHANNEL_SECRET = 'e2e-test-channel-secret-0123456789abcdef';

/** Окружение портала и фонового процесса в браузерных тестах. */
const APP_ENV = {
  PORT: String(PORT),
  HUB_URL: baseURL,
  SITE_SEARCH_EMBED_ORIGINS: 'http://127.0.0.1:3195',
  HUB_DOMAIN: 'localhost',
  HUB_SHOWCASE: '1',
  DATABASE_URL_APP: need('DATABASE_URL_APP'),
  DATABASE_URL_AUTH: need('DATABASE_URL_AUTH'),
  BETTER_AUTH_SECRET: need('BETTER_AUTH_SECRET'),
  ENCRYPTION_KEY: need('ENCRYPTION_KEY'),
  // Письма со ссылками входа тесты читают из каталога.
  MAIL_TRANSPORT: 'file',
  MAIL_FILE_DIR: MAIL_DIR,
  // Бот идёт в ложный Telegram. Секрет вебхука тот же, что в tests/e2e/helpers/telegram.ts.
  TELEGRAM_API_URL: 'http://localhost:3192',
  TELEGRAM_BOT_TOKEN: '123456:e2e-telegram-bot-token',
  TELEGRAM_WEBHOOK_SECRET: 'e2e-telegram-webhook-secret-0123456789abcdef',
  // Портал и фоновый процесс запускаются из разных каталогов: путь к файлам задаётся полностью.
  FILE_STORAGE_DIR: resolve('test-results/storage'),
  // Приём писем (план M4, задача 11): вебхук с подписью Svix, домен и секрет адресов ответа. Тот же секрет вебхука
  // в tests/e2e/helpers/inbound.ts, текст письма заглушка почты читает из MAIL_FILE_DIR/inbound.
  RESEND_WEBHOOK_SECRET: E2E_WEBHOOK_SECRET,
  REPLY_DOMAIN: 'reply.e2e.test',
  REPLY_HMAC_SECRET: 'e2e-reply-hmac-secret-0123456789abcdef',
  // Заголовок Authentication-Results, которому верит разбор писем (решение 11 вехи M4): его вписывают тесты.
  INBOUND_AUTHSERV_ID: 'e2e.inbound.test',
  // Секрет токена виджета (план M6, решение 16): страницы виджета меняют на него токен контекста ложного сервера.
  EMBED_TOKEN_SECRET: 'e2e-embed-token-secret-0123456789abcdef',
  // Заглушка модели с заготовленными ответами (план M5, задачи 6 и 7): черновик из обращения и перевод без ключа.
  AI_STUB: '1',
  // Заглушка канала связи (веха C0): сквозной путь "сообщение, обращение, ответ, доставка". Секрет тот же, что в
  // tests/e2e/channels-c0.spec.ts.
  HUB_TEST_CHANNEL: '1',
  // Заглушка АТС (веха CA, браузерный SC7): звонок из обращения без OnlinePBX.
  HUB_TEST_PBX: '1',
  TEST_CHANNEL_SECRET: E2E_TEST_CHANNEL_SECRET,
};

// Тесты, которые меняют общее состояние базы для всех новых обращений, идут после остальных проектов, по одному
// файлу на проект (проверка качества, Q8): помощник первой линии и предустановленные правила.
const AI_SPEC = /ai-first-line\.spec\.ts$/;
const RULES_SPEC = /builtin-rules\.spec\.ts$/;
const SITE_SEARCH_SPEC = /widget-site-search\.spec\.ts$/;
// Мини-игра в чате (план GAME1): тест включает игру для всего портала.
const WAIT_GAME_SPEC = /wait-game\.spec\.ts$/;
// Проверка входящих требует пустой линии, пока chat.tick распределяет другие диалоги.
const CHAT_INBOX_SPEC = /chat-inbox\.spec\.ts$/;
const TAIL_SPECS = [AI_SPEC, RULES_SPEC, SITE_SEARCH_SPEC, WAIT_GAME_SPEC, CHAT_INBOX_SPEC];
// Lighthouse после входа (план W10-ux, задача 7; решение 0197): свой проект, только с LIGHTHOUSE=1 (pnpm lighthouse).
const LIGHTHOUSE_SPEC = /lighthouse\.spec\.ts$/;
// Матрица экранов (план EXT1-1, задача 1): шесть размеров окна задаёт сам тест, поэтому свой проект, а не три основных.
const RESPONSIVE_SPEC = /responsive\.spec\.ts$/;
// Сценарии телефона (план EXT1-1, задача 2): идут в проекте phone и в проекте iphone.
const PHONE_FLOWS_SPEC = /phone-flows\.spec\.ts$/;
const SKIP_IN_MAIN = [...TAIL_SPECS, LIGHTHOUSE_SPEC, RESPONSIVE_SPEC];

export default defineConfig({
  testDir: 'tests/e2e',
  // Эталонные снимки лежат в одной папке, без деления по проектам и системам.
  snapshotPathTemplate: 'tests/e2e/__screenshots__/{arg}{ext}',
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: true,
  // Число воркеров решает Playwright (половина ядер); PW_WORKERS задаёт своё (план W14, мера 4). На 12 ядрах это 6
  // воркеров: полный прогон 17 минут вместо 33 на двух, но тесты делят одну базу и один портал, и 17.12.2026 одиннадцать
  // тестов упали только из-за соседа (пределы входа через Telegram, заглушка бота, флаг AI организации, почтовый порт;
  // решение 0572). pnpm full повторяет такие по одному воркеру и называет их в итоге; с PW_WORKERS=2 таких конфликтов не было, но прогон вдвое дольше.
  ...(process.env.PW_WORKERS ? { workers: Number(process.env.PW_WORKERS) } : {}),
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    // Сервис-воркер рабочего места (план CMP1-2, решение 0351) отдаёт файлы сборки из своего кеша, мимо page.route и
    // подсчёта байтов скриптов. Наборы, которые не про приложение, идут без него; tests/e2e/staff-phone.spec.ts
    // включает его в своём контексте.
    serviceWorkers: 'block',
    locale: 'ru-RU',
    timezoneId: 'Asia/Tashkent',
    // Отрисовка букв не должна зависеть от системных настроек шрифтов машины: без хинтинга и без
    // сглаживания по субпикселям. Иначе эталонные снимки витрины расходятся между машинами (решение 0041, пункт 8).
    // Флаги Chromium: WebKit их не принимает и не запускается, поэтому у проекта webkit свой пустой список.
    // PW_CHROMIUM_PATH: готовый Chromium машины, когда браузер версии Playwright скачать нельзя (закрытая сеть). В CI
    // переменная не задана, и Playwright берёт свой браузер.
    launchOptions: {
      args: ['--font-render-hinting=none', '--disable-lcd-text'],
      ...(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {}),
    },
  },
  projects: [
    // Сотрудники для тестов: приглашение, пароль и второй фактор через интерфейс (tests/e2e/staff.setup.ts).
    { name: 'setup', testMatch: /.*\.setup\.ts$/, use: { browserName: 'chromium', viewport: { width: 1280, height: 800 } } },
    {
      name: 'phone',
      dependencies: ['setup'],
      testIgnore: SKIP_IN_MAIN,
      use: { browserName: 'chromium', viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true },
    },
    { name: 'desktop', dependencies: ['setup'], testIgnore: SKIP_IN_MAIN, use: { browserName: 'chromium', viewport: { width: 1280, height: 800 } } },
    { name: 'narrow', dependencies: ['setup'], testIgnore: SKIP_IN_MAIN, use: { browserName: 'chromium', viewport: { width: 1100, height: 800 } } },
    { name: 'matrix', dependencies: ['setup'], testMatch: RESPONSIVE_SPEC, use: { browserName: 'chromium', viewport: { width: 1280, height: 800 } } },
    // Проверяет выдачу при отключении общих ответов по справке после поисковых сценариев основной серии.
    { name: 'site-search', dependencies: ['phone', 'desktop', 'narrow'], testMatch: SITE_SEARCH_SPEC, use: { browserName: 'chromium', viewport: { width: 360, height: 740 } } },
    // Помощник первой линии (план M5b, задача 5): тест включает помощника для всех новых обращений, поэтому идёт после
    // остальных проектов. Отдельно: pnpm test:e2e --project=ai --no-deps.
    { name: 'ai', dependencies: ['phone', 'desktop', 'narrow'], testMatch: AI_SPEC, use: { browserName: 'chromium', viewport: { width: 1280, height: 800 } } },
    // Предустановленные правила (план M8, задача 10): тест выключает и правит правило о P1, общее для всех обращений.
    // Отдельно: pnpm test:e2e --project=rules --no-deps.
    { name: 'rules', dependencies: ['ai'], testMatch: RULES_SPEC, use: { browserName: 'chromium', viewport: { width: 1280, height: 800 } } },
    // Мини-игра при ожидании ответа (план GAME1): включает настройку для всех чатов, поэтому после правил.
    // Отдельно: pnpm test:e2e --project=wait-game --no-deps.
    { name: 'wait-game', dependencies: ['rules'], testMatch: WAIT_GAME_SPEC, use: { browserName: 'chromium', viewport: { width: 1280, height: 800 } } },
    // Входящие после тестов доступности сотрудников. Отдельно: pnpm test:e2e --project=chat-inbox --no-deps.
    { name: 'chat-inbox', dependencies: ['wait-game'], testMatch: CHAT_INBOX_SPEC, use: { browserName: 'chromium', viewport: { width: 1280, height: 800 } } },
    // WebKit (движок Safari) только для виджета на странице хозяина (план M6, задача 9): сторонний iframe без кук
    // третьей стороны. Только в CI или с PW_WEBKIT=1: браузер ставит pnpm exec playwright install webkit (решение 0060).
    ...(process.env.CI || process.env.PW_WEBKIT
      ? [{ name: 'webkit', dependencies: ['setup'], testMatch: /widget-host\.spec\.ts$/, use: { browserName: 'webkit' as const, viewport: { width: 1280, height: 800 }, launchOptions: { args: [] } } }]
      : []),
    // Safari на iPhone (план EXT1-1, задача 4): матрица экранов и сценарии телефона на WebKit, как у клиента с iPhone и во
    // встроенном браузере приложения Smartup на iOS. Только в CI или с PW_WEBKIT=1, как проект webkit.
    ...(process.env.CI || process.env.PW_WEBKIT
      ? [{ name: 'iphone', dependencies: ['setup'], testMatch: [RESPONSIVE_SPEC, PHONE_FLOWS_SPEC], use: { ...devices['iPhone 13'], browserName: 'webkit' as const, launchOptions: { args: [] } } }]
      : []),
    // Замеры Lighthouse страниц клиента и рабочего места после входа: вход Playwright, кука уходит Lighthouse заголовком.
    // Долго (10 страниц по 3 замера), поэтому не входит в полный прогон: отдельная задача CI.
    ...(process.env.LIGHTHOUSE
      ? [{ name: 'lighthouse', dependencies: ['setup'], testMatch: LIGHTHOUSE_SPEC, use: { browserName: 'chromium' as const, viewport: { width: 1280, height: 800 } } }]
      : []),
  ],
  webServer: [
    // Ложные серверы Smartup для входа клиента (scripts/mock-oidc.mjs).
    {
      command: 'node scripts/mock-oidc.mjs',
      url: 'http://localhost:3190/.well-known/openid-configuration',
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    // Демонстрационная страница Smartup Web для виджета (scripts/mock-smartup-host.mjs, план M6, задача 9): свой сайт
    // 127.0.0.1:3195 и посторонний 127.0.0.1:3196. Загрузчик она берёт у портала браузерных тестов.
    {
      command: 'node scripts/mock-smartup-host.mjs',
      url: 'http://127.0.0.1:3195/__health',
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      env: { HUB_URL: baseURL, MOCK_ISSUER_URL: 'http://localhost:3190' },
    },
    // Ложный Telegram Bot API для привязки и входа из бота (scripts/mock-telegram.mjs).
    {
      command: 'node scripts/mock-telegram.mjs',
      url: 'http://localhost:3192/__sent',
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      command: 'pnpm start',
      url: `${baseURL}/api/health`,
      reuseExistingServer: !process.env.CI,
      // На Windows первый запуск после сборки включает копирование статики и холодное чтение модулей.
      // Ждём только до первого ответа /api/health. У самих сценариев прежние сроки.
      timeout: process.platform === 'win32' ? 180_000 : 60_000,
      env: APP_ENV,
    },
    // Фоновый процесс (решение 0028): проверка вложений заглушкой антивируса, файлы в локальном хранилище.
    // Серверы стартуют до подготовки базы (tests/e2e/global-setup.ts): процесс ждёт схему pg-boss сам,
    // поэтому готовности здесь не ждём.
    {
      command: 'node dist/worker.mjs',
      timeout: 30_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
      env: APP_ENV,
    },
  ],
});
