import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { COMMENT_BODY_MAX, COMMENT_REJECT_REASON_MAX, FEEDBACK_BAD_THRESHOLD, FEEDBACK_COMMENT_MAX, FEEDBACK_REASONS, FEEDBACK_WINDOW_DAYS, READER_TYPES } from '@/modules/hdk/pref';
import { CommentBody, Comments, type CommentItem, type CommentsLabels } from '@/ui/reader/Comments';
import { Alert } from '@/ui/components/alert';
import { FeedbackForm, type FeedbackLabels } from '@/ui/reader/FeedbackForm';
import { LiveStatus } from '@/ui/reader/LiveStatus';

// Веха K3, поток В: формы читателя на экране (K-T9 "ссылки с nofollow"; KB-60 "автор показан без названия
// организации"; KB-62 четыре причины) и сверка перечней кода с миграциями 0188 и 0189.

const sqlOf = (number: string) => readFileSync(join('drizzle', readdirSync('drizzle').find((file) => file.startsWith(`${number}_`))!), 'utf8');

const commentsLabels: CommentsLabels = {
  title: 'Комментарии',
  intro: 'Вступление',
  empty: 'Пусто',
  label: 'Ваш комментарий',
  hint: 'Подсказка',
  send: 'Отправить',
  sent: 'Отправлено',
  pending: 'Ждёт проверки',
  rejected: 'Отклонён',
  rejectedReason: 'Причина: {reason}',
  mine: 'Вы',
  anonymous: 'Клиент Smartup',
  errors: { invalid: 'e1', limited: 'e2', not_found: 'e3', failed: 'e4' },
};
const item = (over: Partial<CommentItem>): CommentItem => ({ id: 'c1', body: 'Текст', authorName: 'Анвар', createdLabel: '1 декабря', createdIso: '2026-12-01T10:00:00.000Z', mine: false, status: 'published', rejectReason: null, ...over });
const noop = async () => ({ ok: false as const, code: 'failed' as const });

test('comment body renders markup as text and only https addresses as nofollow links', () => {
  const html = renderToStaticMarkup(<CommentBody body={'<script>alert(1)</script> <b>жирный</b> javascript:alert(1) https://ok.example/a?b=1&c=2 http://plain.example/'} />);
  expect(html).not.toContain('<script>');
  expect(html).not.toContain('<b>');
  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  const links = [...html.matchAll(/<a [^>]*>/g)].map((m) => m[0]);
  expect(links).toHaveLength(1);
  expect(links[0]).toContain('href="https://ok.example/a?b=1&amp;c=2"');
  expect(links[0]).toContain('rel="nofollow ugc noopener noreferrer"');
  expect(html).toContain('http://plain.example/');
  expect(html).not.toContain('href="http://');
  expect(html).not.toContain('href="javascript');
});

test('comments list shows the author without an organization, marks own pending and rejected comments', () => {
  const html = renderToStaticMarkup(
    <Comments
      number={12}
      locale="ru"
      action={noop}
      labels={commentsLabels}
      items={[
        item({ id: 'c1' }),
        item({ id: 'c2', authorName: null }),
        item({ id: 'c3', mine: true, status: 'pending', authorName: 'Я сам' }),
        item({ id: 'c4', mine: true, status: 'rejected', rejectReason: 'Реклама' }),
      ]}
    />,
  );
  expect(html).toContain('Анвар');
  expect(html).toContain('Клиент Smartup');
  expect(html).toContain('Ждёт проверки');
  expect(html).toContain('Причина: Реклама');
  // Своё имя автору заменяет "Вы"; полей организации у комментария нет вовсе.
  expect(html).not.toContain('Я сам');
  expect(Object.keys(item({}))).not.toContain('orgId');
  expect(html).toContain(`maxLength="${COMMENT_BODY_MAX}"`);
  expect(renderToStaticMarkup(<Comments number={12} locale="ru" action={noop} labels={commentsLabels} items={[]} />)).toContain('Пусто');
});

test('feedback form asks yes or no first', () => {
  const labels: FeedbackLabels = {
    question: 'Статья помогла?',
    yes: 'Да',
    no: 'Нет',
    reasonLegend: 'Что не так?',
    reasons: { outdated: 'Устарела', unclear: 'Непонятно', not_my_case: 'Не мой случай', did_not_help: 'Не помогло' },
    commentLabel: 'Что исправить',
    commentHint: 'До 500 знаков',
    send: 'Отправить',
    back: 'Назад',
    thanks: 'Спасибо',
    thanksBad: 'Проверим',
    already: 'Уже оценили',
    failed: 'Ошибка',
    limited: 'Много',
  };
  const html = renderToStaticMarkup(<FeedbackForm number={12} locale="ru" labels={labels} />);
  expect(html).toContain('Статья помогла?');
  expect(html).toContain('Да');
  expect(html).toContain('Нет');
  // Причины и свободный текст появляются только после "Нет".
  expect(html).not.toContain('Устарела');
  expect(html).not.toContain('textarea');
  expect(Object.keys(labels.reasons).sort()).toEqual([...FEEDBACK_REASONS].sort());
});

test('migrations 0188 and 0189 carry the lists and limits of pref.ts', () => {
  const feedback = sqlOf('0188');
  const comments = sqlOf('0189');
  // Виды статей для чтения: политика клиента и функция посетителя (0188), политика и представление (0189).
  const types = `(${READER_TYPES.map((type) => `'${type}'`).join(', ')})`;
  expect(feedback.split(types).length - 1).toBe(2);
  expect(comments.split(types).length - 1).toBe(2);
  expect(feedback).toContain(`char_length(comment) BETWEEN 1 AND ${FEEDBACK_COMMENT_MAX}`);
  expect(comments).toContain(`char_length(body) BETWEEN 1 AND ${COMMENT_BODY_MAX}`);
  expect(comments).toContain(`char_length(reject_reason) BETWEEN 1 AND ${COMMENT_REJECT_REASON_MAX}`);
  expect([FEEDBACK_BAD_THRESHOLD, FEEDBACK_WINDOW_DAYS]).toEqual([3, 30]);
});

test('a reject reason is shown as written, replacement patterns of String.replace stay text', () => {
  // Проход исправлений K3 и K4, находка U-M11.
  const html = renderToStaticMarkup(<Comments number={12} locale="ru" action={noop} labels={commentsLabels} items={[item({ id: 'c5', mine: true, status: 'rejected', rejectReason: "Ссылка на $& и $$ и $' не принимается" })]} />);
  expect(html).toContain('Причина: Ссылка на $&amp; и $$ и $&#x27; не принимается');
});

test('static notes of an article are not live regions, the reader page has one shared live region', () => {
  // Проход исправлений K3 и K4, находка U-M1: пометки о языке это постоянный текст, итог оценки и комментария пишется в
  // одну общую область страницы.
  expect(renderToStaticMarkup(<Alert tone="info" live={false}>Машинный перевод</Alert>)).not.toMatch(/role=|aria-live/);
  expect(renderToStaticMarkup(<Alert tone="info">Сохранено</Alert>)).toContain('role="status"');
  const html = renderToStaticMarkup(
    <LiveStatus>
      <Alert tone="info" live={false}>
        Машинный перевод
      </Alert>
      <Comments number={12} locale="ru" action={noop} labels={commentsLabels} items={[]} />
    </LiveStatus>,
  );
  expect((html.match(/role="status"|aria-live=/g) ?? []).length).toBe(1);
});
