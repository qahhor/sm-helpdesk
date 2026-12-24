import { expect, test } from 'vitest';
import { ADMIN_GUARD_ALLOWED, findAdminGuardCopies, staleAdminGuardAllowances } from '../../../scripts/checks/admin-guard.mjs';

// Своя копия проверки администратора в модуле запрещена (план HDC2, 0.3): есть adminGuards в ядре.

const PATH = 'src/modules/hdx/api/settings.ts';

test('своя функция requireAdmin или requireFreshAdmin в модуле это нарушение', () => {
  expect(findAdminGuardCopies(PATH, 'const a = 1;\nfunction requireAdmin(ctx) {}\nexport function requireFreshAdmin(ctx) {}').map((f) => f.line)).toEqual([2, 3]);
  expect(findAdminGuardCopies(PATH, 'const requireAdmin = (ctx: StaffContext): void => {};')).toHaveLength(1);
});

test('проверки из ядра, вызовы и само ядро допускаются', () => {
  expect(findAdminGuardCopies(PATH, "const { requireAdmin, requireFreshAdmin } = adminGuards(HdxError);\nrequireAdmin(ctx);\nexport { requireAdmin } from './guards';")).toEqual([]);
  expect(findAdminGuardCopies('src/modules/hdc/staff-session.ts', 'function requireAdmin(ctx) {}')).toEqual([]);
});

test('исключения названы по файлам; лишнее исключение само нарушение', () => {
  for (const path of ADMIN_GUARD_ALLOWED) expect(findAdminGuardCopies(path, 'function requireAdmin(ctx) {}')).toEqual([]);
  const [first] = ADMIN_GUARD_ALLOWED;
  expect(staleAdminGuardAllowances(() => 'function requireAdmin(ctx) {}')).toEqual([]);
  if (first) expect(staleAdminGuardAllowances((path) => (path === first ? 'const x = 1;' : null))).toContain(first);
});
