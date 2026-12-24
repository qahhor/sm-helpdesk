import { expect, test } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { editMentions, insertMention, mentionPeople, mentionQuery, rankMentions } from '@/app/[locale]/(agent)/agent/tickets/[number]/composer-mentions';
import { MentionPicker } from '@/app/[locale]/(agent)/agent/tickets/[number]/MentionPicker';

const kamila = { userId: 'k', name: 'Камила Юсупова', detail: 'Первая линия' };
const twin = { ...kamila, userId: 't', detail: 'Продукт' };
const aziz = { userId: 'a', name: 'Азиз', detail: 'Администратор' };

test('в вариантах нет автора, адресов и лишних полей, неразличимых тёзок одной роли не предлагаем', () => {
  const rows = mentionPeople([
    { ...kamila, email: 'secret@example.org' }, { ...kamila, userId: 'other' }, twin, aziz, { ...aziz, name: 'admin@example.org', userId: 'hidden' },
  ], aziz.userId);
  expect(rows).toEqual([twin]);
  expect(JSON.stringify(rows)).not.toContain('@');
  expect(rows.some((person) => person.userId === aziz.userId)).toBe(false);
});

test('подбор в начале слова до каретки, с пробелом и узбекским апострофом', () => {
  expect(mentionQuery('@', 1)).toEqual({ start: 0, end: 1, query: '' });
  expect(mentionQuery('Кому: @Кам Юс, спасибо!', 13)).toEqual({ start: 6, end: 13, query: 'Кам Юс' });
  expect(mentionQuery('@,j,eh', 6)?.query).toBe(',j,eh');
  expect(mentionQuery('@.kbz', 5)?.query).toBe('.kbz');
  expect(mentionQuery('(@O‘zi)', 6)?.query).toBe('O‘zi');
  for (const text of ['почта@имя', 'name+alias@', '@Кам,', '@Кам /код', '@Кам ?', '@Кам\nдальше', '@@', '@Кам ']) {
    expect(mentionQuery(text, text.length)).toBeNull();
  }
});

test('точное название группы закрывает подсказки, не сообщая об отсутствии сотрудника', () => {
  for (const text of ['@Вторая линия', 'см. @l1', '@L2', '@Продажи', '@Product', '@забота']) {
    expect(mentionQuery(text, text.length)).toBeNull();
  }
});

test('список объявляет активный вариант, подсказку о звучании и отсутствие вариантов без показа ID', () => {
  const labels = { list: 'Сотрудники', empty: 'Нет совпадений', sound: 'Похоже по звучанию', people: [] };
  const show = (items: (typeof aziz & { sound?: boolean })[]) => renderToStaticMarkup(createElement(MentionPicker, {
    id: 'people', labels, items, active: 0, onPick: () => undefined,
  }));
  const html = show([{ ...aziz, userId: 'secret-id', sound: true }]);
  expect(html).toContain('role="listbox" aria-label="Сотрудники"');
  expect(html).toContain('id="people-0" role="option" aria-selected="true"');
  expect(html).toContain('Похоже по звучанию');
  expect(html).not.toContain('secret-id');
  expect(show([])).toContain('Нет совпадений');
  expect(show([])).not.toContain('role="listbox"');
});

test('полные тёзки остаются разными вариантами в стабильном порядке, работает другая письменность', () => {
  const all = [twin, aziz, kamila];
  expect(rankMentions(all, 'kamila')).toEqual([kamila, twin]);
  expect(rankMentions(all, 'Азиз')).toEqual([aziz]);
  expect(rankMentions(all, '')).toEqual([aziz, kamila, twin]);
  expect(rankMentions(all, 'несуществующий')).toEqual([]);
});

test('одинаковый Soundex оставляет различимых тёзок, вставка и правки привязаны только к выбранному', () => {
  const first = { ...kamila, name: 'Robert' };
  const second = { ...twin, name: 'Robert' };
  expect(rankMentions([second, first], 'Rupert')).toEqual([{ ...first, sound: true }, { ...second, sound: true }]);
  const inserted = insertMention('@Rupert', mentionQuery('@Rupert', 7)!, second, []);
  expect(inserted.body).toBe('@Robert ');
  const text = 'a@b.invalid, ' + inserted.body;
  const moved = editMentions(inserted.body, text, 13, inserted.picks);
  expect(moved).toEqual([{ index: 1, length: 6, userId: 't' }]);
  expect(editMentions(text, text + 'гляньте', text.length + 7, moved)).toEqual(moved);
});

test('вставка бережёт соседний текст и ставит каретку за выбранным именем', () => {
  const text = 'aa@bb.uz\n@Кам, проверьте';
  const result = insertMention(text, mentionQuery(text, 13)!, twin, []);
  expect(result.body).toBe('aa@bb.uz\n@Камила Юсупова, проверьте');
  expect(result.caret).toBe(result.body.indexOf(','));
  expect(result.picks).toEqual([{ index: 1, length: twin.name.length, userId: 't' }]);
  const pair = insertMention('@@Азиз', {start:0,end:1,query:''}, kamila, [{index:1,userId:aziz.userId,length:4}]);
  expect(pair.body).toBe('@Камила Юсупова @Азиз');
  expect(pair.picks).toHaveLength(2);
  const last = insertMention('@а', mentionQuery('@а', 2)!, aziz, []);
  expect(last.body).toBe('@Азиз ');
  expect(last.caret).toBe(last.body.length);
  expect(mentionQuery(last.body + 'про', last.caret + 3, last.picks)).toBeNull();
});

test('правка рядом сохраняет адресата, внутри имени снимает привязку, удаление одинаковых имён учитывает каретку', () => {
  const text = '@Азиз @Азиз';
  const first = { index: 0, length: 4, userId: 'a' };
  const second = { index: 1, length: 4, userId: 'b' };
  const picks = [first, second];
  expect(editMentions(text, '@Азиз', 0, picks)).toEqual([{ ...second, index: 0 }]);
  expect(editMentions(text, '@Азиз', 5, picks)).toEqual([first]);
  expect(editMentions(text, '@Азиза @Азиз', 6, picks)).toEqual([second]);
  expect(editMentions(text, '@Лола ' + text, 6, picks)).toEqual([{ ...first, index: 1 }, { ...second, index: 2 }]);
  expect(editMentions(text, '@Азиз, @Азиз', 6, picks)).toEqual(picks);
});
