import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { RadioGroup } from '@/ui/components/radio-group';

// Выбор варианта с пояснением под каждым вариантом и ошибкой у группы (UX6, К3: влияние на работу без значения по
// умолчанию, решение 0319). Имя переключателя остаётся названием варианта: пояснение связано через aria-describedby.

const impacts = [
  { value: 'blocker', label: 'Работа остановлена', hint: 'Не можете продолжать работу' },
  { value: 'minor', label: 'Неудобство', hint: 'Работать можно, но неудобно' },
];

test('пояснение варианта связано с переключателем и не входит в его подпись', () => {
  const html = renderToStaticMarkup(<RadioGroup name="impact" legend="Влияние на работу" options={impacts} value="" onChange={() => {}} />);
  expect(html).toContain('id="radio-impact-blocker-hint"');
  expect(html).toMatch(/value="blocker"[^>]*aria-describedby="radio-impact-blocker-hint"|aria-describedby="radio-impact-blocker-hint"[^>]*value="blocker"/);
  expect(html).toContain('Не можете продолжать работу');
  // Ничего не выбрано заранее.
  expect(html).not.toContain('checked=""');
});

test('ошибка группы видна текстом и связана с группой', () => {
  const html = renderToStaticMarkup(
    <RadioGroup name="impact" legend="Влияние на работу" options={impacts} value="" onChange={() => {}} error="Выберите, насколько это мешает работе" />,
  );
  expect(html).toContain('id="radio-impact-error"');
  expect(html).toContain('Выберите, насколько это мешает работе');
  expect(html).toMatch(/<fieldset[^>]*aria-describedby="[^"]*radio-impact-error/);
});

test('без пояснений и ошибки разметка прежняя: варианты в строку, без лишних связей', () => {
  const html = renderToStaticMarkup(<RadioGroup name="type" legend="Тип" options={[{ value: 'bug', label: 'Ошибка' }]} defaultValue="bug" />);
  expect(html).not.toContain('aria-describedby');
  expect(html).not.toContain('aria-invalid');
  expect(html).toContain('flex-wrap');
});
