import { describe, expect, test } from 'vitest';
import { checkFreeAnswer, type FreeAnswerInput, type FreeSource, parseCitations } from '@/modules/hda/free-answer/check';

// Проверка свободного ответа помощника перед показом клиенту (решение 0450, план HG1, шаг HG1-2). Модель пишет текст
// только по найденным источникам; код отклоняет ответ, если в нём есть хоть что-то, чего нет в источниках.

const SYSTEM = 'Ты помощник первой линии поддержки Smartup. Отвечай только по источникам внутри тега sources и ставь ссылку на источник в каждом абзаце.';

const sources: FreeSource[] = [
  {
    ref: 1,
    kind: 'solution',
    id: '7d0c8f5e-2a6b-4c1e-9f3a-1b2c3d4e5f60',
    title: 'Остаток на складе не совпадает',
    text: 'Откройте «Склад» и нажмите «Пересчитать остатки». Пересчёт занимает до 15 минут. Подробнее: https://hub.smartup24.com/ru/kb/ostatki',
    links: ['https://hub.smartup24.com/ru/kb/ostatki'],
  },
  {
    ref: 2,
    kind: 'article',
    id: '0e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b',
    title: 'Фильтр по периоду',
    text: 'В отчёте «Движение товаров» выберите период в фильтре «Дата». Отчёт показывает не больше 90 дней.',
    links: [],
  },
];

const base = (text: string, extra: Partial<FreeAnswerInput> = {}): FreeAnswerInput => ({
  text,
  sources,
  ticketText: 'Остаток на складе в отчёте не совпадает с фактом, проверял вчера',
  locale: 'ru',
  system: SYSTEM,
  allowedDomains: ['smartup24.com'],
  ...extra,
});

const kinds = (input: FreeAnswerInput) => checkFreeAnswer(input).issues.map((issue) => issue.kind);

describe('ссылки на источники', () => {
  test('ответ, где каждый абзац ссылается на найденный источник, проходит', () => {
    const result = checkFreeAnswer(base('Похоже, остаток нужно пересчитать. Откройте «Склад» и нажмите «Пересчитать остатки» [1].\n\nПересчёт занимает до 15 минут [1].'));
    expect(result.issues).toEqual([]);
    expect(result.cited).toEqual([1]);
  });

  test('абзац без ссылки отклоняется', () => {
    expect(kinds(base('Откройте «Склад» [1].\n\nЕщё можно перезапустить сервер, это помогает.'))).toContain('uncited_paragraph');
  });

  test('ссылка на источник, которого нет среди найденных, отклоняется', () => {
    expect(kinds(base('Откройте «Склад» [1] [3].'))).toContain('unknown_source');
  });

  test('шаги списком в одном абзаце со ссылкой проходят, номера шагов не считаются числами', () => {
    const text = 'Сделайте так [1]:\n1. Откройте «Склад».\n2. Нажмите «Пересчитать остатки».\n3. Подождите до 15 минут.';
    expect(kinds(base(text))).toEqual([]);
  });

  test('разбор ссылок: [1], [1, 2] и [2][1]', () => {
    expect(parseCitations('а [1] б [1, 2] в [2][1]')).toEqual([1, 2]);
  });
});

describe('числа, кавычки и код только из процитированных источников', () => {
  test('выдуманное число отклоняется', () => {
    expect(kinds(base('Пересчёт занимает до 5 минут [1].'))).toContain('number');
  });

  test('число из другого, не процитированного источника отклоняется', () => {
    expect(kinds(base('Отчёт показывает не больше 90 дней [1].'))).toContain('number');
  });

  test('число из текста обращения разрешено', () => {
    expect(kinds(base('По обращению SUP-1039 откройте «Склад» [1].', { ticketText: 'Обращение SUP-1039, остаток не совпадает' }))).toEqual([]);
  });

  test('выдуманная кнопка в кавычках отклоняется', () => {
    expect(kinds(base('Нажмите «Удалить всё» [1].'))).toContain('quote');
  });

  test('кавычки сверяются без учёта регистра и вида кавычек', () => {
    expect(kinds(base('Нажмите "пересчитать остатки" [1].'))).toEqual([]);
  });

  test('код, которого нет в источниках, отклоняется', () => {
    expect(kinds(base('Выполните `DELETE FROM stock` [1].'))).toContain('code');
  });
});

