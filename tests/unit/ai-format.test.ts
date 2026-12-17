import { expect, test } from 'vitest';
import { aiPercent } from '@/lib/ai-format';
import { traceErrorText, traceModel } from '@/app/[locale]/(agent)/agent/tickets/[number]/ai-trace-format';

// HDA2, У12 и У14 (решение 0568): доли AI (уверенность, сходство) одной записью в процентах; коды ошибок вызова модели
// и название модели в "Ходе ответа Теза" словами, а не сырым кодом.

test('доля от 0 до 1 в процентах, целым числом, по языку интерфейса', () => {
  expect(aiPercent(0.83, 'ru')).toMatch(/^83\s?%$/);
  expect(aiPercent(0.425, 'en')).toBe('43%');
  expect(aiPercent(1, 'uz')).toMatch(/^100\s?%$/);
  // Вне границ: не "130%" и не "-5%".
  expect(aiPercent(1.3, 'en')).toBe('100%');
  expect(aiPercent(-0.05, 'en')).toBe('0%');
  expect(aiPercent(Number.NaN, 'en')).toBe('');
});

test('коды ошибок вызова модели переводятся ключом, http с кодом ответа, неизвестный код общим текстом', () => {
  expect(traceErrorText('timeout')).toEqual({ key: 'timeout', values: {} });
  expect(traceErrorText('overloaded_error')).toEqual({ key: 'other', values: {} });
  expect(traceErrorText('http_529')).toEqual({ key: 'http', values: { status: '529' } });
  for (const code of ['blocked_address', 'unreachable', 'unexpected', 'bad_envelope', 'truncated', 'refusal', 'not_json', 'schema', 'prompt_echo', 'budget', 'cutoff', 'user', 'org', 'daily'])
    expect(traceErrorText(code).key).toBe(code);
});

test('модель по названию из списка, с датой выпуска тоже; незнакомая остаётся как есть', () => {
  expect(traceModel('claude-sonnet-5-5')).toEqual({ known: 'claude-sonnet-5-5' });
  expect(traceModel('claude-haiku-5-5-20261001')).toEqual({ known: 'claude-haiku-5-5' });
  expect(traceModel('stub-model')).toEqual({ raw: 'stub-model' });
});
