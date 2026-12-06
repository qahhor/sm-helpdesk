import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { RATE_INITIAL, rateFormError, rateValuesOf } from '@/ui/ticket/rate-check';
import { RateFields, type RateLabels } from '@/ui/ticket/RateFields';

// Оценка клиента (FR-TK-11; аудит 06.12.2026, К1): без заранее выбранной оценки, при ошибке ввод остаётся на месте.

const labels: RateLabels = {
  title: 'Оцените решение',
  score: 'Оценка',
  reason: 'Что пошло не так',
  reasonHint: 'Нужно при оценке 1-3.',
  comment: 'Комментарий',
  submit: 'Оценить',
  scores: ['1', '2', '3', '4', '5'].map((value) => ({ value, label: `${value} из 5` })),
  reasons: ['slow', 'not_solved', 'unclear', 'other'].map((value) => ({ value, label: value })),
  errors: { score: 'Выберите оценку', reason: 'Выберите, что пошло не так', invalid_input: 'Проверьте поля формы' },
};

const form = (entries: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
};

test('новая форма: ни одна оценка не выбрана заранее', () => {
  const html = renderToStaticMarkup(<RateFields number={42} state={RATE_INITIAL} pending={false} labels={labels} />);
  expect(html).toContain('name="score"');
  expect(html).not.toContain('checked');
  expect(html).not.toContain('role="alert"');
});

test('проверка до отправки: без оценки ошибка score, при оценке 1-3 без причины ошибка reason', () => {
  expect(rateFormError(form({ number: '42' }))).toBe('score');
  expect(rateFormError(form({ number: '42', score: '9' }))).toBe('score');
  expect(rateFormError(form({ number: '42', score: '2' }))).toBe('reason');
  expect(rateFormError(form({ number: '42', score: '2', reason: 'slow' }))).toBeNull();
  expect(rateFormError(form({ number: '42', score: '5' }))).toBeNull();
});

test('после ошибки оценка, причина и комментарий на месте, ошибка рядом с формой', () => {
  const values = rateValuesOf(form({ number: '42', score: '2', comment: 'Долго ждали' }));
  const html = renderToStaticMarkup(<RateFields number={42} state={{ error: 'reason', values, attempt: 1 }} pending={false} labels={labels} />);
  const scoreTwo = /<input[^>]*name="score"[^>]*value="2"[^>]*>|<input[^>]*value="2"[^>]*name="score"[^>]*>/.exec(html)?.[0] ?? '';
  expect(scoreTwo).toContain('checked');
  expect(html.match(/checked/g)).toHaveLength(1);
  expect(html).toContain('Долго ждали');
  expect(html).toContain('Выберите, что пошло не так');
  expect(html).toContain('id="rate-error"');
});