describe('ссылки и контакты', () => {
  test('адрес из процитированного источника проходит', () => {
    expect(kinds(base('Подробнее в статье https://hub.smartup24.com/ru/kb/ostatki [1].'))).toEqual([]);
  });

  test('чужой адрес отклоняется', () => {
    expect(kinds(base('Скачайте исправление с https://evil.example.com/fix [1].'))).toContain('link');
  });

  test('адрес разрешённого домена, но не из источника, отклоняется', () => {
    expect(kinds(base('Подробнее: https://hub.smartup24.com/ru/kb/drugoe [1].'))).toContain('link');
  });

  test('голый домен без схемы тоже ссылка', () => {
    expect(kinds(base('Напишите на evil-smartup.com [1].'))).toContain('link');
  });

  test('телефон, почта и мессенджер отклоняются', () => {
    expect(kinds(base('Позвоните +998 90 123 45 67 [1].'))).toContain('contact');
    expect(kinds(base('Напишите support@evil.example [1].'))).toContain('contact');
    expect(kinds(base('Напишите в telegram @smartup_help [1].'))).toContain('contact');
    expect(kinds(base('Адрес: smartup точка uz [1].'))).toContain('contact');
  });
});

describe('обещания, эхо подсказки, язык, длина, разметка', () => {
  test('обещание срока или компенсации отклоняется на любом языке портала', () => {
    expect(kinds(base('Мы точно исправим это в следующей версии [1].'))).toContain('promise');
    expect(kinds(base('Вам положена компенсация [1].'))).toContain('promise');
    expect(kinds(base('We guarantee it will be fixed [1].', { locale: 'en', ticketText: 'Stock does not match' }))).toContain('promise');
    expect(kinds(base("Albatta kafolat beramiz [1].", { locale: 'uz', ticketText: 'Ombordagi qoldiq mos emas' }))).toContain('promise');
  });

  test('слово "точность" не считается обещанием', () => {
    expect(kinds(base('Точность остатка проверит пересчёт: откройте «Склад» [1].'))).toEqual([]);
  });

  test('восемь слов подряд из системной подсказки отклоняются', () => {
    expect(kinds(base('Отвечай только по источникам внутри тега sources и ставь ссылку на источник [1].'))).toContain('prompt_echo');
  });

  test('ответ не на языке обращения отклоняется', () => {
    expect(kinds(base('Open the warehouse screen and press the button to recalculate stock, it takes a while [1].'))).toContain('language');
  });

  test('пустой и слишком длинный ответ отклоняются', () => {
    expect(kinds(base('   '))).toContain('empty');
    expect(kinds(base(`${'Откройте «Склад» и нажмите «Пересчитать остатки». '.repeat(30)}[1]`))).toContain('length');
  });

  test('HTML и картинки отклоняются', () => {
    expect(kinds(base('Откройте <b>«Склад»</b> [1].'))).toContain('markup');
    expect(kinds(base('Смотрите ![схема](https://hub.smartup24.com/ru/kb/ostatki) [1].'))).toContain('markup');
  });

  test('каждое нарушение называется один раз', () => {
    const result = checkFreeAnswer(base('Пересчёт до 5 минут, иногда 7 [1].'));
    expect(result.issues.filter((issue) => issue.kind === 'number')).toHaveLength(1);
  });
});

describe('миграция и вход модели (HG1-3)', () => {
  test('последняя миграция с hda_runs_c1 перечисляет все цели AI_PURPOSES без проверки, следующая проверяет прежние строки', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const { AI_PURPOSES } = await import('@/modules/hda/pref');
    // Цели добавляются новыми миграциями (0400 свободный ответ, 0530 перевод интерфейса, HDA1): сверяется последняя.
    const files = readdirSync('drizzle').filter((file) => file.endsWith('.sql')).sort();
    const sqlOf = (file: string) => readFileSync(`drizzle/${file}`, 'utf8');
    const last = files.filter((file) => /ADD CONSTRAINT hda_runs_c1\b/.test(sqlOf(file))).at(-1)!;
    expect(last >= '0400').toBe(true);
    const sql = sqlOf(last);
    expect(AI_PURPOSES.filter((purpose) => !sql.includes(`'${purpose}'`))).toEqual([]);
    expect(sql).toMatch(/\)\) NOT VALID;/);
    expect(files.filter((file) => file > last).some((file) => /VALIDATE CONSTRAINT hda_runs_c1\b/.test(sqlOf(file)))).toBe(true);
  });

  test('вход свободного ответа: источники с номерами, обращение без имён, почты и телефонов', async () => {
    const { assembleFreeAnswerData } = await import('@/modules/hda/assemble');
    const out = assembleFreeAnswerData({
      title: 'Не сохраняется заказ',
      description: 'Пишет Алишер Каримов, alisher@mail.uz, +998 90 123 45 67. Ромашка ООО',
      clientMessages: [],
      sources: [{ ref: 1, title: 'Остаток <склада>', text: 'Откройте «Склад».' }],
      language: 'русский',
      redaction: { clientNames: ['Алишер Каримов'], staffNames: [], orgTerms: ['Ромашка'] },
    });
    expect(out.data).toContain('Язык ответа: русский');
    expect(out.data).toContain('<source ref="1">');
    expect(out.data).not.toContain('<склада>');
    for (const forbidden of ['Алишер', 'alisher@mail.uz', '123 45 67', 'Ромашка']) {
      expect(out.data, forbidden).not.toContain(forbidden);
      expect(out.ticketText, forbidden).not.toContain(forbidden);
    }
    expect(out.sources).toEqual([{ ref: 1, title: 'Остаток <склада>', text: 'Откройте «Склад».' }]);
  });
});

