import { test, expect } from 'vitest';
import { benchmark } from '@/modules/hdt/contact-benchmark';
import { trainingLab } from '@/modules/hdt/contact-training';

test('П26. Учебные данные не подтверждают приёмку и группы не усредняются', () => {
  const samples = ['ru', 'uz', 'en'].flatMap((language) =>
    ['phone', 'chat'].flatMap((channel) =>
      Array.from({ length: 50 }, (_, i) => {
        const grade = i < 10 ? null : { critical: i < 20, values: [2, 2, 2, 1, 1] };
        return {
          id: language + channel + i,
          language,
          channel,
          synthetic: true,
          reviewers: ['a', 'b'],
          first: grade,
          second: grade,
          prediction: grade,
          linksValid: true,
          speakersValid: true,
          privacyValid: true,
        };
      }),
    ),
  );
  expect(benchmark(samples).map((g) => [g.n, g.synthetic, g.passed])).toEqual(Array(6).fill([0, 50, false]));
  // Имитируем вход проверяющих исключительно для теста расчёта границ.
  const fixture = samples.map((s) => ({ ...s, synthetic: false }));
  expect(benchmark(fixture).every((g) => g.passed)).toBe(true);
  fixture[10]!.prediction = null;
  expect(benchmark(fixture).filter((g) => !g.passed)).toMatchObject([{ channel: 'phone', language: 'ru', missed: 1 }]);
  expect(() => benchmark(fixture, ['ruchat0'])).toThrow();
  expect(() => benchmark([{ ...fixture[0], reviewers: ['a', 'a'] }])).toThrow();
  expect(() => benchmark([{ ...fixture[0], reviewers: [' a ', 'a'] }])).toThrow();
  expect(() => benchmark([{ ...fixture[0], reviewers: [' ', 'b'] }])).toThrow();
  expect(() => benchmark(fixture, [' ruchat0 '])).toThrow();
  expect(() => benchmark([{ ...fixture[0], id: '  ' }])).toThrow();
});

test('П24-П25. Отключение очищает очередь и прерывает вычисление, бюджет сохраняется', async () => {
  const lab = trainingLab(
    () => true,
    'test',
    (_, signal) => new Promise((resolve) => signal.addEventListener('abort', () => resolve(null))),
    { maxRuns: 2, parallel: 1 },
  );
  const sample = (id: string) => ({
    synthetic: true,
    channel: 'chat',
    language: 'uz',
    lines: [
      { id, speaker: 'client', text: 'test' },
      { id: 'b', speaker: 'staff', text: 'test' },
    ],
  });
  const tasks = [lab(sample('a')), lab(sample('a')), lab(sample('c'))];
  expect(lab.stats()).toMatchObject({ runs: 2, active: 1, queued: 1 });
  lab.clear();
  expect((await Promise.all(tasks)).every((r) => r.status === 'disabled')).toBe(true);
  expect(lab.stats().stored).toBe(0);
  expect((await lab(sample('d'))).status).toBe('manual');
});

test('П26. Согласие по каждому критерию, разногласие требует отдельного арбитра', () => {
  const first = { critical: false, values: [2, 2, 1, 2, 1] };
  const prediction = { critical: false, values: [2, 2, 0, 2, 1] };
  const row = {
    id: 'sample',
    channel: 'chat',
    language: 'ru',
    synthetic: false,
    reviewers: ['a', 'b'],
    first,
    second: null,
    prediction,
    linksValid: true,
    speakersValid: true,
    privacyValid: true,
  };
  expect(benchmark([row])[0]).toMatchObject({ pending: 1, graded: 0 });
  expect(() => benchmark([{ ...row, adjudicated: first, adjudicator: 'b' }])).toThrow();
  const group = benchmark([{ ...row, adjudicated: first, adjudicator: 'c' }])[0]!;
  expect(group).toMatchObject({ agreement: 0.8, meanError: 10, graded: 1, passed: false });
  expect(group.criteria.map((item) => item.agreement)).toEqual([1, 1, 0, 1, 1]);
  expect(benchmark([])[0]!.criteria.every((item) => item.agreement === null)).toBe(true);
});
