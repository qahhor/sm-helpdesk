import { expect, test } from 'vitest';
import { questionTrigger } from '@/lib/templates';

// Вставка статьи или решения по "?" (план GAP1, пункт CR-4; решение 0520): окно открывает только "?", набранный в
// начале слова. Вопросительный знак в конце фразы ("Проверили?") окно не открывает.

test('"?" в начале строки или после пробела открывает окно, место знака возвращается', () => {
  expect(questionTrigger('?', 1)).toBe(0);
  expect(questionTrigger('Добрый день!\n?', 14)).toBe(13);
  expect(questionTrigger('Смотрите статью ?', 17)).toBe(16);
});

test('"?" после буквы, внутри адреса, повтор и знак не перед кареткой окно не открывают', () => {
  expect(questionTrigger('Проверили?', 10)).toBeNull();
  expect(questionTrigger('https://hub.smartup24.com/?q=1', 27)).toBeNull();
  expect(questionTrigger('??', 2)).toBeNull();
  expect(questionTrigger('? и дальше', 10)).toBeNull();
  expect(questionTrigger('', 0)).toBeNull();
});
