import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { totp } from '../../helpers/totp';
import { dbRows } from './db';

// Сотрудники браузерных тестов. Их один раз заводит проект setup (tests/e2e/staff.setup.ts):
// приглашение создаёт команда hub, пароль и второй фактор проходят через интерфейс, как у настоящего сотрудника.
// Учётные данные и сохранённые сессии лежат в tests/e2e/.auth (каталог не попадает в репозиторий).

export const AUTH_DIR = 'tests/e2e/.auth';
const STAFF_FILE = `${AUTH_DIR}/staff.json`;

export type StaffKey = 'care' | 'l1' | 'l2' | 'admin' | 'product';
export type E2eStaff = { key: StaffKey; name: string; role: string; email: string; password: string; totpSecret: string };

/** Сохранённая сессия сотрудника: для тестов, которым нужен уже вошедший сотрудник. */
export const storageStateOf = (key: StaffKey) => `${AUTH_DIR}/${key}.json`;
export const staffFile = STAFF_FILE;

export function staffAccount(key: StaffKey): E2eStaff {
  const all = JSON.parse(readFileSync(STAFF_FILE, 'utf8')) as Record<StaffKey, E2eStaff>;
  return all[key];
}

/**
 * Приглашение сотрудника командой консоли hub (собранный файл dist/hub.mjs), как на настоящем сервере.
 * Возвращает токен из напечатанной ссылки /ru/staff/setup?token=...
 */
export function createStaffInvitation(input: { email: string; name: string; role: string }): string {
  const out = execFileSync(
    process.execPath,
    ['dist/hub.mjs', 'staff:create', '--email', input.email, '--name', input.name, '--role', input.role],
    { encoding: 'utf8', env: process.env },
  );
  const token = /token=([\w-]{43})/.exec(out)?.[1];
  if (!token) throw new Error('Команда hub не напечатала ссылку приглашения');
  return token;
}

/**
 * Текущий код второго фактора. Портал не принимает код второй раз (проверка main, S11), а тесты входят
 * одним сотрудником много раз за 30 секунд. Поэтому отметки принятых кодов в базе тестов снимаются.
 */
export async function staffCode(staff: E2eStaff): Promise<string> {
  await dbRows(`delete from hdc_rate_limits where code like 'staff-totp-used:%'`);
  return totp(staff.totpSecret);
}

/**
 * Сессия этой вкладки без кнопки выхода. Сначала страница уходит на about:blank: новых запросов прежняя страница не
 * шлёт. Но запрос, ушедший до этого, мог ещё идти: прокси продлевает куку на каждом запросе страницы (тем же значением,
 * src/modules/hdu/api/session-cookie.ts), и поздний ответ ставил её обратно уже после очистки. Следующий вход попадал
 * в прежнего сотрудника (полный прогон волны 8, settings-staff.spec.ts). Поэтому сессии куки этой вкладки удаляются и в
 * базе, как при выходе: вернувшаяся кука ведёт в никуда.
 */
export async function dropSession(page: Page): Promise<void> {
  await page.goto('about:blank');
  const tokens = (await page.context().cookies())
    .filter((c) => c.name.endsWith('session_token'))
    .map((c) => decodeURIComponent(c.value).split('.')[0] ?? '');
  if (tokens.length > 0) await dbRows(`delete from auth.session where token = any($1::text[])`, [tokens]);
  await page.context().clearCookies();
}

