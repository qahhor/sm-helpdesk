import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { ChoiceGroup } from '@/ui/components/choice-group';
import { RadioGroup } from '@/ui/components/radio-group';

// Веха U2, шаг U2-5и (docs/archive/plans/U2.md): новое обращение по холсту "2 · Кабинет и обращения", метки Н1-Н3.
const options = [
  { value: 'org', label: 'Моя организация' },
  { value: 'private', label: 'Только я' },
];

test('переключателем (тип, кто видит): обычные переключатели под видом ws-seg, выбранный залит цветом текста', () => {
  const out = renderToStaticMarkup(<ChoiceGroup name="visibility" legend="Кто видит" options={options} value="org" onChange={() => {}} look="segmented" />);
  expect(out).toMatch(/data-look="segmented"[^>]*class="[^"]*\bring-input\b/);
  expect(out).toContain('has-[:checked]:bg-foreground');
  expect(out).toContain('has-[:checked]:text-card');
  // Переключатель прозрачным слоем на весь вариант: нажатие приходится на него самого (браузерные тесты проверяют,
  // что точку нажатия не перекрывает подпись).
  expect(out).toMatch(/<input type="radio"[^>]*class="[^"]*\babsolute\b[^"]*\binset-0\b[^"]*\bsize-full\b[^"]*\bappearance-none\b/);
});

test('плитками (влияние на работу): две колонки от 600 px, выбранная плитка с контуром бренда, пояснение внутри', () => {
  const out = renderToStaticMarkup(
    <ChoiceGroup
      name="impact"
      legend="Влияние на работу"
      options={[
        { value: 'blocker', label: 'Работа остановлена', hint: 'Никто не может работать' },
        { value: 'minor', label: 'Неудобство' },
      ]}
      value="blocker"
      onChange={() => {}}
      look="tiles"
    />,
  );
  expect(out).toMatch(/data-look="tiles"[^>]*class="[^"]*\btablet:grid-cols-2\b/);
  expect(out).toContain('has-[:checked]:shadow-primary-ring');
  expect(out).toContain('aria-describedby="radio-impact-blocker-hint"');
  // Имя переключателя только подпись (тесты выбирают вариант по точному имени), пояснение описанием.
  expect(out).toContain('aria-labelledby="radio-impact-blocker-label"');
  expect(out).toContain('<span id="radio-impact-blocker-label" class="font-semibold">Работа остановлена</span>');
});

test('RadioGroup остался прежним: обычные переключатели строкой, вид look только в ChoiceGroup (бюджет скриптов)', () => {
  const out = renderToStaticMarkup(<RadioGroup name="type" legend="Тип" options={options} />);
  expect(out).not.toContain('data-look');
  expect(out).toContain('size-5 accent-primary');
  expect(readFileSync('src/app/[locale]/(portal)/tickets/new/NewTicketForm.tsx', 'utf8')).not.toContain('<RadioGroup');
});

test('форма нового обращения на карточке, тип и видимость переключателем, влияние плитками', () => {
  const form = readFileSync('src/app/[locale]/(portal)/tickets/new/NewTicketForm.tsx', 'utf8');
  expect(form).toMatch(/name="type"[^>]*look="segmented"/);
  expect(form).toMatch(/name="visibility"[^>]*look="segmented"/);
  expect(form).toContain('look="tiles"');
  const page = readFileSync('src/app/[locale]/(portal)/tickets/new/page.tsx', 'utf8');
  expect(page).toContain('data-new-ticket-card');
});
