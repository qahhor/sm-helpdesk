import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { StaffRole } from '@/modules/hdu/pref';
import {
  AGENT_NAV_GROUPS,
  ENABLED_MILESTONES,
  labelKeyOf,
  matchPathsOf,
  menuColumns,
  menuGroups,
  paletteEntries,
  settingsHref,
  visibleItems,
} from '@/ui/shell/agent/nav-config';
import { isUnder, matchNav } from '@/ui/shell/agent/nav-match';
import { settingsGroupsFor } from '@/ui/shell/agent/settings-groups';

// Меню рабочего места U1-2а (план U1, решения 1-3; решение 0297; решение 0299): четыре группы в тёмной панели,
// "Настройки" шестерёнкой справа для admin и care, "Решения" внутри базы знаний, палитра команд из того же описания.

const ROLES: readonly StaffRole[] = ['agent_l1', 'agent_l2', 'care', 'product', 'admin'];
const RIGHTS = [{}, { kbManager: true }, { kbCandidates: true }, { kbManager: true, kbCandidates: true }] as const;
const keysOf = (role: StaffRole | null, rights: { kbManager?: boolean; kbCandidates?: boolean } = {}) =>
  Object.fromEntries(menuGroups(role, rights).map((group) => [group.key, group.items.map((item) => item.key)]));

test('четыре группы в порядке плана U1: Работа, Знания, Клиенты, Аналитика; группы "Настройки" в ряду нет', () => {
  expect(AGENT_NAV_GROUPS.map((g) => g.key)).toEqual(['work', 'knowledge', 'clients', 'analytics']);
});

test('состав групп (решение 2 плана U1) и вехи, в которых пункты появляются', () => {
  const items = Object.fromEntries(AGENT_NAV_GROUPS.map((g) => [g.key, g.items.filter((i) => !i.paletteOnly).map((i) => `${i.key}:${i.availableFrom}`)]));
  expect(items).toEqual({
    work: ['queues:M3', 'newTicket:M3', 'playbooks:M3', 'chats:C3', 'calls:C6'],
    knowledge: ['kb:K1', 'kbTasks:K2', 'candidates:M5c', 'problems:M5c', 'devTasks:M8', 'codeKnowledge:M8c', 'releases:K6'],
    clients: ['organizations:M1', 'clientCare:RET1', 'ideas:M7', 'announcements:M5c'],
    analytics: ['metrics:M8', 'digests:M8b', 'aiReview:M5b'],
  });
});

test('включённые вехи не менялись', () => {
  expect([...ENABLED_MILESTONES]).toEqual(['M0', 'M1', 'M2', 'M3', 'M5', 'M5b', 'M5c', 'M7', 'M8', 'M8b', 'M8c', 'K0', 'K1', 'K2', 'K6', 'C3', 'C6', 'RET1']);
});

test('состав меню по ролям: пункт виден тем, кому открыта страница', () => {
  const lines = ['queues', 'newTicket', 'playbooks', 'chats', 'calls'];
  const clients = ['organizations', 'ideas', 'announcements'];
  const analytics = ['metrics', 'digests', 'aiReview'];
  expect(keysOf('agent_l1')).toEqual({ work: lines, knowledge: ['kb', 'kbTasks', 'problems', 'devTasks'], clients, analytics });
  for (const role of ['agent_l2', 'care'] as const) expect(keysOf(role), role).toEqual({ work: lines, knowledge: ['kb', 'kbTasks', 'problems', 'devTasks', 'codeKnowledge'], clients, analytics });
  expect(keysOf('admin')).toEqual({ work: lines, knowledge: ['kb', 'kbTasks', 'problems', 'devTasks', 'codeKnowledge', 'releases'], clients, analytics });
  // product не выходит на линию: без "Обращения за клиента", чатов и звонков; релизы ведёт сам.
  expect(keysOf('product')).toEqual({ work: ['queues', 'playbooks'], knowledge: ['kb', 'kbTasks', 'problems', 'devTasks', 'releases'], clients, analytics });
  // Витрина компонентов без роли: только общие пункты.
  expect(keysOf(null)).toEqual({ work: ['queues', 'playbooks'], knowledge: ['kb', 'kbTasks', 'problems', 'devTasks'], clients, analytics });
});

