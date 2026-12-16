import { expect, test } from 'vitest';
import { pendingDraft } from '@/ui/components/editor-draft';

// Черновик редактора настройки (HDW1, У3; решение 0580): что предлагать вернуть при открытии редактора.

const initial = JSON.stringify({ name: 'Срочные', actions: [] });
const changed = JSON.stringify({ name: 'Срочные в Customer Care', actions: [{ key: 1, action: 'set_queue', value: 'care', text: '' }] });
const savedOn = '2026-12-15T09:30:00.000Z';

test('правка, отличная от исходного значения, предлагается вместе со временем', () => {
  expect(pendingDraft({ json: changed, savedOn }, initial)).toEqual({ json: changed, savedOn });
});

test('нет черновика, он равен исходному или испорчен: предлагать нечего', () => {
  expect(pendingDraft(null, initial)).toBeNull();
  expect(pendingDraft({ json: initial, savedOn }, initial)).toBeNull();
  expect(pendingDraft({ json: '{не json', savedOn }, initial)).toBeNull();
  expect(pendingDraft({ json: changed, savedOn: 'вчера' }, initial)).toBeNull();
  expect(pendingDraft({ json: changed }, initial)).toBeNull();
  expect(pendingDraft({ body: 'черновик ответа' }, initial)).toBeNull();
});
