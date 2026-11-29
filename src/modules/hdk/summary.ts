import { SUMMARY_MAX, SUMMARY_SENTENCES_MAX } from './pref';

// Модуль hdk: поле "коротко" (веха K1, задача 2; KB-61). Ответ в одном-двух предложениях до 300 знаков. Предел знаков
// держит и база (hdk_article_versions_c7), число предложений только код: правило языка, а не формы данных.

/**
 * Число предложений. Конец предложения: точка, вопрос, восклицание или многоточие, за которыми конец текста или пробел и
 * заглавная буква, цифра не считается. Так "т.е. раздел" и "5.12.3" не делят предложение.
 */
export function countSentences(text: string): number {
  const clean = text.trim();
  if (clean === '') return 0;
  const inner = clean.match(/[.!?…]+["»)]*\s+(?=\p{Lu})/gu)?.length ?? 0;
  return inner + 1;
}

/** Что не так с полем "коротко": length длиннее предела, sentences больше двух предложений; null всё в порядке. */
export function summaryIssue(text: string): 'length' | 'sentences' | null {
  if (text.length > SUMMARY_MAX) return 'length';
  if (countSentences(text) > SUMMARY_SENTENCES_MAX) return 'sentences';
  return null;
}
