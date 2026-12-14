import { expect, test, vi } from 'vitest';

// Полоса разбора Теза над перепиской (холст, метка М4; решение 0389 п.31): что попадает в фразу полосы.
vi.mock('@/modules/hda/api/triage', () => ({ triageBlock: vi.fn() }));

const { triageStripParts } = await import('@/app/[locale]/(agent)/agent/tickets/[number]/triage-strip');

type View = Parameters<typeof triageStripParts>[0];
const suggestion = (field: string, value: string, status: 'pending' | 'accepted' | 'rejected' = 'pending') =>
  ({ suggestionId: `${field}-${value}`, field, value, status, decidedOn: null }) as View['suggestions'][number];

test('ждущие модуль, тип и заголовок и первое найденное решение', () => {
  const view: View = {
    suggestions: [suggestion('module', 'm-1'), suggestion('type', 'bug'), suggestion('title', 'Не проводится накладная'), suggestion('summary', 'Кратко')],
    found: [
      { number: 12, score: 0.91, title: 'Накладная не проводится: период закрыт' },
      { number: 15, score: 0.7, title: null },
    ],
  };
  expect(triageStripParts(view)).toEqual({ module: 'm-1', type: 'bug', title: 'Не проводится накладная', solution: { number: 12, title: 'Накладная не проводится: период закрыт' } });
});

test('без ждущих предложений полосы нет: резюме и найденное решение остаются в блоке AI', () => {
  expect(triageStripParts({ suggestions: [suggestion('summary', 'Кратко'), suggestion('type', 'bug', 'accepted')], found: [{ number: 12, score: 0.9, title: 'Решение' }] })).toBeNull();
  expect(triageStripParts({ suggestions: [], found: [] })).toBeNull();
});

test('принятые и отклонённые поля в полосу не попадают, решения может не быть', () => {
  expect(triageStripParts({ suggestions: [suggestion('module', 'm-1', 'rejected'), suggestion('type', 'question')], found: [] })).toEqual({ module: null, type: 'question', title: null, solution: null });
});
