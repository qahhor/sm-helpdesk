import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { AGENT_NAV_GROUPS, ENABLED_MILESTONES, visibleItems } from '@/ui/shell/agent/nav-config';

test('пять групп в порядке таблицы раздела 8.11 ТЗ', () => {
  expect(AGENT_NAV_GROUPS.map((g) => g.key)).toEqual(['work', 'knowledge', 'clients', 'analytics', 'settings']);
});

test('пункты будущих вех скрыты, группы остаются', () => {
  const work = AGENT_NAV_GROUPS[0];
  expect(visibleItems(work, new Set(['M0']), 'agent_l1')).toEqual([]);
  expect(visibleItems(work, new Set(['M0', 'M1', 'M2', 'M3']), 'agent_l1').map((i) => i.key)).toEqual(['queues']);
});

test('состав групп этапа 1 и вехи, в которых пункты появляются', () => {
  const items = Object.fromEntries(
    AGENT_NAV_GROUPS.map((g) => [g.key, g.items.map((i) => `${i.key}:${i.availableFrom}`)]),
  );
  expect(items).toEqual({
    work: ['queues:M3', 'chats:C3', 'calls:C6'],
    knowledge: ['solutions:M5', 'kb:K1', 'kbTasks:K2', 'candidates:M5c', 'problems:M5c', 'codeKnowledge:M8c', 'kbSpaces:K0'],
    clients: ['organizations:M1', 'ideas:M7', 'announcements:M5c', 'releases:K6'],
    analytics: ['metrics:M8', 'digests:M8b', 'aiReview:M5b'],
    settings: ['all:M1', 'telegramGroups:M1'],
  });
});

test('включены вехи M0-M3, M5, M5b, M5c, M7, M8, M8b, M8c, K0, K1 и K2: в группе "Работа" пункт "Очереди" виден всем сотрудникам', () => {
  expect([...ENABLED_MILESTONES]).toEqual(['M0', 'M1', 'M2', 'M3', 'M5', 'M5b', 'M5c', 'M7', 'M8', 'M8b', 'M8c', 'K0', 'K1', 'K2', 'K6', 'C3', 'C6']);
  const work = AGENT_NAV_GROUPS.find((g) => g.key === 'work');
  // "Чаты" (веха C3) и "Звонки" (веха C6) видят линии и администратор, не product.
  for (const role of ['agent_l1', 'agent_l2', 'care', 'admin'] as const) expect(visibleItems(work!, ENABLED_MILESTONES, role).map((i) => i.key), role).toEqual(['queues', 'chats', 'calls']);
  expect(visibleItems(work!, ENABLED_MILESTONES, 'product').map((i) => i.key)).toEqual(['queues']);
});

test('в группе "Клиенты" пункты "Организации" (M1), "Идеи" (M7) и "Объявления" (M5c, читают все) видны всем сотрудникам', () => {
  const group = AGENT_NAV_GROUPS.find((g) => g.key === 'clients');
  for (const role of ['agent_l1', 'agent_l2', 'care', 'product', 'admin'] as const) {
    const editor = role === 'product' || role === 'admin';
    expect(visibleItems(group!, ENABLED_MILESTONES, role).map((i) => i.key), role).toEqual(['organizations', 'ideas', 'announcements', ...(editor ? ['releases'] : [])]);
  }
});

test('веха M8 включает "Показатели", M5b "Разбор ответов AI" (FR-AI-16), M8b "Сводки" для всех сотрудников', () => {
  expect([...ENABLED_MILESTONES]).toContain('M8b');
  const analytics = AGENT_NAV_GROUPS.find((g) => g.key === 'analytics')!;
  for (const role of ['agent_l1', 'agent_l2', 'care', 'product', 'admin'] as const)
    expect(visibleItems(analytics, ENABLED_MILESTONES, role).map((i) => i.href), role).toEqual(['/agent/metrics', '/agent/digests', '/agent/ai-review']);
  for (const group of AGENT_NAV_GROUPS) for (const item of visibleItems(group, ENABLED_MILESTONES, 'admin')) expect(['M1', 'M3', 'M5', 'M5b', 'M5c', 'M7', 'M8', 'M8b', 'M8c', 'K0', 'K1', 'K2', 'K6', 'C3', 'C6'], item.key).toContain(item.availableFrom);
});

