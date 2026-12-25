import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { themeColors } from '../../scripts/checks/contrast.mjs';
import { parseLayer1, parseScssVars } from './helpers/tokens';

const css = readFileSync('src/ui/tokens.css', 'utf8');

test('слой 1 совпадает с поставкой Smartup Web', () => {
  const delivered = parseScssVars(readFileSync('docs/design/smartup-tokens.scss', 'utf8'));
  const layer1 = parseLayer1(css);
  expect(delivered.light.bg).toBe('#F3F6F7');
  expect(delivered.dark.card).toBe('#14191A');
  expect(layer1.light).toEqual(delivered.light);
  expect(layer1.dark).toEqual(delivered.dark);
});

test('размеры из раздела 8.11 ТЗ', () => {
  for (const line of [
    '--spacing-header: 52px',
    '--spacing-row: 48px',
    '--spacing-control: 40px',
    '--spacing-field: 46px',
    '--spacing-target: 44px',
    '--radius-card: 14px',
    '--radius-control: 10px',
  ])
    expect(css).toContain(line);
  expect(css).toMatch(/\[data-zone="client"\]\s*\{[^}]*--spacing-control:\s*var\(--spacing-target\)[^}]*--text-base:\s*16px/);
});

test('точки перелома совпадают с поставкой Smartup Web', () => {
  const scss = readFileSync('docs/design/smartup-breakpoints.scss', 'utf8');
  const delivered = (name: string) => new RegExp(`\\$bp-${name}:\\s*(\\d+px)`).exec(scss)?.[1];
  for (const [ours, theirs] of [
    ['tablet', 'tablet'],
    ['laptop', 'laptop'],
    ['burger', 'burger'],
    ['desktop', 'desktop'],
    ['wide', 'full-nav'],
  ])
    expect(css).toContain(`--breakpoint-${ours}: ${delivered(theirs)}`);
});

test('слой 2 не содержит своих цветов: только ссылки на слой 1 и поправки портала', () => {
  const theme = /@theme inline\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
  expect(theme).toContain('--color-background: var(--sm-bg)');
  expect(theme).not.toMatch(/#[0-9A-Fa-f]{3,8}\b|rgba?\(/);
});

test('шрифт семейства Montserrat, на время загрузки запасной с его метриками, затем системные', () => {
  // План TQ1, задача А (решение 0390): запасное начертание сразу за Montserrat, иначе текст при загрузке шрифта меняет
  // ширину и страница сдвигается.
  expect(css).toMatch(/--font-sans:\s*"Montserrat", "Montserrat Fallback", system-ui, sans-serif/);
});

// HDC2, У3: движение, кольцо фокуса и палитра графиков в токенах.
/** Расстояние OKLab x 100: ниже 15 соседние ряды трудно различить даже при обычном зрении. */
function distance(a: string, b: string): number {
  const lab = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    const [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
  };
  const [x, y] = [lab(a), lab(b)];
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

test('расстояние между цветами: прежняя пара графика потока сливалась', () => {
  expect(distance('#027CAA', '#0B7468')).toBeLessThan(15);
});

test.each([false, true])('ряды графика различимы, тёмная тема: %s', (dark) => {
  const series = [1, 2, 3, 4].map((n) => themeColors(css)(`chart-${n}`, dark ? 'dark' : 'light'));
  for (const color of series) expect(color).toMatch(/^#[0-9A-F]{6}$/i);
  for (let i = 1; i < series.length; i++) expect(distance(series[i - 1], series[i]), `ряды ${i} и ${i + 1}`).toBeGreaterThanOrEqual(15);
  for (const name of ['--color-chart-track', '--color-chart-past']) expect(css).toContain(`${name}: `);
});

test('шкала движения: переход 150 мс, появление 200 мс, анимации держатся шкалы', () => {
  expect(css).toContain('--default-transition-duration: 150ms');
  expect(css).toContain('--transition-duration-base: 200ms');
  for (const name of ['message-in', 'pop-in']) expect(css).toMatch(new RegExp(`--animate-${name}: ${name} 0\\.2s cubic-bezier\\(0\\.2, 0\\.8, 0\\.2, 1\\) both`));
});

test('кольцо фокуса одной утилитой и видно при высокой контрастности Windows', () => {
  for (const name of ['focus-ring', 'focus-ring-inset']) {
    const body = new RegExp(`@utility ${name} \\{([\\s\\S]*?)\\n\\}`).exec(css)?.[1] ?? '';
    expect(body).toContain('&:focus-visible');
    // Тень в режиме forced-colors не рисуется, прозрачный контур браузер красит сам.
    expect(body).toContain('outline: 2px solid transparent');
  }
});
