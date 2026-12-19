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
