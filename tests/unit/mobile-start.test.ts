import { describe, expect, test } from 'vitest';
import { mobileStartView } from '@/ui/widget/mobile-start';

// Начальный экран страницы мобильного приложения (план MOB1, задача 1): адрес /{язык}/m/report?mode=... выбирает
// вкладку. Номер обращения только целое положительное число; доступ к обращению проверяет API виджета.

describe('mobileStartView', () => {
  test('без режима и с неизвестным режимом: "Сообщить"', () => {
    expect(mobileStartView({})).toEqual({ name: 'report' });
    expect(mobileStartView({ mode: 'admin' })).toEqual({ name: 'report' });
    expect(mobileStartView({ mode: ['chat', 'help'] })).toEqual({ name: 'report' });
  });

  test('справка, "Что нового" и чат', () => {
    expect(mobileStartView({ mode: 'help' })).toEqual({ name: 'help' });
    expect(mobileStartView({ mode: 'whats-new' })).toEqual({ name: 'whatsNew' });
    expect(mobileStartView({ mode: 'chat' })).toEqual({ name: 'chat' });
  });

  test('обращение по номеру', () => {
    expect(mobileStartView({ mode: 'ticket', n: '1042' })).toEqual({ name: 'ticket', number: 1042 });
  });

  test('неверный номер обращения: список своих обращений', () => {
    for (const n of [undefined, '', '0', '-5', '1.5', '12abc', ' 12', '1e3', '99999999999', ['1', '2']])
      expect(mobileStartView({ mode: 'ticket', n })).toEqual({ name: 'tickets' });
  });
});