// Волна W15, A1.1 (решения 0221 и 0224): "Кандидаты" видит сотрудник с правом на очередь (уровень во "Внутреннем"), роль
// не важна: без права пункта нет ни у кого, с правом он есть и у product.
test('веха M5c: "Известные проблемы" всем сотрудникам, "Кандидаты" по праву на очередь, роль не важна; веха M8c: "Знания из кода" agent_l2, care, admin (FR-CODE-11)', () => {
  const knowledge = AGENT_NAV_GROUPS.find((g) => g.key === 'knowledge')!;
  const can = { kbCandidates: true };
  for (const role of ['agent_l2', 'care', 'admin'] as const)
    expect(visibleItems(knowledge, ENABLED_MILESTONES, role, can).map((i) => i.href), role).toEqual(['/agent/solutions', '/agent/kb', '/agent/kb/tasks', '/agent/candidates', '/agent/problems', '/agent/code-knowledge']);
  // Веха K1, задача 9: "База знаний" видит любой сотрудник, статьи в списке по уровню в пространстве.
  expect(visibleItems(knowledge, ENABLED_MILESTONES, 'agent_l1', can).map((i) => i.href)).toEqual(['/agent/solutions', '/agent/kb', '/agent/kb/tasks', '/agent/candidates', '/agent/problems']);
  expect(visibleItems(knowledge, ENABLED_MILESTONES, 'product').map((i) => i.href)).toEqual(['/agent/solutions', '/agent/kb', '/agent/kb/tasks', '/agent/problems']);
  expect(visibleItems(knowledge, ENABLED_MILESTONES, 'product', can).map((i) => i.href)).toContain('/agent/candidates');
  for (const role of ['agent_l1', 'agent_l2', 'care', 'product', 'admin'] as const) {
    expect(visibleItems(knowledge, ENABLED_MILESTONES, role).map((i) => i.href), role).not.toContain('/agent/candidates');
    expect(visibleItems(knowledge, ENABLED_MILESTONES, role, { kbCandidates: false }).map((i) => i.href), role).not.toContain('/agent/candidates');
  }
  expect(visibleItems(knowledge, ENABLED_MILESTONES, null, can).map((i) => i.href)).not.toContain('/agent/candidates');
});

test('веха K0: "Пространства базы знаний" видит только сотрудник с уровнем "Управляющий" хотя бы в одном пространстве, роль не важна', () => {
  const knowledge = AGENT_NAV_GROUPS.find((g) => g.key === 'knowledge')!;
  for (const role of ['agent_l1', 'agent_l2', 'care', 'product', 'admin'] as const) {
    expect(visibleItems(knowledge, ENABLED_MILESTONES, role).map((i) => i.href), role).not.toContain('/agent/kb/spaces');
    expect(visibleItems(knowledge, ENABLED_MILESTONES, role, { kbManager: true }).map((i) => i.href), role).toContain('/agent/kb/spaces');
  }
});

test('веха K2: "Мои задачи" базы знаний видит каждый сотрудник, подпись в пространстве имён вехи', () => {
  const knowledge = AGENT_NAV_GROUPS.find((g) => g.key === 'knowledge')!;
  const item = knowledge.items.find((i) => i.key === 'kbTasks');
  expect(item).toMatchObject({ href: '/agent/kb/tasks', availableFrom: 'K2', labelKey: 'agent.kb.tasks.nav' });
  for (const role of ['agent_l1', 'agent_l2', 'care', 'product', 'admin'] as const) expect(visibleItems(knowledge, ENABLED_MILESTONES, role).map((i) => i.href), role).toContain('/agent/kb/tasks');
});

test('пункт "Все настройки" виден только администратору, "Группы Telegram" сотруднику поддержки (веха C2)', () => {
  const settings = AGENT_NAV_GROUPS.find((g) => g.key === 'settings')!;
  expect(visibleItems(settings, ENABLED_MILESTONES, 'admin').map((i) => i.key)).toEqual(['all']);
  expect(visibleItems(settings, ENABLED_MILESTONES, 'care').map((i) => i.key)).toEqual(['telegramGroups']);
  for (const role of ['agent_l1', 'agent_l2', 'product'] as const) expect(visibleItems(settings, ENABLED_MILESTONES, role)).toEqual([]);
});

test('у каждой группы и каждого пункта есть подпись на трёх языках', () => {
  for (const locale of ['ru', 'uz', 'en']) {
    const messages = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'));
    const nav = messages.agent.nav;
    // Подпись пункта: agent.nav.items.<key> или свой ключ labelKey (пункт вехи K0 держит подпись в своём пространстве имён).
    const at = (path: string) => path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], messages);
    for (const group of AGENT_NAV_GROUPS) {
      expect(nav.groups[group.key], `${locale} ${group.key}`).toBeTruthy();
      for (const item of group.items) expect(item.labelKey ? at(item.labelKey) : nav.items[item.key], `${locale} ${item.key}`).toBeTruthy();
    }
  }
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
