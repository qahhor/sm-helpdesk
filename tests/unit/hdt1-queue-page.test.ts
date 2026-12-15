import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import en from '../../messages/en.json';
import ru from '../../messages/ru.json';
import uz from '../../messages/uz.json';

// План HDT1, И6 и И7: пустой поиск со своим заголовком ("Ничего не нашлось", а не "Здесь пусто"), выбранные фильтры
// исполнителя и канала показывают своё название рядом со значением.

const page = readFileSync(new URL('../../src/app/[locale]/(agent)/agent/queues/page.tsx', import.meta.url), 'utf8');

test('пустой поиск со своим заголовком', () => {
  expect(page).toContain("title={t(searching ? 'queues.noResultsTitle' : 'queues.emptyTitle')}");
  for (const messages of [ru, uz, en]) expect(messages.agent.queues.noResultsTitle).toBeTruthy();
  expect(ru.agent.queues.noResultsTitle).not.toBe(ru.agent.queues.emptyTitle);
});

test.each(['queue-assignee', 'queue-channel'])('выбранный фильтр %s с видимым названием', (id) => {
  expect(page).toMatch(new RegExp(`<FilterPill id="${id}"[^>]*shownLabel=\\{Boolean\\(`));
});

// План HDT1, Д1: поле поиска организации растёт по подсказке (узбекский длиннее), а не обрезается шириной w-44.
test('поиск организации без фиксированной ширины', () => {
  expect(page).not.toContain("cn(PILL, PILL_OFF, 'w-44')");
  expect(page).toMatch(/id="queue-org"[\s\S]{0,400}field-sizing-content/);
});
