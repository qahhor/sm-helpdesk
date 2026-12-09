import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

// Кнопки строки приглашения (решение 0318) показывают короткую надпись, а доступное имя называет адрес.
// WCAG 2.5.3: видимая надпись входит в имя целиком, иначе axe находит label-content-name-mismatch.
// Полная проверка 09.12.2026 поймала это на английской странице.

type Tree = { [key: string]: string | Tree };
const staffMessages = (locale: string) => {
  const all = JSON.parse(readFileSync(join(process.cwd(), 'messages', `${locale}.json`), 'utf8')) as Tree;
  return ((all.agent as Tree).settings as Tree).staff as Record<string, string>;
};

test.each(['ru', 'en', 'uz'])('%s: надпись кнопки приглашения входит в её доступное имя', (locale) => {
  const m = staffMessages(locale);
  for (const [short, full] of [['resend', 'resendFor'], ['revoke', 'revokeFor']] as const) {
    expect(m[full].toLowerCase(), `${locale} ${full}`).toContain(m[short].toLowerCase());
  }
});
