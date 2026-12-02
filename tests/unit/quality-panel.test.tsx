import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import ru from '../../messages/ru.json';

// Панель "Замечания AI" (веха K5, поток В, задача 10; UX-W-08, SK1 шаг 3; решения 13-15 плана K5). Тексты из
// messages/ru.json, действия сервера подменены: проверяется только то, что панель показывает. Замечания по порядку
// блоков, у каждого "AI, не проверено", "Перейти к блоку", "Применить" и "Отклонить"; изменённый блок назван, применить
// его нельзя; предложение простым текстом, ссылок в нём нет; одна живая область с короткой фразой.

vi.mock('@/app/[locale]/(agent)/agent/solutions/[number]/actions/quality', () => ({
  requestQualityAction: async () => ({ ok: true, result: { status: 'pending' } }),
  qualityReportAction: async () => ({ ok: true, result: null }),
  resolveFindingAction: async () => ({ ok: true, result: { status: 'rejected' } }),
}));

const { QualityPanel } = await import('@/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/QualityPanel');
const labels = ru.agent.kb.quality.panel;

const finding = (over: Record<string, unknown> = {}) => ({
  findingId: '11111111-1111-4111-8111-111111111111',
  blockId: 'qstp000001p',
  blockHash: '0000000000000a',
  kind: 'clarity',
  source: 'model',
  text: 'Фраза перегружена.',
  suggestion: 'Откройте раздел Склад.',
  status: 'open',
  canApply: true,
  ...over,
});
const report = (findings: ReturnType<typeof finding>[], over: Record<string, unknown> = {}) => ({
  reportId: '22222222-2222-4222-8222-222222222222',
  versionId: '33333333-3333-4333-8333-333333333333',
  state: 'ready',
  droppedCount: 0,
  findings,
  openCount: findings.filter((item) => item.status === 'open').length,
  canResolve: true,
  ...over,
});
const render = (props: Record<string, unknown>) => {
  const all = { number: 42, locale: 'ru', versionId: '33333333-3333-4333-8333-333333333333', revision: 'r1', enabled: true, canRequest: true, report: null, labels, ...props } as Parameters<typeof QualityPanel>[0];
  return renderToStaticMarkup(<QualityPanel {...all} />);
};
const statusRegions = (html: string) => html.match(/role="status"/g) ?? [];

test('проверка не запускалась: подсказка и кнопка "Проверить с Claude", одна живая область', () => {
  const html = render({});
  expect(html).toContain(labels.notRun);
  expect(html).toContain(`>${labels.run}<`);
  expect(statusRegions(html)).toHaveLength(1);
});

test('проверка выключена настройкой: кнопки нет, сказано почему', () => {
  const html = render({ enabled: false });
  expect(html).toContain(labels.disabled);
  expect(html).not.toContain(`>${labels.run}<`);
});

test('готовится: фраза ожидания, кнопки запуска нет', () => {
  const html = render({ report: report([], { state: 'pending' }) });
  expect(html).toContain(labels.pending);
  expect(html).not.toContain(`>${labels.run}<`);
});

test('итог без замечаний и итоги отказа названы своими словами', () => {
  expect(render({ report: report([]) })).toContain(labels.empty);
  for (const state of ['failed', 'unavailable', 'limited', 'refused'] as const) expect(render({ report: report([], { state }) })).toContain(labels.states[state]);
});

test('замечания: пометка "AI, не проверено", вид, текст, предложение текстом без ссылок, действия у каждого', () => {
  const html = render({
    report: report([
      finding(),
      finding({ findingId: '44444444-4444-4444-8444-444444444444', blockId: 'title', kind: 'structure', suggestion: 'Смотрите https://evil.example/x', canApply: false }),
    ]),
  });
  expect(html.match(new RegExp(labels.aiMark, 'g'))).toHaveLength(2);
  expect(html).toContain(labels.kinds.clarity);
  expect(html).toContain(labels.kinds.structure);
  expect(html).toContain('Фраза перегружена.');
  expect(html).toContain('Смотрите https://evil.example/x');
  expect(html).not.toContain('<a ');
  expect(html).toContain(labels.blockTitle);
  expect(html.match(new RegExp(`>${labels.goTo}<`, 'g'))).toHaveLength(2);
  // "Применить" только там, где сервер разрешил; "Отклонить" у обоих открытых.
  expect(html.match(new RegExp(`>${labels.apply}<`, 'g'))).toHaveLength(1);
  expect(html.match(new RegExp(`>${labels.reject}<`, 'g'))).toHaveLength(2);
  expect(html).toContain(labels.open.replace('{count}', '2'));
  expect(statusRegions(html)).toHaveLength(1);
});

test('блок изменён после проверки: сказано, применить нельзя, отклонить можно; решённые замечания без кнопок', () => {
  const html = render({
    report: report([
      finding({ status: 'stale', canApply: false }),
      finding({ findingId: '55555555-5555-4555-8555-555555555555', status: 'applied', canApply: false }),
      finding({ findingId: '66666666-6666-4666-8666-666666666666', status: 'rejected', canApply: false }),
    ]),
  });
  expect(html).toContain(labels.stale);
  expect(html).not.toContain(`>${labels.apply}<`);
  expect(html.match(new RegExp(`>${labels.reject}<`, 'g'))).toHaveLength(1);
  expect(html).toContain(labels.applied);
  expect(html).toContain(labels.rejected);
});

test('уровень 1 читает замечания без кнопок решения и запуска', () => {
  const html = render({ canRequest: false, report: report([finding()], { canResolve: false }) });
  expect(html).not.toContain(`>${labels.apply}<`);
  expect(html).not.toContain(`>${labels.reject}<`);
  expect(html).not.toContain(`>${labels.rerun}<`);
  expect(html).toContain(`>${labels.goTo}<`);
});

test('отброшенные замечания модели посчитаны; замечание кода помечено глоссарием', () => {
  const html = render({ report: report([finding({ source: 'code', kind: 'term', text: '«Склад» → «Хранилище»' })], { droppedCount: 30 }) });
  expect(html).toContain(labels.dropped.replace('{count}', '30'));
  expect(html).toContain(labels.codeMark);
  expect(html).not.toContain(labels.aiMark);
});
