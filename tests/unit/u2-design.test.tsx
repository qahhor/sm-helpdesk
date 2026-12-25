import { readFileSync } from 'node:fs';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { parseScssVars } from './helpers/tokens';

// Веха U2, шаг U2-1 (docs/archive/plans/U2.md): основа дизайна прототипа v2 по листу "0 · Дизайн-система" холста.
// Ссылка портала читает язык из адреса через хуки Next.js: в модульных тестах она обычная ссылка.
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, ...props }: ComponentProps<'a'> & { href: string }) => <a href={href} {...props} />,
  usePathname: () => '/agent',
}));

const { PageTitle, SectionLabel } = await import('@/ui/components/typography');
const { Card } = await import('@/ui/components/card');
const { StatusLabel } = await import('@/ui/components/StatusLabel');
const { Segmented } = await import('@/ui/components/Segmented');
const { TezTip } = await import('@/ui/components/TezTip');
const { NotificationBell } = await import('@/ui/shell/NotificationBell');
const { SECTIONS_TRIGGER, HEADER_ICON } = await import('@/ui/header-triggers');
const { ArticleList } = await import('@/ui/reader/ArticleList');
const { ReaderFooter } = await import('@/ui/reader/ReaderFooter');
const { TezMark } = await import('@/ui/brand/TezMark');

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);
const classes = (out: string) => (out.match(/class="([^"]*)"/)?.[1] ?? '').split(' ');
const css = readFileSync('src/ui/tokens.css', 'utf8');

// --- Токены ---

test('зелёный бренда и красная точка взяты из дизайн-системы Smartup и есть в слое 1', () => {
  const delivered = parseScssVars(readFileSync('docs/design/smartup-tokens.scss', 'utf8'));
  expect(delivered.light['smart-green']).toBe('#2FC77E');
  expect(delivered.light.danger).toBe('#E5484D');
  expect(css).toContain('--color-nav-active: var(--sm-smart-green)');
  expect(css).toContain('--color-badge: var(--sm-danger)');
  expect(css).toMatch(/--shadow-hairline: inset 0 0 0 1px var\(--sm-line\)/);
});

test('подпись раздела 11 px в рабочем месте и 12 px в зоне клиента', () => {
  expect(css).toMatch(/--text-label: 11px/);
  expect(css).toMatch(/\[data-zone="client"\]\s*\{[^}]*--text-label:\s*12px/);
  expect(css).toMatch(/--tracking-label: 0\.07em/);
  expect(css).toMatch(/--tracking-title: -0\.02em/);
});

// --- Шапка ---

test('текущая группа и значок в шапке: черта 3 px зелёного бренда', () => {
  for (const trigger of [SECTIONS_TRIGGER, HEADER_ICON]) {
    expect(trigger).toContain('aria-[current]:after:bg-nav-active');
    expect(trigger).toContain('aria-[current]:after:h-0.75');
    expect(trigger).not.toContain('after:bg-primary');
  }
});

test('колокольчик: точка 9 px вместо числа, число остаётся в подписи', () => {
  const labels = { none: 'Уведомления', some: 'Уведомления: {count} новых' };
  const some = html(<NotificationBell href="/notifications" initialCount={3} refresh="/api/x" labels={labels} />);
  expect(some).toContain('aria-label="Уведомления: 3 новых"');
  expect(some).toMatch(/<span aria-hidden="true" data-dot="" class="[^"]*size-badge-dot[^"]*bg-badge[^"]*"><\/span>/);
  expect(some).not.toMatch(/>3<\/span>/);
  const none = html(<NotificationBell href="/notifications" initialCount={0} refresh="/api/x" labels={labels} />);
  expect(none).not.toContain('data-dot');
});

// --- Шкала текста ---

test('заголовок страницы 600 с трекингом -0,02em', () => {
  const cls = classes(html(<PageTitle>Справка</PageTitle>));
  expect(cls).toEqual(expect.arrayContaining(['text-page-title', 'font-semibold', 'tracking-title']));
  expect(cls).not.toContain('font-bold');
});

test('подпись раздела: 11/700/0,07em, цвет подсказки', () => {
  const cls = classes(html(<SectionLabel>Популярное</SectionLabel>));
  expect(cls).toEqual(expect.arrayContaining(['text-label', 'font-bold', 'tracking-label', 'uppercase', 'text-muted-foreground']));
  expect(cls).not.toContain('text-secondary-foreground');
});

// --- Карточка и метка ---

test('карточка: внутренняя тень вместо рамки, размеры не меняются', () => {
  const cls = classes(html(<Card>тело</Card>));
  expect(cls).toEqual(expect.arrayContaining(['rounded-card', 'bg-card', 'shadow-hairline']));
  expect(cls).not.toContain('border');
});

test('метка статуса: контур и прозрачный фон в обеих темах', () => {
  for (const tone of ['gray', 'green', 'orange', 'purple', 'blue', 'teal', 'danger'] as const) {
    const cls = classes(html(<StatusLabel tone={tone}>Новое</StatusLabel>));
    expect(cls).toEqual(expect.arrayContaining(['border', 'border-current', 'bg-transparent']));
    expect(cls.some((c) => /^bg-label-|^bg-destructive-bg$/.test(c))).toBe(false);
  }
});

// --- Переключатель видов ---

test('Segmented: ссылки с aria-current, активный залит цветом текста', () => {
  const out = html(
    <Segmented
      label="Где работает"
      items={[
        { key: 'web', label: 'Smartup Web', href: '?app=web', active: true },
        { key: 'mobile', label: 'Мобильное приложение', href: '?app=mobile' },
      ]}
    />,
  );
  expect(out).toContain('aria-label="Где работает"');
  expect(out).toMatch(/<a href="\?app=web" aria-current="page" class="[^"]*bg-foreground[^"]*text-card[^"]*">Smartup Web<\/a>/);
  expect(out).toMatch(/<a href="\?app=mobile" class="(?![^"]*bg-foreground)[^"]*">Мобильное приложение<\/a>/);
});