/** Вход сотрудника через страницу входа: пароль, затем код из приложения. */
export async function signInStaff(page: Page, staff: E2eStaff, opts: { startAt?: string } = {}): Promise<void> {
  // Параллельный тест мог войти тем же сотрудником тем же кодом между снятием отметки и отправкой: вход заново.
  // Все входы набора идут с одного адреса: счётчик попыток с адреса (100 за 15 минут) снимается перед входом,
  // как отметки принятых кодов. Сам предел проверяют тесты с базой (brute-force.test.ts).
  await dbRows(`delete from hdc_rate_limits where code like 'staff-login:ip:%'`);
  for (let attempt = 1; ; attempt++) {
    const start = opts.startAt ?? '/ru/staff/login';
    await page.goto(start);
    const landed = new URL(page.url());
    const pastLogin = !/\/staff\/login/.test(landed.pathname);
    // Прошлая попытка на самом деле прошла, только переход занял дольше ожидания: вошедшего сотрудника
    // страница входа уже не показывает. Это успех, а не повод ждать поле Email до конца теста.
    if (attempt > 1 && pastLogin) return;
    // Живая сессия до первой попытки: вход поверх входа без dropSession. Сессия этой вкладки снимается и в базе
    // (dropSession), и вход идёт заново. Уход на чужой сайт сюда не попадает: его проверяет тест адреса возврата.
    if (attempt === 1 && pastLogin && landed.origin === new URL(test.info().project.use.baseURL ?? landed.origin).origin) {
      await dropSession(page);
      await page.goto(start);
    }
    await page.getByLabel('Email').fill(staff.email);
    await page.getByLabel('Пароль', { exact: true }).fill(staff.password);
    await page.getByRole('button', { name: 'Войти' }).click();
    await page.getByLabel('Код из приложения').fill(await staffCode(staff));
    await page.getByRole('button', { name: 'Подтвердить' }).click();
    if (attempt === 3) break;
    try {
      await expect(page).not.toHaveURL(/\/staff\/login/, { timeout: 10_000 });
      return;
    } catch {
      // Ещё одна попытка.
    }
  }
  await expect(page).not.toHaveURL(/\/staff\/login/);
}

/** Ожидание перехода между шагами подготовки сотрудника. */
const STEP_TIMEOUT = 20_000;

/** Задание пароля по ссылке приглашения и подключение второго фактора. Возвращает ключ для приложения с кодами. */
export async function acceptAndEnroll(page: Page, input: { token: string; email: string; password: string }): Promise<string> {
  await page.goto(`/ru/staff/setup?token=${input.token}`);
  await page.getByLabel('Пароль', { exact: true }).fill(input.password);
  await page.getByLabel('Пароль ещё раз').fill(input.password);
  await page.getByRole('button', { name: 'Сохранить пароль' }).click();
  // Переходы ждут дольше 5 с по умолчанию: под нагрузкой вход и подключение второго фактора отвечают медленнее,
  // а повтор подготовки иначе падает на ожидании адреса (полная проверка 09.12.2026).
  await expect(page).toHaveURL(/\/ru\/staff\/login\?setup=1$/, { timeout: STEP_TIMEOUT });
  await page.getByLabel('Email').fill(input.email);
  await page.getByLabel('Пароль', { exact: true }).fill(input.password);
  await page.getByRole('button', { name: 'Войти' }).click();
  const secret = (await page.getByTestId('totp-secret').innerText()).replace(/\s/g, '');
  await page.getByLabel('Код из приложения').fill(totp(secret));
  await page.getByRole('button', { name: 'Подтвердить' }).click();
  await expect(page).toHaveURL(/\/ru\/agent$/, { timeout: STEP_TIMEOUT });
  return secret;
}

/**
 * Сохранённые сессии сотрудников живут весь прогон, а между тестами одной роли может пройти больше 30 минут срока
 * бездействия (план M9, решение 8). Раз в 5 минут прогон отмечает их активными в базе, как сделала бы страница при
 * действии человека. Трогает только сессии из файлов tests/e2e/.auth: свежие входы тестов (и тест срока бездействия)
 * живут по настоящим правилам.
 */
export function keepStoredStaffSessionsActive(): void {
  const bump = async () => {
    const tokens: string[] = [];
    for (const key of ['care', 'l1', 'l2', 'admin', 'product'] as const) {
      try {
        const state = JSON.parse(readFileSync(storageStateOf(key), 'utf8')) as { cookies?: { name: string; value: string }[] };
        for (const cookie of state.cookies ?? []) if (cookie.name.endsWith('session_token')) tokens.push(decodeURIComponent(cookie.value).split('.')[0] ?? '');
      } catch {
        // Файла ещё нет: проект setup его не создал.
      }
    }
    if (tokens.length > 0) await dbRows(`update auth.session set "staffActiveAt" = now() where token = any($1::text[])`, [tokens]).catch(() => undefined);
  };
  setInterval(() => void bump(), 5 * 60_000).unref();
}
