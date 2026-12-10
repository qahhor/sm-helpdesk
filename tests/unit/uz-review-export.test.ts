import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { areaOf, csvCell, docRows, reviewRows, toCsv } from '../../scripts/i18n/uz-review-export.mjs';
import { flattenMessages } from '../../scripts/i18n/uz-reform-core.mjs';

// Пакет для вычитки узбекского носителем языка (план IMP1, решение 9): CSV строк интерфейса для Excel и перечень
// узбекских документов, сначала то, что видит клиент.

test.each([
  ['client.home.title', 'client', true],
  ['widget.panel.title', 'widget', true],
  ['kbReader.home.title', 'kb', true],
  ['kb.search.placeholder', 'kb', true],
  ['common.close', 'common', true],
  ['auth.login.title', 'auth', true],
  ['auth.staff.login.title', 'auth', false],
  ['mail.ticketReply.subject', 'mail', true],
  ['mail.staffInvitation.subject', 'mail', false],
  ['channels.bot.created', 'channels', true],
  ['channels.bot.forward.help', 'channels', false],
  ['channels.site.summary.title', 'channels', false],
  ['releaseReader.title', 'release', true],
  ['ReleaseEditor.heading', 'agent', false],
  ['agent.nav.queues', 'agent', false],
  ['dev.title', 'dev', false],
])('область ключа %s: %s, видит клиент %s', (key, area, client) => {
  expect(areaOf(key)).toEqual({ area, client });
});

test.each([
  ['простой текст', 'Yopiş', 'Yopiş'],
  ['точка с запятой', 'Kassa; smena', '"Kassa; smena"'],
  ['кавычки удваиваются', 'Tugma "Saqlaş"', '"Tugma ""Saqlaş"""'],
  ['перевод строки', 'Birinçi\nikkinçi', '"Birinçi\nikkinçi"'],
  ['апостроф и запятая без кавычек', "ma'lumot, e'lon", "ma'lumot, e'lon"],
  ['пробел по краям', ' bõşliq ', '" bõşliq "'],
])('ячейка CSV: %s', (_name, value, cell) => {
  expect(csvCell(value)).toBe(cell);
});

test('CSV для Excel: BOM, разделитель точка с запятой, строки через CRLF', () => {
  const csv = toCsv([['Ключ', 'Текст'], ['a.b', 'x;y']]);
  expect(csv.startsWith('﻿')).toBe(true);
  expect(csv).toBe('﻿Ключ;Текст\r\na.b;"x;y"\r\n');
});

test('строки: сначала те, что видит клиент, внутри области в порядке файла; пустой перевод остаётся строкой', () => {
  const ru = new Map([
    ['agent.nav.queues', 'Очереди'],
    ['client.home.title', 'Главная'],
    ['common.close', 'Закрыть'],
    ['widget.panel.title', 'Помощь'],
    ['client.home.intro', 'Здравствуйте'],
    ['auth.staff.login.title', 'Вход сотрудника'],
  ]);
  const uz = new Map([
    ['agent.nav.queues', 'Navbatlar'],
    ['client.home.title', 'Boş sahifa'],
    ['common.close', 'Yopiş'],
    ['widget.panel.title', 'Yordam'],
    ['auth.staff.login.title', 'Xodim kirişi'],
  ]);
  const rows = reviewRows(ru, uz);
  expect(rows.map((r) => r.key)).toEqual(['client.home.title', 'client.home.intro', 'widget.panel.title', 'common.close', 'agent.nav.queues', 'auth.staff.login.title']);
  expect(rows[1]).toEqual({ key: 'client.home.intro', ru: 'Здравствуйте', uz: '', area: 'client', client: true });
});

test('документы: сначала те, что видит клиент; число строк и пометка черновика', () => {
  const files = new Map([
    ['docs/guides/staff.uz.md', '# Qõllanma\n\n> **Qoralama.** Matn.\n\nMatn\n'],
    ['content/legal/privacy.uz.md', '# Siyosat\n\nMatn\n'],
    ['docs/legal/privacy-draft.uz.md', '# Siyosat\n'],
    ['docs/guides/client.uz.md', '# Yordam\n\n> **Qoralama.** Matn.\n'],
    ['docs/legal/ai-consent-draft.uz.md', '# Rozilik\n\nMatn'],
  ]);
  const rows = docRows([...files.keys()], (path) => files.get(path)!);
  expect(rows).toEqual([
    { path: 'content/legal/privacy.uz.md', lines: 3, client: true, draft: false },
    { path: 'docs/guides/client.uz.md', lines: 3, client: true, draft: true },
    { path: 'docs/legal/ai-consent-draft.uz.md', lines: 3, client: true, draft: false },
    { path: 'docs/guides/staff.uz.md', lines: 5, client: false, draft: true },
    { path: 'docs/legal/privacy-draft.uz.md', lines: 1, client: false, draft: false },
  ]);
});

test('каждый ключ messages/ru.json попадает в выгрузку один раз', () => {
  const ru = flattenMessages(JSON.parse(readFileSync('messages/ru.json', 'utf8')));
  const uz = flattenMessages(JSON.parse(readFileSync('messages/uz.json', 'utf8')));
  const rows = reviewRows(ru, uz);
  expect(rows).toHaveLength(ru.size);
  expect(new Set(rows.map((r) => r.key)).size).toBe(ru.size);
  const firstStaff = rows.findIndex((r) => !r.client);
  expect(firstStaff).toBeGreaterThan(0);
  expect(rows.slice(firstStaff).every((r) => !r.client)).toBe(true);
});
