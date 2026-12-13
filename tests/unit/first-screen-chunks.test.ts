import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// Запас бюджета скриптов первого экрана (ТЗ 8.9; план TQ1, решение 0390, раздел Д). Сам бюджет меряет tests/e2e/budget.spec.ts,
// здесь проверяется, что не вернулись статические импорты, которые этот запас съедали.

const source = (path: string) => readFileSync(path, 'utf8');
const valueImports = (code: string) =>
  [...code.matchAll(/^import (?!type )[^;]*? from '([^']+)';/gm)].map((match) => match[1]);

test('экран ошибки корневой раскладки берёт классы кнопки без Slot из radix-ui', () => {
  const imports = valueImports(source('src/app/global-error.tsx'));
  expect(imports).toContain('@/ui/components/button-variants');
  expect(imports).not.toContain('@/ui/components/button');
  expect(valueImports(source('src/ui/components/button-variants.ts'))).not.toContain('radix-ui');
});

test('форма нового обращения грузит баннеры и код режима B виджета отдельными чанками', () => {
  const imports = valueImports(source('src/app/[locale]/(portal)/tickets/new/NewTicketForm.tsx'));
  expect(imports).not.toContain('@/ui/widget/handoff');
  expect(imports).not.toContain('@/ui/components/KnownProblemBanner');
  expect(imports).not.toContain('@/ui/components/AnnouncementBanner');
  expect(imports).not.toContain('./FormNotices');
  expect(valueImports(source('src/ui/widget/handoff-hint.ts'))).toEqual([]);
});