// --- Полоса подсказки Теза ---

test('TezTip: Тез в круге, жирное начало, действие справа', () => {
  const out = html(<TezTip lead="Не нашли ответ?" text="Создайте обращение." action={<button type="button">Создать обращение</button>} />);
  expect(out).toContain('data-tez-tip=""');
  expect(out).toMatch(/data-tez="icon"/);
  expect(out).toContain('<b>Не нашли ответ?</b> Создайте обращение.');
  expect(out).toContain('<button type="button">Создать обращение</button>');
});

// --- Справка: строка списка и подвал ---

test('строка списка статей: значок в плитке, две строки, стрелка', () => {
  const out = html(<ArticleList items={[{ href: '/ru/help/a', title: 'Заказ', summary: 'Как создать' }]} />);
  expect(out).toContain('data-row-icon=""');
  expect(out).toMatch(/class="[^"]*hover:bg-card-soft[^"]*"/);
  expect(out).toContain('Заказ');
  expect(out).toContain('Как создать');
});

test('подвал справки: полоса на фоне карточки', () => {
  const labels = {
    ask: {
      title: 'Не нашли ответ?',
      button: 'Задать вопрос',
      note: 'нужен вход',
    },
    label: 'Подвал',
    phoneLabel: 'Поддержка',
    phone: '+998 71 203-03-05',
    site: 'smartup24.com',
    privacy: 'Политика',
    releases: 'Что нового',
  };
  const out = html(<ReaderFooter locale="ru" policy labels={labels} />);
  expect(out).toMatch(/data-testid="reader-footer-bar" class="[^"]*bg-card[^"]*min-h-target[^"]*"/);
  expect(out).toContain('href="tel:+998712030305"');
});

// --- Тез из слоёв ---

test('Тез "Думает" из четырёх слоёв: курс 32°, машут только крылья, в покое прежний файл', () => {
  const out = html(<TezMark size={32} motion="thinking" />);
  expect(out).toContain('data-tez-layers=""');
  for (const file of [
    'tez-layer-body.svg',
    'tez-layer-body-on-dark.svg',
    'tez-layer-wing-left.svg',
    'tez-layer-wing-right.svg',
    'tez-layer-head.svg',
    'tez-layer-head-on-dark.svg',
  ])
    expect(out).toContain(`src="/brand/tez/layers/${file}"`);
  expect(out).toMatch(/class="[^"]*rotate-32[^"]*"/);
  expect(out).toMatch(/class="[^"]*origin-tez-wing-left[^"]*motion-safe:animate-tez-wing-left[^"]*"/);
  expect(out).toMatch(/class="[^"]*origin-tez-wing-right[^"]*motion-safe:animate-tez-wing-right[^"]*"/);
  // Слои только украшение: Тез не читается диктором.
  expect(out).not.toMatch(/<img (?![^>]*alt="")/);
  // В покое и после "Помогло" Тез одним файлом.
  expect(html(<TezMark size={32} />)).not.toContain('data-tez-layers');
  expect(html(<TezMark size={32} motion="once" />)).not.toContain('data-tez-layers');
  expect(css).toMatch(/--animate-tez-wing-left: tez-wing-left [^;]* infinite;/);
  expect(css).toMatch(/--animate-tez-wing-right: tez-wing-right [^;]* infinite;/);
});

// --- Живой логотип "Феникс" (шаг U2-2) ---

test('живой логотип: знак и надпись из официального файла, Тез слоями для тёмного фона, подпись одна', async () => {
  const { Logo } = await import('@/ui/brand/Logo');
  const out = html(<Logo onDark live withProductName hideProductNameOnPhone />);
  expect(out).toContain('class="live-logo"');
  expect(out.match(/src="\/brand\/logo\/smartup-logo-dark-bg.png"/g)?.length).toBe(2);
  for (const file of ['tez-layer-body-on-dark.svg', 'tez-layer-wing-left.svg', 'tez-layer-wing-right.svg', 'tez-layer-head-on-dark.svg'])
    expect(out).toContain(`src="/brand/tez/layers/${file}"`);
  // Диктор читает только "Smartup" и название продукта.
  expect(out.match(/alt="Smartup"/g)?.length).toBe(1);
  expect(out).toMatch(/<span class="[^"]*max-tablet:sr-only[^"]*">Hub<\/span>/);
  // Без live прежний логотип одной картинкой.
  expect(html(<Logo onDark />)).not.toContain('live-logo');
});

test('живой логотип: цвета из токенов, первый облёт через 1,5 с, потом раз в 240 с, неподвижен при "меньше движения"', () => {
  const logoCss = readFileSync('src/ui/brand/live-logo.css', 'utf8');
  expect(logoCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
  expect(logoCss).toMatch(/--h: var\(--spacing-logo\)/);
  expect(logoCss).toMatch(/animation:live-logo-lt 240s var\(--d,1\.5s\)/);
  expect(logoCss).toMatch(/@media \(prefers-reduced-motion:reduce\)\{\.live-logo \*\{animation:none!important\}/);
  expect(readFileSync('src/app/globals.css', 'utf8')).toContain('@import "../ui/brand/live-logo.css";');
  expect(css).toContain('--spacing-logo: 26px');
  const delivered = parseScssVars(readFileSync('docs/design/smartup-tokens.scss', 'utf8'));
  expect([delivered.light['logo-green'], delivered.light['logo-teal'], delivered.light['logo-sky']]).toEqual(['#3ECF8E', '#1FB5C9', '#79CBE9']);
});
