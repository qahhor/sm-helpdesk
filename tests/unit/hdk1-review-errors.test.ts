import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { decisionErrorCode } from '@/app/[locale]/(agent)/agent/kb/review/decision-error';

// HDK1 У9: отказ решения рецензента ведёт на свой текст по причине; неизвестная причина: общий текст.
test('each refusal reason of a reviewer decision has its own error code and text in every language', () => {
  expect(decisionErrorCode('open_comments')).toBe('decision_open_comments');
  expect(decisionErrorCode('no_open_comments')).toBe('decision_need_comment');
  expect(decisionErrorCode('next_reviewer')).toBe('decision_next_reviewer');
  expect(decisionErrorCode('customer_data')).toBe('decision_customer_data');
  expect(decisionErrorCode(undefined)).toBe('decision');
  for (const locale of ['ru', 'uz', 'en']) {
    const errors = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')).agent.kb.flow.errors as Record<string, string>;
    for (const code of ['decision_open_comments', 'decision_need_comment', 'decision_next_reviewer', 'decision_customer_data']) expect(errors[code], `${locale} ${code}`).toBeTruthy();
    const review = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')).agent.kb.review.decide as Record<string, string>;
    expect(review.returnHint, locale).toBeTruthy();
  }
});
