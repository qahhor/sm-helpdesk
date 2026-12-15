import { expect, test } from 'vitest';
import { createTranslator } from 'next-intl';
import { HDP_ERROR_CODES } from '@/modules/hdp/error';
import { HDT_ERROR_CODES } from '@/modules/hdt/error';
import { type AgentTranslator, bulkErrorLabels, bulkOutcome, problemErrorLabel } from '@/app/[locale]/(agent)/agent/queues/bulk-labels';
import en from '../../messages/en.json';
import ru from '../../messages/ru.json';
import uz from '../../messages/uz.json';

// План HDT1, пункты И1, И2, К7: подписи ошибок массовых действий собираются без сбоев перевода (FORMATTING_ERROR) и
// без пустых подстановок; каждый код отказа hdt и hdp, а также retry, имеет понятный текст.

const LOCALES = [
  ['ru', ru],
  ['uz', uz],
  ['en', en],
] as const;

test.each(LOCALES)('%s: подписи ошибок массовых действий без сбоев перевода и подстановок', (locale, messages) => {
  const failures: string[] = [];
  const t = createTranslator({ locale, messages, namespace: 'agent', onError: (error) => failures.push(error.message) }) as unknown as AgentTranslator;
  const labels = bulkErrorLabels(t, { hdt: HDT_ERROR_CODES, hdp: HDP_ERROR_CODES });
  expect(failures).toEqual([]);
  for (const [code, text] of Object.entries(labels)) {
    expect(text, code).not.toMatch(/[{}]/);
    expect(text.trim().endsWith(':'), code).toBe(false);
  }
  for (const code of ['retry', 'other', 'invalid_input', 'already_taken']) expect(labels[code], code).toBeTruthy();
  for (const code of HDP_ERROR_CODES) expect(labels[`problem_${code}`], code).toBeTruthy();
  expect(HDT_ERROR_CODES.filter((code) => !labels[code])).toEqual([]);
});

test.each(LOCALES)('%s: текст находок проверки без пустого списка', (locale, messages) => {
  const failures: string[] = [];
  const t = createTranslator({ locale, messages, namespace: 'agent', onError: (error) => failures.push(error.message) }) as unknown as AgentTranslator;
  const text = problemErrorLabel(t, 'text_findings');
  expect(failures).toEqual([]);
  expect(text).not.toMatch(/[{}]/);
  expect(text.trim().endsWith(':')).toBe(false);
  // Неизвестный код не показывает ключ сообщения.
  expect(problemErrorLabel(t, 'no_such_code')).toBe(t('ticket.controls.errors.other'));
});

// План HDT1, И3: итог, где ни одно обращение не изменено, не выглядит как успех.
test.each([
  [{ done: [1, 2], refused: [] }, { tone: 'success', none: false }],
  [{ done: [1], refused: [{ number: 2 }] }, { tone: 'info', none: false }],
  [{ done: [], refused: [{ number: 2 }] }, { tone: 'danger', none: true }],
])('итог массового действия %j', (state, expected) => {
  expect(bulkOutcome(state)).toEqual(expected);
});
