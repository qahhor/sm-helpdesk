import { expect, test } from 'vitest';
import {
  checks,
  defaultChecklist,
  flowFor,
  flowIssue,
  goals,
  rehearsalComplete,
  scopeMatches,
  scopesConflict,
} from '@/modules/hdr/api/contact-scripts';

test('СК-02. У каждого стартового шага есть цель и служебная подсказка на трёх языках', () => {
  for (const goal of goals) {
    const flow = flowFor(goal);
    for (const step of flow) {
      for (const lang of ['ru', 'uz', 'en'] as const) {
        expect(step.purpose?.[lang]).toBeTruthy();
        expect(step.hint?.[lang]).toBeTruthy();
        expect(step.hint?.[lang]).not.toBe(step.prompt[lang]);
      }
    }
    delete flow[1].purpose;
    expect(flowIssue(flow)).toEqual({ key: 'question', code: 'translation' });
    delete flow[0].hint;
    expect(flowIssue(flow)).toEqual({ key: 'start', code: 'translation' });
  }
});

test('ЧЛ-01. Правило по умолчанию задано для каждого пункта', () => {
  expect(Object.keys(defaultChecklist).sort()).toEqual([...checks].sort());
  expect(defaultChecklist.survey).toBe('conditional');
  expect(defaultChecklist.identity).toBe('required');
});

test('СК-03. Шаг и причина ошибки в сценарии', () => {
  const graph = flowFor('callback');
  graph[1].routes.problem = 'start';
  expect(flowIssue(graph)).toMatchObject({ key: 'question', code: 'cycle' });
  graph[1].routes.problem = 'nowhere';
  expect(flowIssue(graph)).toMatchObject({ key: 'question', code: 'missing' });
  delete graph[1].routes.problem;
  expect(flowIssue(graph)).toMatchObject({ key: 'agree', code: 'unreachable' });
  graph[0].prompt.en = ' ';
  expect(flowIssue(graph)).toMatchObject({ key: 'start', code: 'translation' });
});

test('СК-03. Учебные прохождения заканчиваются исходом и покрывают все переходы', () => {
  const graph = flowFor('check');
  const paths = [
    ['yes', 'done'],
    ['yes', 'problem', 'later'],
    ['yes', 'problem', 'assign'],
    ['yes', 'problem', 'stop'],
    ['yes', 'assign'],
    ['later'],
    ['stop'],
  ];
  expect(rehearsalComplete(graph, paths)).toBe(true);
  expect(rehearsalComplete(graph, paths.slice(1))).toBe(false);
  expect(rehearsalComplete(graph, [...paths, ['yes']])).toBe(false);
  expect(rehearsalComplete(graph, [...paths, ['unknown']])).toBe(false);
});

test('СК-04. Непересекающиеся сроки и разные приоритеты не конфликтуют', () => {
  const a = { channel: 'chat', direction: 'in', until: '2026-12-20', priority: 4 } as const;
  expect(scopeMatches(a, { channel: 'chat', direction: 'in' }, '2026-12-20')).toBe(true);
  expect(scopeMatches(a, { channel: 'chat' }, '2026-12-20')).toBe(false);
  expect(scopeMatches(a, { channel: 'chat', direction: 'in' }, '2026-12-21')).toBe(false);
  expect(scopesConflict(a, { ...a, from: '2026-12-21', until: undefined })).toBe(false);
  expect(scopesConflict(a, { ...a, from: '2026-12-20' })).toBe(true);
  expect(scopesConflict(a, { ...a, priority: 5 })).toBe(false);
  expect(scopesConflict(a, { ...a, channel: 'phone' })).toBe(false);
  expect(scopesConflict(a, { ...a, moduleId: 'module' })).toBe(false);
});

test('CC1.17. Шесть разных наборов переходов доступны во всех локалях, старые версии не меняются', () => {
  const routes = new Set<string>();
  for (const goal of goals) {
    const flow = flowFor(goal,true);
    expect(flowIssue(flow)).toBeNull();
    routes.add(JSON.stringify(flow[1].routes));
    expect(flowFor(goal)[1].routes).toEqual({ done:'resolved',problem:'agree',assign:'transfer' });
  }
  expect(routes.size).toBe(goals.length);
});

test('CC1.30. У каждой цели есть дополнительные шаги для уточнения и согласования', () => {
  for (const goal of goals) {
    const flow = flowFor(goal,true);
    expect(flow.map(s=>s.key)).toContain('detail_'+goal);
    expect(flow.find(s=>s.key==='deadline')?.input).toBe('datetime-local');
    expect(flowIssue(flow)).toBeNull();
  }
});
