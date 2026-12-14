import { describe, expect, test } from 'vitest';
import { continueStartArg, continueWhatsAppText } from '@/modules/hdh/pref';

// CR-12 (решение 0526): параметры перехода "Продолжить в Telegram или WhatsApp".

const CODE = 'A'.repeat(20) + '_-' + 'b9'.repeat(10) + 'z';

describe('continueStartArg', () => {
  test('номер без кода: t<номер>', () => {
    expect(continueStartArg('t1042')).toEqual({ code: null, number: 1042 });
  });
  test('код привязки и номер одним параметром', () => {
    expect(CODE).toHaveLength(43);
    expect(continueStartArg(`${CODE}t7`)).toEqual({ code: CODE, number: 7 });
  });
  test('обычный код привязки и мусор не считаются продолжением', () => {
    expect(continueStartArg(CODE)).toBeNull();
    expect(continueStartArg(undefined)).toBeNull();
    expect(continueStartArg('t0')).toBeNull();
    expect(continueStartArg('t12345678901')).toBeNull();
    expect(continueStartArg('tabc')).toBeNull();
    expect(continueStartArg(`${CODE.slice(1)}t7`)).toBeNull();
    expect(continueStartArg(`${CODE}x7`)).toBeNull();
  });
});

describe('continueWhatsAppText', () => {
  test('SMARTUP #номер в любом регистре и с пробелами по краям', () => {
    expect(continueWhatsAppText('SMARTUP #1042')).toBe(1042);
    expect(continueWhatsAppText('  smartup   #5 ')).toBe(5);
  });
  test('другой текст не команда', () => {
    expect(continueWhatsAppText('SMARTUP 1042')).toBeNull();
    expect(continueWhatsAppText('Обращение #1042')).toBeNull();
    expect(continueWhatsAppText(`SMARTUP ${CODE}`)).toBeNull();
  });
});
