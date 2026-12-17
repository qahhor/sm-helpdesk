import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// Веха U2, шаг U2-5д (docs/archive/plans/U2.md; решение 0386): страницы входа по холсту "Smartup Hub" (страница 0.5 "Вход",
// метки А1-А8): тёмный фон цвета шапки, живой логотип 34 px по центру, белая карточка с крупной тенью.

const shell = readFileSync('src/ui/shell/AuthShell.tsx', 'utf8');

test('оболочка входа: тёмный фон, логотип 34 px по центру, переключатели языка и темы светлые сверху', () => {
  expect(shell).toContain("wide ? 'bg-background' : 'bg-header'");
  expect(shell).toContain('live-logo-lg');
  expect(shell).toContain('data-auth-card-area=""');
  expect(readFileSync('src/ui/brand/live-logo.css', 'utf8')).toMatch(/\.live-logo-lg \.live-logo \{[^}]*--h: var\(--spacing-logo-lg\)/);
  expect(readFileSync('src/ui/tokens.css', 'utf8')).toContain('--spacing-logo-lg: 34px');
});

test('карточка входа крупнее: скругление окна и тень', () => {
  expect(shell).toContain('*:shadow-auth');
  expect(readFileSync('src/ui/tokens.css', 'utf8')).toMatch(/--shadow-auth: 0 24px 60px/);
});

test('текстовые страницы (политика, "не найдено") остаются на светлом фоне', () => {
  expect(readFileSync('src/app/[locale]/(public)/legal/layout.tsx', 'utf8')).toContain('<AuthShell wide>');
  expect(readFileSync('src/app/[locale]/not-found.tsx', 'utf8')).toContain('<AuthShell wide>');
});
