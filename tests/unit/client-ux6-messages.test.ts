import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

// Строки кабинета клиента, UX6 (решение 0319).

type Tree = { [key: string]: string | Tree };
const messages = (locale: string) => JSON.parse(readFileSync(join(process.cwd(), 'messages', `${locale}.json`), 'utf8')) as Tree;
const at = (tree: Tree, path: string) => path.split('.').reduce<string | Tree>((node, key) => (node as Tree)[key], tree) as string;

test.each(['ru', 'en', 'uz'])('%s: смена статуса в истории читается словами, без знака ">" (К7)', (locale) => {
  const text = at(messages(locale), 'client.tickets.page.events.status');
  expect(text).not.toContain('>');
  expect(text).toContain('{from}');
  expect(text).toContain('{to}');
});

test('ограничение истории говорит, как получить ранние записи (К6)', () => {
  expect(at(messages('ru'), 'client.tickets.page.earlierLimit')).toMatch(/поддержк/);
  expect(at(messages('ru'), 'client.tickets.page.earlierLimit')).not.toMatch(/не показываются\.$/);
});

test.each(['ru', 'en', 'uz'])('%s: строки пути дальше есть на всех языках (К6)', (locale) => {
  const m = messages(locale);
  for (const key of ['client.tickets.list.reset', 'auth.gate.noOrganization.help', 'auth.gate.noOrganization.support', 'client.tickets.page.sending'])
    expect(at(m, key), `${locale} ${key}`).toBeTruthy();
});
