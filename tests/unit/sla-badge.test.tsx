import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { firstResponseLine, SlaBadge, slaLabelKey } from '@/ui/agent/SlaBadge';
import { forbiddenWordsIn } from '../../scripts/checks/messages.mjs';

// Срок в очереди: текстом и цветом, три состояния (UX-A-08, FR-SLA-06).

test('SlaBadge: спокойно, скоро при остатке меньше 20%, нарушен; цвет из токенов, состояние текстом', () => {
  const calm = renderToStaticMarkup(<SlaBadge phase="calm" label="3 ч" />);
  const soon = renderToStaticMarkup(<SlaBadge phase="soon" label="9 мин" />);
  const breached = renderToStaticMarkup(<SlaBadge phase="breached" label="нарушен" />);
  expect(calm).toContain('data-sla="calm"');
  expect(calm).toContain('text-label-gray-fg');
  expect(soon).toContain('text-label-orange-fg');
  expect(breached).toContain('text-destructive-on-bg');
  for (const [html, text] of [
    [calm, '3 ч'],
    [soon, '9 мин'],
    [breached, 'нарушен'],
  ] as const)
    expect(html).toContain(text);
});

test('подпись срока: минуты до часа, рабочие часы после, нарушен только после наступления срока', () => {
  expect(slaLabelKey(41, false, 'business')).toEqual({ key: 'minutes', value: 41 });
  // Часы рабочие (аудит 06.12.2026, С10): "56 раб. ч", а не "56 ч", которые читаются как обычные часы.
  expect(slaLabelKey(60, false, 'business')).toEqual({ key: 'workHours', value: 1 });
  expect(slaLabelKey(179, false, 'business')).toEqual({ key: 'workHours', value: 2 });
  expect(slaLabelKey(56 * 60 + 59, false, 'business')).toEqual({ key: 'workHours', value: 56 });
  expect(slaLabelKey(0, true, 'business')).toEqual({ key: 'breached', value: 0 });
  expect(slaLabelKey(null, false, 'business')).toEqual({ key: 'none', value: 0 });
});

test('круглосуточный отсчёт: часы обычные, "56 ч" без "раб." (С10)', () => {
  expect(slaLabelKey(56 * 60 + 59, false, '24x7')).toEqual({ key: 'hours', value: 56 });
  expect(slaLabelKey(41, false, '24x7')).toEqual({ key: 'minutes', value: 41 });
  expect(slaLabelKey(0, true, '24x7')).toEqual({ key: 'breached', value: 0 });
});

test('ночью и в выходной до срока в начале рабочего дня рабочих минут 0, но срок не нарушен (аудит 06.12.2026, С1)', () => {
  // Обращение воскресенья 22:00 со сроком в понедельник 08:00: до срока 0 рабочих минут, срок ещё впереди.
  expect(slaLabelKey(0, false, 'business')).toEqual({ key: 'workStart', value: 0 });
});

test('срок был нарушен (аудит 06.12.2026, С3): красная подпись нарушения и рядом новый срок', () => {
  const html = renderToStaticMarkup(<SlaBadge phase="calm" label="3 ч" wasBreached="срок был нарушен" />);
  expect(html).toContain('data-sla="calm"');
  expect(html).toContain('data-sla-was-breached=""');
  expect(html).toContain('text-destructive-on-bg');
  expect(html).toContain('срок был нарушен');
  expect(html).toContain('3 ч');
  // Без признака подписи нарушения нет.
  expect(renderToStaticMarkup(<SlaBadge phase="calm" label="3 ч" />)).not.toContain('data-sla-was-breached');
});

test('сокращение "раб. ч" и пометка "с опозданием" проходят проверку голоса (С10)', () => {
  for (const text of ['56 раб. ч', 'дан 10.12.2026, 10:15 с опозданием']) expect(forbiddenWordsIn('ru', text, false)).toEqual([]);
});

test('строка первого ответа: срок до ответа, "дан" после, "дан с опозданием" после отметки нарушения (аудит 06.12.2026, С10)', () => {
  const on = new Date('2026-12-10T05:15:00Z');
  expect(firstResponseLine({ firstRespondedOn: null, firstResponseLate: false })).toBe('due');
  expect(firstResponseLine({ firstRespondedOn: on, firstResponseLate: false })).toBe('done');
  expect(firstResponseLine({ firstRespondedOn: on, firstResponseLate: true })).toBe('doneLate');
  // Отметка нарушения без ответа: строка всё ещё показывает срок, нарушение показывает значок.
  expect(firstResponseLine({ firstRespondedOn: null, firstResponseLate: true })).toBe('due');
});
