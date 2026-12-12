import { expect, test } from 'vitest';
import { telegramNoticeText } from '@/modules/hdn/core/telegram-text';
import { csatCallbackData, parseCsatCallbackData } from '@/modules/hdt/csat-link';
import { CSAT_REASONS } from '@/modules/hdt/pref';
import { WIDGET_RATE_REASONS } from '@/ui/widget/rate-reasons';

// Оценка в каналах (план SQ1, шаг SQ1-2, решение 0422): данные кнопок Telegram и вид сообщения о закрытии.

const SECRET = 'a'.repeat(64);
const USER = '01890a5d-ac96-774b-bcce-b302099a8057';
const HUB = 'https://hub.example';

test('причины виджета совпадают с перечнем модуля обращений', () => {
  expect([...WIDGET_RATE_REASONS]).toEqual([...CSAT_REASONS]);
});

test('данные кнопки оценки: до 64 байт, читаются только для своего получателя и ключа', () => {
  const data = csatCallbackData({ number: 123_456_789, userId: USER, score: 2, reason: 'not_solved' }, SECRET);
  expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
  expect(parseCsatCallbackData(data, USER, [SECRET])).toEqual({ number: 123_456_789, score: 2, reason: 'not_solved' });
  expect(parseCsatCallbackData(data, '01890a5d-ac96-774b-bcce-b302099a8058', [SECRET])).toBeNull();
  expect(parseCsatCallbackData(data, USER, ['b'.repeat(64)])).toBeNull();
  expect(parseCsatCallbackData(data.replace(':2:', ':5:'), USER, [SECRET])).toBeNull();
  expect(parseCsatCallbackData(csatCallbackData({ number: 7, userId: USER, score: 5 }, SECRET), USER, ['old', SECRET])).toEqual({ number: 7, score: 5, reason: null });
});

test('сообщение о закрытии с данными оценки: пять кнопок 1-5 и просьба оценить; без данных кнопок нет', () => {
  const ref = { number: 42, title: 'Отчёт', url: '/tickets/SUP-42' };
  const rateData = [1, 2, 3, 4, 5].map((score) => csatCallbackData({ number: 42, userId: USER, score }, SECRET));
  const withRating = telegramNoticeText({ template: 'ticket_status', status: 'closed', ...ref, rateData }, 'ru', HUB);
  expect(withRating.choices?.map((c) => c.text)).toEqual(['1', '2', '3', '4', '5']);
  expect(withRating.choices?.map((c) => c.data)).toEqual(rateData);
  expect(withRating.text.split('\n')).toHaveLength(3);
  const plain = telegramNoticeText({ template: 'ticket_status', status: 'closed', ...ref }, 'ru', HUB);
  expect(plain.choices).toBeUndefined();
});
