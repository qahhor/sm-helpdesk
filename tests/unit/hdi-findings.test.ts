import { describe, expect, test } from 'vitest';
import { blockingOf, ideaFindings, needsReview } from '@/modules/hdi/core/findings';

// Находки проверки текста идеи и комментария в одном месте (план M7, решения 8, 9; HDI1, часть А): подача и правка
// предупреждают, публикация требует отметки "Проверено" только при блокирующих, комментарий удерживается до модератора.

describe('ideaFindings', () => {
  test('виды из заголовка и описания без повторов, в порядке появления', () => {
    expect(ideaFindings('Звоните +998 90 123-45-67', 'Почта ivan@client-company.uz, ещё +998 90 765-43-21, ИНН 301234567')).toEqual(['phone', 'email', 'inn']);
  });
  test('обычный текст без находок', () => {
    expect(ideaFindings('Экспорт заказов в Excel', 'Нужен фильтр по дате и складу.')).toEqual([]);
  });
});

describe('blockingOf', () => {
  test('оставляет телефон, почту, ИНН, ПИНФЛ и сервер; длинное число и внутреннее имя не блокируют', () => {
    expect(blockingOf(['digits', 'phone', 'internal', 'email', 'inn', 'pinfl', 'server'])).toEqual(['phone', 'email', 'inn', 'pinfl', 'server']);
    expect(blockingOf(['digits', 'internal'])).toEqual([]);
  });
});

describe('needsReview', () => {
  test('комментарий с телефоном, почтой или ссылкой ждёт модератора', () => {
    expect(needsReview('Мой номер +998 90 123-45-67')).toBe(true);
    expect(needsReview('Пишите ivan@client-company.uz')).toBe(true);
    expect(needsReview('Смотрите https://example.com/page')).toBe(true);
  });
  test('обычный комментарий и длинное число публикуются сразу', () => {
    expect(needsReview('Поддерживаю, нам тоже нужно')).toBe(false);
    expect(needsReview('Договор 12345678 тоже про это')).toBe(false);
  });
});
