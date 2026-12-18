import { expect, test } from 'vitest';
import { caseDeadlines } from '@/modules/hdt/care-deadlines';
import { careRisk, careTiming } from '@/modules/hdt/client-care';

const at = (hours: number) => new Date(Date.UTC(2026, 10, 1, 4 + hours));
const ev = (kind: string, hours: number) => ({ kind, on: at(hours) });
const base = { detectedOn: at(0), contactDueOn: at(24), contactedOn: at(26), closedOn: at(245) };

test('Высокий риск по разным основаниям, без удвоения повторов', () => {
  expect(careRisk([])).toBeNull();
  expect(careRisk(['reopened', 'reopened'])).toBeNull();
  expect(careRisk(['reopened', 'competitor'])).toBe('combined');
  expect(careRisk(['leaving'])).toBe('leaving');
});

test('Предупреждение до срока, без продления после недозвона и без тревоги в момент истечения суток', () => {
  const row = { ...base, status: 'contact' as const, contactedOn: null, closedOn: null, nextDueOn: at(26) };
  expect(careTiming(row, new Date(+at(20) - 1)).contactSoon).toBe(false);
  expect(careTiming(row, at(20))).toMatchObject({ contactSoon: true, deadline: at(24), overdue: false });
  expect(careTiming(row, at(24))).toMatchObject({ contactSoon: false, overdue: false });
  expect(careTiming(row, new Date(+at(24) + 1))).toMatchObject({ contactLate: true, nextLate: false });
  expect(careTiming({ ...row, closedOn: at(21) }, at(27))).toMatchObject({ contactSoon: false, overdue: false });
});

test('C002. 26 часов до разговора и проверка на следующий день после срока', () => {
  const report = caseDeadlines(
    base,
    [ev('attempt', 4), ev('contact', 26), ev('done', 51), ev('confirm', 245)],
    at(720),
  );
  expect(report.contact).toMatchObject({ elapsed: 1560, late: 120, state: 'late' });
  expect(report.reviews).toMatchObject([{ due: at(219), actual: at(245), days: 1, state: 'late' }]);
});
test('Перенос после недозвона, повтор проблемы, отмена и новый цикл проверки', () => {
  const report = caseDeadlines(
    { ...base, contactedOn: at(24), closedOn: null },
    [
      ev('done', 30),
      ev('repeat', 40),
      ev('done', 44),
      ev('attempt', 214),
      ev('repeat', 245),
      ev('done', 256),
      ev('signal', 445),
      ev('done', 450),
    ],
    at(500),
  );
  expect(report.contact).toMatchObject({ late: 0, state: 'onTime' });
  expect(report.reviews).toMatchObject([
    { state: 'cancelled' },
    { state: 'onTime', actual: at(214) },
    { state: 'missed' },
    { state: 'waiting' },
  ]);
});
test('День Ташкента, нет контакта, просрочено без ответа, будущие события не учитываются', () => {
  const row = { ...base, contactedOn: null, closedOn: null };
  expect(caseDeadlines(row, [], at(20)).contact.state).toBe('waiting');
  const pending = caseDeadlines(row, [ev('done', 38), ev('confirm', 220)], at(206));
  expect(pending.contact.state).toBe('missed');
  expect(pending.reviews[0]).toMatchObject({ state: 'today', actual: null });
  expect(caseDeadlines(row, [ev('done', 38), ev('attempt', 207)], at(210)).reviews[0]).toMatchObject({
    state: 'late',
    days: 1,
  });
  expect(caseDeadlines(row, [ev('done', 38)], at(210)).reviews[0]).toMatchObject({ state: 'overdue', days: 1 });
});
