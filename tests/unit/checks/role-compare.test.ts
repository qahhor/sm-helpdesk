import { expect, test } from 'vitest';
import { roleCompareLines, roleCompareViolations } from '../../../scripts/checks/role-compare.mjs';

// Прямое сравнение роли в коде (план HDC2, 1.3): новое не добавляется, прежние только убывают.

test('находит сравнение с названием роли и список ролей на месте', () => {
  const text = ["if (ctx.actor.staffRole !== 'admin') return;", "const a = ['admin', 'care'].includes(staff.actor.staffRole);", "// staffRole === 'admin' в пояснении", "if (can(ctx, 'staff.manage')) x();", 'const own = row.role === ctx.actor.staffRole;'].join('\n');
  expect(roleCompareLines('src/app/page.tsx', text)).toEqual([1, 2]);
  expect(roleCompareLines('src/modules/hdc/staff-session.ts', text)).toEqual([]);
  expect(roleCompareLines('tests/unit/x.test.ts', text)).toEqual([]);
});

test('больше разрешённого и меньше разрешённого: оба нарушения', () => {
  expect(roleCompareViolations(new Map([['a.ts', [1, 2]]]), { 'a.ts': 2 })).toEqual([]);
  expect(roleCompareViolations(new Map([['a.ts', [1, 2, 3]]]), { 'a.ts': 2 })[0]).toContain('разрешено 2');
  expect(roleCompareViolations(new Map([['b.ts', [7]]]), {})[0]).toContain('b.ts');
  expect(roleCompareViolations(new Map(), { 'a.ts': 1 })[0]).toContain('Уменьшите');
});