test('"Кандидаты" по праву на очередь, роль не важна (решения 0221, 0224); без роли пункта нет', () => {
  for (const role of ROLES) {
    expect(keysOf(role).knowledge, role).not.toContain('candidates');
    expect(keysOf(role, { kbCandidates: true }).knowledge, role).toContain('candidates');
  }
  expect(keysOf(null, { kbCandidates: true }).knowledge).not.toContain('candidates');
  expect(keysOf('agent_l1', { kbCandidates: true }).knowledge).toEqual(['kb', 'kbTasks', 'candidates', 'problems', 'devTasks']);
});

test('роли пунктов совпадают с проверкой роли на их страницах', () => {
  const pageRoles = (path: string) => {
    const source = readFileSync(`src/app/[locale]/(agent)${path}/page.tsx`, 'utf8');
    return /requireStaffActor\(\{ roles: \[([^\]]*)\] \}\)/.exec(source)?.[1]?.match(/'[a-z_0-9]+'/g)?.map((role) => role.slice(1, -1)) ?? null;
  };
  const item = (key: string) => AGENT_NAV_GROUPS.flatMap((g) => g.items).find((i) => i.key === key)!;
  for (const key of ['newTicket', 'chats', 'calls']) expect([...(item(key).roles ?? [])], key).toEqual(pageRoles(item(key).href));
  expect(item('codeKnowledge').roles).toEqual(['agent_l2', 'care', 'admin']);
  expect(item('releases').roles).toEqual(['product', 'admin']);
  // Остальные страницы меню открыты любому сотруднику.
  for (const key of ['queues', 'playbooks', 'kb', 'kbTasks', 'problems', 'devTasks', 'organizations', 'ideas', 'announcements', 'metrics', 'digests', 'aiReview']) {
    expect(item(key).roles, key).toBeUndefined();
    expect(pageRoles(item(key).href), key).toBeNull();
  }
});

test('пустых групп нет ни у одной роли, ни при каких правах и вехах', () => {
  const stages = [ENABLED_MILESTONES, new Set(['M0']), new Set(['M0', 'M1', 'M3'])];
  for (const enabled of stages)
    for (const role of [...ROLES, null])
      for (const rights of RIGHTS)
        for (const group of menuGroups(role, rights, enabled)) {
          expect(group.items.length, `${role} ${group.key}`).toBeGreaterThan(0);
          for (const column of menuColumns(group.items)) expect(column.items.length, `${role} ${group.key} ${column.key}`).toBeGreaterThan(0);
        }
  // Пункт будущей вехи скрыт вместе с опустевшей группой.
  expect(menuGroups('agent_l1', {}, new Set(['M0'])).map((g) => g.key)).toEqual([]);
  expect(menuGroups('agent_l1', {}, new Set(['M0', 'M1', 'M3'])).map((g) => g.key)).toEqual(['work', 'clients']);
});

test('"Решения" и "Пространства" не пункты меню: решения внутри базы знаний, пространства из её страницы (решение 0297)', () => {
  for (const role of [...ROLES, null])
    for (const rights of RIGHTS)
      for (const group of menuGroups(role, rights)) {
        const hrefs = group.items.map((i) => i.href);
        expect(hrefs, `${role}`).not.toContain('/agent/solutions');
        expect(hrefs, `${role}`).not.toContain('/agent/kb/spaces');
      }
  // Страницы решений относятся к пункту "База знаний": там отметка текущего раздела.
  const kb = AGENT_NAV_GROUPS.find((g) => g.key === 'knowledge')!.items.find((i) => i.key === 'kb')!;
  expect(matchPathsOf(kb)).toEqual(['/agent/kb/read', '/agent/kb', '/agent/solutions']);
});

test('шестерёнка "Настройки": admin ведёт на все настройки, care на каналы, остальным нет', () => {
  expect(settingsHref('admin')).toBe('/agent/settings');
  expect(settingsHref('care')).toBe('/agent/settings/channels?tab=groups');
  for (const role of ['agent_l1', 'agent_l2', 'product', null] as const) expect(settingsHref(role), String(role)).toBeNull();
  expect(settingsHref('admin', new Set(['M0']))).toBeNull();
});

test('колонки мегаменю: подразделы группы по колонкам в порядке пунктов, пустых колонок нет', () => {
  const work = menuGroups('agent_l1').find((g) => g.key === 'work')!;
  expect(menuColumns(work.items).map((c) => [c.key, c.items.map((i) => i.key)])).toEqual([
    ['tickets', ['queues', 'newTicket', 'playbooks']],
    ['channels', ['chats', 'calls']],
  ]);
  const productWork = menuGroups('product').find((g) => g.key === 'work')!;
  expect(menuColumns(productWork.items).map((c) => c.key)).toEqual(['tickets']);
  const knowledge = menuGroups('admin', { kbCandidates: true }).find((g) => g.key === 'knowledge')!;
  expect(menuColumns(knowledge.items).map((c) => [c.key, c.items.map((i) => i.key)])).toEqual([
    ['articles', ['kb', 'kbTasks', 'candidates']],
    ['product', ['problems', 'devTasks', 'codeKnowledge', 'releases']],
  ]);
  const clients = menuGroups('admin').find((g) => g.key === 'clients')!;
  expect(menuColumns(clients.items).map((c) => c.key)).toEqual(['main']);
});

