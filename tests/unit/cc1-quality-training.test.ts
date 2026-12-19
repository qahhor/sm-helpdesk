import { expect, test } from 'vitest';
import { trainingLab, blindTrainingReview } from '@/modules/hdt/contact-training';
import { QA_CRITERIA } from '@/modules/hdt/pref';

const sample = {
  synthetic: true,
  channel: 'phone',
  language: 'en',
  source: 'example',
  version: 1,
  lines: [
    { id: 'q', speaker: 'client', from: 0, to: 2, text: 'Question' },
    { id: 'a', speaker: 'staff', from: 2, to: 6, text: 'Reply' },
  ],
};
const analysis = {
  issue: { text: 'Question', source: 'q' },
  actions: [],
  promises: [],
  concerns: [],
  findings: QA_CRITERIA.map((criterion) => ({ criterion, confidence: 1, value: 2, evidence: 'a', advice: 'Advice' })),
};

test('П24-П25. Перекрытие голосов, истечение источника и замена версии исключают повторную оценку', async () => {
  let now = 1;
  const lab = trainingLab(
    () => true,
    'sample',
    async () => analysis,
    { clock: () => now },
  );
  expect((await lab({ ...sample, lines: [sample.lines[0], { ...sample.lines[1], from: 1 }] })).status).toBe('manual');
  expect((await lab({ ...sample, expires: 5 })).status).toBe('draft');
  const next = { ...sample, version: 2, expires: 5 };
  expect((await lab(next)).status).toBe('draft');
  expect((await lab({ ...sample, expires: 5 })).status).toBe('stale');
  expect(lab.stats().stored).toBe(1);
  now = 5;
  expect((await lab(next)).status).toBe('manual');
  expect(lab.stats().stored).toBe(0);
});

test('П26. Два независимых голоса, третий при расхождении. Оценка модели скрыта до решения', () => {
  const first = { values: [2, 2, 1, 2, 1], critical: false };
  const review = blindTrainingReview({
    synthetic: true,
    id: 'example',
    channel: 'phone',
    language: 'en',
    prediction: first,
    linksValid: true,
    speakersValid: true,
    privacyValid: true,
    model: 'test',
    rules: 1,
    instruction: 'a',
    dataset: 'control',
  });
  expect(review.vote('a', first)).toEqual({ status: 'waiting' });
  expect(() => review.vote('a', first)).toThrow();
  expect(review.vote('b', null)).toEqual({ status: 'disputed' });
  expect(() => review.vote('b', first)).toThrow();
  expect(review.vote('c', first)).toMatchObject({
    status: 'done',
    result: { adjudicated: first, prediction: first, reviewers: ['a', 'b'] },
    adjudicator: 'c',
  });
  expect(() => review.vote('d', first)).toThrow();
});
