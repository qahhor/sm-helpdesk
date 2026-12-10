import { mkdirSync, writeFileSync } from 'node:fs';
import { type Browser, test as setup } from '@playwright/test';
import { acceptAndEnroll, AUTH_DIR, createStaffInvitation, type E2eStaff, staffFile, type StaffKey, staffWorkersFile, storageStatePath } from './helpers/staff';

// Сотрудники для браузерных тестов: по одному на роль. Каждый проходит путь настоящего сотрудника:
// ссылка приглашения, свой пароль, подключение второго фактора. Сессия сохраняется для тестов рабочего места.
// Сотрудник на воркер (план IMP1, решение 7): у каждого места воркера свои копии учёток ролей с теми же именами, чтобы
// параллельные входы одной ролью не делили код второго фактора. Место 0 работает базовыми учётками.

const ACCOUNTS: { key: StaffKey; name: string; role: string }[] = [
  { key: 'care', name: 'Камила', role: 'care' },
  { key: 'l1', name: 'Азиз', role: 'agent_l1' },
  // Вторая линия: передача в разработку (сценарий S4).
  { key: 'l2', name: 'Санжар', role: 'agent_l2' },
  { key: 'admin', name: 'Рустам', role: 'admin' },
  { key: 'product', name: 'Малика', role: 'product' },
];

/** Сколько мест воркеров заводится одновременно: каждое место идёт по ролям подряд в своём окне. */
const PARALLEL_SLOTS = 3;

/** Учётки ролей одного места воркера: приглашение, пароль, второй фактор, сохранённая сессия. */
async function enrollSlot(browser: Browser, slot: number, run: string): Promise<Record<StaffKey, E2eStaff>> {
  const saved: Partial<Record<StaffKey, E2eStaff>> = {};
  for (const account of ACCOUNTS) {
    const id = slot > 0 ? `${account.key}-w${slot}` : account.key;
    const email = `e2e-${id}-${run}@smartup.example`;
    const password = `e2e-${id}-${run}-password`;
    const token = createStaffInvitation({ email, name: account.name, role: account.role });
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      const totpSecret = await acceptAndEnroll(page, { token, email, password });
      await context.storageState({ path: storageStatePath(account.key, slot) });
      saved[account.key] = { ...account, email, password, totpSecret };
    } finally {
      await context.close();
    }
  }
  return saved as Record<StaffKey, E2eStaff>;
}

setup('сотрудники для браузерных тестов', async ({ browser }) => {
  // Число мест то же, что у прогона: PW_WORKERS, ключ --workers или половина ядер (playwright.config.ts).
  const slots = Math.max(1, setup.info().config.workers);
  // Пять сотрудников подряд: без нагрузки 15-25 с, сразу после сборки и интеграционного прогона дольше 30 с
  // общего предела теста (полная проверка 09.12.2026). Предел на всю подготовку: места идут по PARALLEL_SLOTS сразу.
  setup.setTimeout(ACCOUNTS.length * 30_000 * Math.ceil(slots / PARALLEL_SLOTS) * 2);
  mkdirSync(AUTH_DIR, { recursive: true });
  // Копии прошлого прогона снимаются сразу: упавшая подготовка не оставит тестам копий со старыми сессиями.
  writeFileSync(staffWorkersFile, '{}');
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const bySlot = new Map<number, Record<StaffKey, E2eStaff>>();
  const all = Array.from({ length: slots }, (_, slot) => slot);
  for (let i = 0; i < all.length; i += PARALLEL_SLOTS) {
    const batch = all.slice(i, i + PARALLEL_SLOTS);
    const done = await Promise.all(batch.map((slot) => enrollSlot(browser, slot, run)));
    batch.forEach((slot, index) => bySlot.set(slot, done[index]!));
  }
  writeFileSync(staffFile, JSON.stringify(bySlot.get(0), null, 2));
  const copies = Object.fromEntries([...bySlot].filter(([slot]) => slot > 0).map(([slot, staff]) => [String(slot), staff]));
  writeFileSync(staffWorkersFile, JSON.stringify(copies, null, 2));
});
