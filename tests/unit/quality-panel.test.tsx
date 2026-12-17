import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import ru from '../../messages/ru.json';

// Панель "Замечания Теза" (веха K5, поток В, задача 10; UX-W-08, SK1 шаг 3; решения 13-15 плана K5). Тексты из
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

// Решение 0244, U-I1, U-M3, U-M5: "Применить" в два шага. Сервер проверяет и отдаёт текст, панель вставляет его, только
// если блок в редакторе тот же, и лишь затем записывает решение с хешем блока после вставки.
const { applyFinding } = await import('@/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/apply-finding');

type Calls = { prepare: string[]; record: string[]; inserted: string[] };
function deps(over: Partial<Parameters<typeof applyFinding>[1]> = {}) {
  const calls: Calls = { prepare: [], record: [], inserted: [] };
  let block: unknown = { type: 'paragraph', attrs: { id: 'qstp000001p' }, content: [{ type: 'text', text: 'Откройте Склад' }] };
  const all: Parameters<typeof applyFinding>[1] = {
    status: () => 'ready',
    blockJson: () => block,
    // Хеш блока проверки "0000000000000a" только у исходного текста, у любого другого свой.
    hash: (node) => {
      const text = (node as { content: { text: string }[] }).content[0]!.text;
      return text === 'Откройте Склад' ? '0000000000000a' : `h${text.length.toString(16).padStart(13, '0')}`;
    },
    prepare: async (hash) => {
      calls.prepare.push(hash);
      return { ok: true, result: { status: 'prepared', text: 'Откройте раздел Склад.' } };
    },
    insert: (_blockId, text, expected) => {
      if (all.hash(block) !== expected) return false;
      block = { type: 'paragraph', attrs: { id: 'qstp000001p' }, content: [{ type: 'text', text }] };
      calls.inserted.push(text);
      return true;
    },
    saveDraft: async () => true,
    record: async (hash) => {
      calls.record.push(hash);
      return { ok: true, result: { status: 'applied' } };
    },
    ...over,
  };
  return { all, calls, edit: (text: string) => (block = { type: 'paragraph', attrs: { id: 'qstp000001p' }, content: [{ type: 'text', text }] }) };
}

test('U-I1: применить: сервер проверил, текст вставлен, решение записано с хешем блока после вставки', async () => {
  const d = deps();
  expect(await applyFinding(finding(), d.all)).toBe('applied');
  expect(d.calls.prepare).toEqual(['0000000000000a']);
  expect(d.calls.inserted).toEqual(['Откройте раздел Склад.']);
  expect(d.calls.record).toHaveLength(1);
  expect(d.calls.record[0]).not.toBe('0000000000000a');
});

test('U-I1: автор изменил блок, пока шёл запрос: его текст на месте, решение не записано', async () => {
  let release: () => void = () => undefined;
  const d = deps();
  const waiting = new Promise<void>((resolve) => (release = resolve));
  d.all.prepare = async () => {
    await waiting;
    return { ok: true, result: { status: 'prepared', text: 'Откройте раздел Склад.' } };
  };
  const outcome = applyFinding(finding(), d.all);
  d.edit('Откройте Склад и правка автора');
  release();
  expect(await outcome).toBe('stale');
  expect(d.calls.inserted).toEqual([]);
  expect(d.calls.record).toEqual([]);
});

test('конфликт сохранения оставляет замечание открытым', async () => {
  const d = deps({ saveDraft: async () => false });
  expect(await applyFinding(finding(), d.all)).toBe('not_recorded');
  expect(d.calls.inserted).toHaveLength(1);
  expect(d.calls.record).toEqual([]);
});

test('если автор исправил блок во время сохранения, принятие не записывается', async () => {
  const d = deps();
  d.all.saveDraft = async () => {
    d.edit('Новый текст автора');
    return true;
  };
  expect(await applyFinding(finding(), d.all)).toBe('not_recorded');
  expect(d.calls.record).toEqual([]);
});

test('U-M3: редактор только для чтения или ещё не загружен: своя причина, а не "блок изменён"; сервер не вызывается', async () => {
  for (const status of ['readonly', 'missing'] as const) {
    const d = deps({ status: () => status, blockJson: () => null });
    expect(await applyFinding(finding(), d.all)).toBe('readonly');
    expect(d.calls.prepare).toEqual([]);
  }
});

test('U-M5: хеш блока считается по редактору: блок изменён до нажатия, сервер не вызывается; запись решения несёт хеш вставленного блока', async () => {
  const d = deps();
  d.edit('Другой текст');
  expect(await applyFinding(finding(), d.all)).toBe('stale');
  expect(d.calls.prepare).toEqual([]);
  const e = deps();
  expect(await applyFinding(finding(), e.all)).toBe('applied');
  expect(e.calls.record).toEqual([e.all.hash(e.all.blockJson('qstp000001p'))]);
});

test('U-I1: текст вставлен, а решение не записалось: панель говорит об этом отдельно', async () => {
  const d = deps({ record: async () => ({ ok: false, code: 'failed' }) });
  expect(await applyFinding(finding(), d.all)).toBe('not_recorded');
  expect(d.calls.inserted).toHaveLength(1);
});

test('U-I9: проверка ждёт дольше 3 минут: сказано, что идёт дольше обычного, и есть "Проверить снова"', () => {
  const fresh = render({ report: report([], { state: 'pending', pendingSec: 20 }) });
  expect(fresh).toContain(labels.pending);
  expect(fresh).not.toContain(labels.overdue);
  expect(fresh).not.toContain(`>${labels.rerun}<`);
  const late = render({ report: report([], { state: 'pending', pendingSec: 200 }) });
  expect(late).toContain(labels.overdue);
  expect(late).toContain(`>${labels.rerun}<`);
});