test('палитра команд из того же описания: все пункты меню роли, разделы внутри них и настройки', () => {
  for (const role of ROLES)
    for (const rights of RIGHTS) {
      const palette = paletteEntries(role, rights);
      const hrefs = palette.map((entry) => entry.href);
      const menu = menuGroups(role, rights).flatMap((group) => group.items.map((item) => item.href));
      for (const href of menu) expect(hrefs, `${role} ${href}`).toContain(href);
      // Всё, что в палитре, описано в nav-config или в группах настроек: пункт меню, раздел внутри пункта, настройки
      // и их разделы (UX3, остаток Н2 аудита удобства: раздел настроек находится по названию).
      const sections = settingsGroupsFor(role).flatMap((group) => group.items);
      const described = new Set([...AGENT_NAV_GROUPS.flatMap((g) => g.items.map((i) => i.href)), settingsHref(role), ...sections.map((item) => item.href)]);
      for (const href of hrefs) expect(described.has(href), `${role} ${href}`).toBe(true);
      expect(new Set(hrefs).size, role).toBe(hrefs.length);
      const settings = settingsHref(role);
      if (settings) {
        const at = palette.findIndex((entry) => entry.key === 'settings');
        expect(palette[at]).toMatchObject({ href: settings, group: 'settings' });
        // Разделы настроек идут следом, подписаны путём "Настройки / Сроки и рабочее время".
        expect(palette.slice(at + 1).map((entry) => entry.href)).toEqual(sections.map((item) => item.href).filter((href) => href !== settings.split('?')[0]));
        for (const entry of palette.slice(at + 1)) expect(entry).toMatchObject({ group: 'settings', parentLabelKey: 'agent.nav.settings', labelKey: `agent.settings.sections.${entry.key}.title` });
      } else expect(palette.some((entry) => entry.group === 'settings'), role).toBe(false);
    }
  // Все статьи открываются из палитры любому сотруднику, пространства только управляющему.
  for (const role of ROLES) {
    expect(paletteEntries(role).map((e) => e.href), role).toContain('/agent/kb');
    expect(paletteEntries(role).map((e) => e.href), role).not.toContain('/agent/kb/spaces');
    expect(paletteEntries(role, { kbManager: true }).map((e) => e.href), role).toContain('/agent/kb/spaces');
  }
  // Виды очереди, которые палитра знала раньше, остаются, с подписью "Очереди / Мои".
  const queues = paletteEntries('agent_l1').filter((e) => e.parentLabelKey === 'agent.nav.items.queues').map((e) => e.href);
  // Неопознанные (UX8-б, Р-6): тем же сотрудникам, кому их показывает колонка очередей, то есть всем.
  expect(queues).toEqual(['/agent/queues?queue=mine', '/agent/queues?queue=new', '/agent/queues/thanks', '/agent/queues/unidentified']);
  for (const role of ROLES) expect(paletteEntries(role).find((e) => e.href === '/agent/queues/unidentified'), role).toMatchObject({ labelKey: 'agent.queues.unidentified.title', group: 'work' });
  expect(paletteEntries('product').map((e) => e.href)).not.toContain('/agent/tickets/new');
  // Администратор находит каждый раздел настроек, care только "Каналы", остальные ни одного.
  expect(paletteEntries('admin').map((e) => e.href)).toEqual(expect.arrayContaining(['/agent/settings/sla', '/agent/settings/mail', '/agent/settings/audit']));
  expect(paletteEntries('care').filter((e) => e.group === 'settings').map((e) => e.href)).toEqual(['/agent/settings/channels?tab=groups']);
  expect(paletteEntries('agent_l2').some((e) => e.group === 'settings')).toBe(false);
});

