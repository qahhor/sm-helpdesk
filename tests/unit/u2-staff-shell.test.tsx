import { readFileSync } from 'node:fs';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// Веха U2, шаг U2-3 (docs/archive/plans/U2.md; решение 0382): оболочка рабочего места по прототипу. Сверху четыре группы
// ссылками с зелёной полосой текущей, слева меню группы со значками; от 1024 до 1280 px меню свёрнуто до значков,
// шире 1280 px значок и подпись. Ниже 1024 px меню группы нет: разделы в кнопке "Разделы", как раньше.
let pathname = '/agent';
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, ...props }: ComponentProps<'a'> & { href: string }) => <a href={href} {...props} />,
  usePathname: () => pathname,
}));

const { GroupTabs, AgentSideNav } = await import('@/ui/shell/agent/StaffNav');
const { STAFF_NAV_ICONS, staffNavIcons } = await import('@/ui/shell/agent/nav-icons');
const { GROUP_TAB } = await import('@/ui/menu-trigger');
const { AGENT_NAV_GROUPS, groupHref, menuGroups } = await import('@/ui/shell/agent/nav-config');

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);
const GROUPS = [
  {
    key: 'work',
    label: 'Работа',
    href: '/agent/queues',
    items: [
      { key: 'queues', href: '/agent/queues', label: 'Очереди', match: ['/agent/queues', '/agent/tickets'] },
      { key: 'playbooks', href: '/agent/playbooks', label: 'Памятки', match: ['/agent/playbooks'] },
    ],
  },
  {
    key: 'knowledge',
    label: 'Знания',
    href: '/agent/kb',
    items: [
      { key: 'kb', href: '/agent/kb', label: 'База знаний', match: ['/agent/kb', '/agent/solutions'] },
      { key: 'kbTasks', href: '/agent/kb/tasks', label: 'Мои задачи', match: ['/agent/kb/tasks'] },
    ],
  },
];

test('адрес группы: первый доступный пункт; у каждой группы для любой роли он есть', () => {
  for (const role of ['agent_l1', 'agent_l2', 'care', 'product', 'admin', null] as const)
    for (const group of menuGroups(role, { kbManager: true, kbCandidates: true })) expect(groupHref(group.items)).toBe(group.items[0]?.href);
  expect(groupHref([])).toBeNull();
});

test('у каждого пункта меню групп есть значок', () => {
  for (const group of AGENT_NAV_GROUPS) for (const item of group.items.filter((i) => !i.paletteOnly)) expect(STAFF_NAV_ICONS[item.key], item.key).toBeTruthy();
});

test('в навигацию попадают только значки разрешённых пунктов', () => {
  expect(Object.keys(staffNavIcons(GROUPS)).sort()).toEqual(['kb', 'kbTasks', 'playbooks', 'queues']);
  expect(staffNavIcons([])).toEqual({});
});

test('группы в шапке: ссылки от 1024 px, текущая отмечена aria-current и зелёной полосой', () => {
  pathname = '/agent/solutions/12';
  const out = html(<GroupTabs groups={GROUPS} />);
  expect(out).toContain('hidden items-center gap-1 laptop:flex');
  expect(out).toMatch(/<a href="\/agent\/kb" aria-current="true" class="[^"]*"[^>]*>Знания<\/a>/);
  expect(out).toMatch(/<a href="\/agent\/queues" class="[^"]*">Работа<\/a>/);
  expect(GROUP_TAB).toContain('aria-[current]:after:bg-nav-active');
  expect(GROUP_TAB).toContain('aria-[current]:font-semibold');
  expect(GROUP_TAB).toContain('text-header-foreground/80');
});

test('меню группы: свёрнуто до значков от 1024 px, подписи и название группы шире 1280 px, текущий пункт отмечен', () => {
  pathname = '/agent/kb/tasks';
  const out = html(<AgentSideNav groups={GROUPS} icons={staffNavIcons(GROUPS)} label="Меню раздела" />);
  expect(out).toMatch(/^<div data-side-nav="" class="[^"]*hidden[^"]*laptop:block/);
  expect(out).toContain('<nav aria-label="Меню раздела"');
  expect(out).toContain('desktop:w-side-nav');
  expect(out).toContain('sticky top-header');
  expect(out).toMatch(/<h2 class="[^"]*max-desktop:sr-only[^"]*">Знания<\/h2>/);
  expect(out).toMatch(/<a href="\/agent\/kb\/tasks" aria-current="page" title="Мои задачи" class="[^"]*aria-\[current=page\]:bg-selected[^"]*">/);
  expect(out).toMatch(/<span class="max-desktop:sr-only">Мои задачи<\/span>/);
  expect(out).not.toContain('Очереди');
  // Значок у каждого пункта: подпись свёрнутого меню читает программа экранного доступа и всплывающая подсказка.
  expect(out.match(/<svg/g)).toHaveLength(2);
});

test('страница вне групп (главная): меню первой группы без отмеченного пункта; в настройках меню группы нет', () => {
  pathname = '/agent';
  const home = html(<AgentSideNav groups={GROUPS} icons={staffNavIcons(GROUPS)} label="Меню раздела" />);
  expect(home).toContain('>Работа</h2>');
  expect(home).not.toContain('aria-current');
  pathname = '/agent/settings/channels';
  expect(html(<AgentSideNav groups={GROUPS} icons={staffNavIcons(GROUPS)} label="Меню раздела" />)).toBe('');
  expect(html(<AgentSideNav groups={[]} icons={staffNavIcons([])} label="Меню раздела" />)).toBe('');
});

test('оболочка: меню группы слева от основной области, мегаменю групп в шапке больше нет, "Разделы" только ниже 1024 px', () => {
  const shell = readFileSync('src/ui/shell/agent/AgentShell.tsx', 'utf8');
  expect(shell).toContain('<AgentSideNav');
  expect(shell).toMatch(/<div className="flex[^"]*flex-1/);
  const bar = readFileSync('src/ui/shell/agent/TopBar.tsx', 'utf8');
  expect(bar).toContain('<GroupTabs');
  expect(bar).toMatch(/<div className="laptop:hidden">\s*<SectionsMenu/);
  for (const file of ['SectionsMenu.tsx', 'SectionsMenuContent.tsx']) expect(readFileSync(`src/ui/shell/agent/${file}`, 'utf8')).not.toContain('nav-full');
  const css = readFileSync('src/ui/tokens.css', 'utf8');
  expect(css).toMatch(/--spacing-side-nav: 236px;/);
  expect(css).toMatch(/--spacing-below-header: calc\(100dvh - var\(--spacing-header\)\);/);
});