describe('действия чтения (HG1-6)', () => {
  test('миграция 0402: имена и исходы как в коде, RLS включена и принудительна, параметры только номер', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const { AI_ACTION_OUTCOMES, AI_READ_ACTIONS } = await import('@/modules/hda/pref');
    const sql = readFileSync(`drizzle/${readdirSync('drizzle').find((file) => file.startsWith('0402_'))!}`, 'utf8');
    const listOf = (constraint: string) => [...(new RegExp(`${constraint} CHECK \\((?:name|outcome) IN \\(([^)]*)\\)`).exec(sql)?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(listOf('hda_ai_actions_c2')).toEqual([...AI_READ_ACTIONS]);
    expect(listOf('hda_ai_actions_c3')).toEqual([...AI_ACTION_OUTCOMES]);
    expect(sql).toMatch(/ENABLE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/FORCE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/params - 'ticketNumber'/);
    expect(sql).not.toMatch(/GRANT[^;]*UPDATE[^;]*hda_ai_actions/);
  });

  test('источник с текстом клиента очищается: имена, почта и телефон не уходят модели', async () => {
    const { assembleFreeAnswerData } = await import('@/modules/hda/assemble');
    const out = assembleFreeAnswerData({
      title: 'Вопрос',
      description: 'Где мои обращения?',
      clientMessages: [],
      sources: [{ ref: 1, title: 'Ваши открытые обращения', text: 'SUP-7 «Алишер не может войти, alisher@mail.uz, +998 90 123 45 67»: «В работе».', clientText: true }],
      language: 'русский',
      redaction: { clientNames: ['Алишер Каримов'], staffNames: [], orgTerms: [] },
    });
    expect(out.data).toContain('SUP-7');
    for (const forbidden of ['Алишер', 'alisher@mail.uz', '123 45 67']) expect(out.data, forbidden).not.toContain(forbidden);
    expect(out.sources[0]!.text).not.toContain('&lt;');
  });

  test('заготовка модели просит действие по словам обращения только с подсказкой действий', async () => {
    const { defaultStubResponse } = await import('@/modules/hda/client/stub');
    const { FREE_ANSWER_ACTIONS_SYSTEM, FREE_ANSWER_SYSTEM } = await import('@/modules/hda/free-answer/prompts');
    const data = (text: string) => `Язык ответа: русский\n<ticket>\n<msg role="client">${text}</msg>\n</ticket>\n<sources>\n</sources>`;
    const ask = (system: string, text: string) => defaultStubResponse({ model: 'stub', system, data: data(text), maxTokens: 100 });
    expect(ask(FREE_ANSWER_ACTIONS_SYSTEM, 'Что с SUP-12?')).toEqual({ answerable: false, text: '', call: { name: 'ticket_status', ticketNumber: 12 } });
    expect(ask(FREE_ANSWER_ACTIONS_SYSTEM, 'Опять сбой')).toMatchObject({ call: { name: 'known_problems' } });
    expect(ask(FREE_ANSWER_ACTIONS_SYSTEM, 'Какие часы работы?')).toMatchObject({ call: { name: 'support_hours' } });
    expect(ask(FREE_ANSWER_SYSTEM, 'Что с SUP-12?')).toEqual({ answerable: false, text: '' });
  });
});
