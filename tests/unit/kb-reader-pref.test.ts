import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { ARTICLE_TYPES, COMMENT_STATES, FEEDBACK_REASONS, isListedType, READER_TYPES } from '@/modules/hdk/pref';

// Веха K3, задача 0: перечни чтения, оценок и комментариев. Потоки берут их из pref.ts и не правят; миграции потока В
// (0188 оценки, 0189 комментарии) пишут в ограничения те же значения, сверка включается, когда файл миграции появился.

const sqlOf = (number: string): string | null => {
  const name = readdirSync('drizzle').find((file) => file.startsWith(`${number}_`) && file.endsWith('.sql'));
  return name ? readFileSync(join('drizzle', name), 'utf8') : null;
};

test('reader types are the article types a reader opens: no AI fragment and no regulation', () => {
  expect(READER_TYPES).toEqual(['solution', 'instruction', 'faq', 'release_note']);
  for (const type of READER_TYPES) expect(ARTICLE_TYPES).toContain(type);
  // Стык с K4: всё, что читатель открывает страницей, показывается и в списках.
  for (const type of READER_TYPES) expect(isListedType(type), type).toBe(true);
});

test('feedback reasons and comment states are the lists of the plan', () => {
  expect(FEEDBACK_REASONS).toEqual(['outdated', 'unclear', 'not_my_case', 'did_not_help']);
  expect(COMMENT_STATES).toEqual(['pending', 'published', 'rejected']);
});

test.runIf(sqlOf('0188'))('migration 0188 names every feedback reason', () => {
  for (const reason of FEEDBACK_REASONS) expect(sqlOf('0188')).toContain(`'${reason}'`);
});

test.runIf(sqlOf('0189'))('migration 0189 names every comment state', () => {
  for (const state of COMMENT_STATES) expect(sqlOf('0189')).toContain(`'${state}'`);
});