test('текущая группа и пункт по адресу страницы: самый длинный подходящий адрес', () => {
  const groups = menuGroups('admin', { kbCandidates: true }).map((group) => ({ key: group.key, items: group.items.map((item) => ({ key: item.key, match: matchPathsOf(item) })) }));
  const at = (path: string) => matchNav(path, groups);
  expect(at('/agent/queues')).toEqual({ group: 'work', item: 'queues' });
  expect(at('/agent/queues/unidentified')).toEqual({ group: 'work', item: 'queues' });
  expect(at('/agent/tickets/SUP-1042')).toEqual({ group: 'work', item: 'queues' });
  expect(at('/agent/tickets/new')).toEqual({ group: 'work', item: 'newTicket' });
  expect(at('/agent/calls/voice/1')).toEqual({ group: 'work', item: 'calls' });
  expect(at('/agent/kb/tasks')).toEqual({ group: 'knowledge', item: 'kbTasks' });
  expect(at('/agent/kb/comments')).toEqual({ group: 'knowledge', item: 'kbTasks' });
  expect(at('/agent/kb/templates/1')).toEqual({ group: 'knowledge', item: 'kb' });
  expect(at('/agent/solutions/12/preview')).toEqual({ group: 'knowledge', item: 'kb' });
  expect(at('/agent/organizations/1/members/2')).toEqual({ group: 'clients', item: 'organizations' });
  expect(at('/agent/metrics/pilot')).toEqual({ group: 'analytics', item: 'metrics' });
  for (const path of ['/agent', '/agent/notifications', '/agent/account', '/agent/settings/sla', '/agent/kbx', '/agent/queuesx']) expect(at(path), path).toBeNull();
  expect(isUnder('/agent/settings/sla', '/agent/settings')).toBe(true);
  expect(isUnder('/agent/settings', '/agent/settings/channels?tab=groups')).toBe(false);
  expect(isUnder('/agent/settingsx', '/agent/settings')).toBe(false);
});

test('у каждой группы, колонки и пункта есть подпись на трёх языках', () => {
  for (const locale of ['ru', 'uz', 'en']) {
    const messages = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'));
    const at = (path: string) => path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], messages);
    const nav = messages.agent.nav;
    for (const group of AGENT_NAV_GROUPS) {
      expect(nav.groups[group.key], `${locale} ${group.key}`).toBeTruthy();
      for (const item of group.items) {
        expect(at(labelKeyOf(item)), `${locale} ${item.key}`).toBeTruthy();
        if (item.column) expect(nav.columns[item.column], `${locale} ${item.column}`).toBeTruthy();
      }
    }
    for (const role of ROLES) for (const entry of paletteEntries(role, { kbManager: true, kbCandidates: true })) {
      expect(at(entry.labelKey), `${locale} ${entry.labelKey}`).toBeTruthy();
      if (entry.parentLabelKey) expect(at(entry.parentLabelKey), `${locale} ${entry.parentLabelKey}`).toBeTruthy();
    }
    for (const key of ['settings', 'search', 'searchTitle', 'sections', 'menuLoading', 'menuFailed']) expect(nav[key], `${locale} ${key}`).toBeTruthy();
    // Обещания "Разделы появятся позже" больше нет: пустых групп не бывает.
    expect(nav.soon, locale).toBeUndefined();
  }
});

test('visibleItems: пункты группы без пунктов палитры', () => {
  const knowledge = AGENT_NAV_GROUPS.find((g) => g.key === 'knowledge')!;
  expect(visibleItems(knowledge, ENABLED_MILESTONES, 'admin', { kbManager: true }).map((i) => i.key)).toEqual(['kb', 'kbTasks', 'problems', 'devTasks', 'codeKnowledge', 'releases']);
});

test('у каждого действия журнала аудита есть подпись на трёх языках', async () => {
  const { AUDIT_ACTIONS } = await import('@/modules/hdc/pref');
  for (const locale of ['ru', 'uz', 'en']) {
    const actions = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')).agent.settings.audit.actions;
    for (const action of AUDIT_ACTIONS) {
      const [group, name] = action.split('.') as [string, string];
      expect(actions[group]?.[name], `${locale} ${action}`).toBeTruthy();
    }
  }
});

test('RET1. Удержание только у care и admin с доступом к пилоту, в меню и поиске',()=>{
  for(const role of ROLES){
    const allowed=role==='care'||role==='admin';
    expect(paletteEntries(role,{clientCare:true}).some(i=>i.key==='clientCare')).toBe(allowed);
    expect(menuGroups(role,{clientCare:true}).some(g=>g.items.some(i=>i.key==='clientCare'))).toBe(allowed);
    expect(paletteEntries(role).some(i=>i.key==='clientCare')).toBe(false);
  }
});