test('подпись меню группы в трёх языках', () => {
  for (const locale of ['ru', 'en', 'uz']) {
    const messages = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'));
    expect(messages.agent.nav.sideMenu, locale).toBeTruthy();
  }
});

// --- U2-3б: подразделы страницы рядом с меню группы (вариант "колонкой рядом с меню") ---

const { SectionNav } = await import('@/ui/components/SectionNav');
const SUB = [
  { key: 'work', title: 'Работа', items: [{ key: 'articles', href: '/agent/kb', label: 'Статьи' }, { key: 'tasks', href: '/agent/kb/tasks', label: 'Мои задачи' }] },
  { key: 'manage', title: 'Управление', items: [{ key: 'spaces', href: '/agent/kb/spaces', label: 'Пространства' }] },
];

test('подразделы в оболочке: от 1024 до 1280 px строкой кнопок над содержимым, шире колонкой подпунктов', () => {
  const out = html(
    <SectionNav label="Разделы базы знаний" menuLabel="Раздел: Мои задачи" groups={SUB} current="tasks" chips>
      <p>содержимое</p>
    </SectionNav>,
  );
  // Три области с одной подписью: список ниже 1024, кнопки 1024-1279, колонка от 1280. Видна всегда одна.
  expect((out.match(/<nav aria-label="Разделы базы знаний"/g) ?? []).length).toBe(3);
  expect(out).toMatch(/<nav aria-label="Разделы базы знаний" data-sub-chips="" class="[^"]*hidden[^"]*laptop:flex[^"]*desktop:hidden/);
  expect(out).toMatch(/<nav aria-label="Разделы базы знаний" class="[^"]*hidden[^"]*desktop:block/);
  expect(out).toContain('desktop:flex-row');
  // Кнопка текущего подраздела тёмная, как Segmented; в колонке текущий с чертой в начале строки.
  expect(out).toMatch(/<a href="\/agent\/kb\/tasks" aria-current="page" class="[^"]*bg-foreground[^"]*text-card/);
  expect(out).toMatch(/<a href="\/agent\/kb\/tasks" aria-current="page" class="[^"]*border-primary/);
});

test('подразделы вне оболочки (настройки): колонка от 1024 px, без строки кнопок', () => {
  const out = html(
    <SectionNav label="Разделы настроек" menuLabel="Раздел: Теги" groups={SUB} current="tasks">
      <p>форма</p>
    </SectionNav>,
  );
  expect(out).not.toContain('data-sub-chips');
  expect(out).toMatch(/<nav aria-label="Разделы настроек" class="[^"]*hidden[^"]*laptop:block/);
  expect(out).toContain('laptop:flex-row');
});

test('база знаний и показатели передают chips, настройки нет', () => {
  expect(readFileSync('src/app/[locale]/(agent)/agent/kb/section-nav.ts', 'utf8')).toContain('chips: true');
  expect(readFileSync('src/app/[locale]/(agent)/agent/metrics/_view/MetricsShell.tsx', 'utf8')).toMatch(/<SectionNav[^>]*chips/);
  expect(readFileSync('src/ui/components/SettingsLayout.tsx', 'utf8')).not.toContain('chips');
});

test('меню группы на 1024-1279 px разворачивается кнопкой внизу (лист UX, решение владельца 12.12.2026)', () => {
  pathname = '/agent/kb';
  const out = html(<AgentSideNav groups={GROUPS} icons={staffNavIcons(GROUPS)} label="Меню раздела" toggle={{ expand: 'Развернуть меню', collapse: 'Свернуть меню' }} />);
  expect(out).toMatch(/<button type="button" aria-expanded="false" aria-label="Развернуть меню" title="Развернуть меню" class="[^"]*desktop:hidden/);
  for (const locale of ['ru', 'en', 'uz']) {
    const nav = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')).agent.nav;
    expect(nav.expand && nav.collapse, locale).toBeTruthy();
  }
});
