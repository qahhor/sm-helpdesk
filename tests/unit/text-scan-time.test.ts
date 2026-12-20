import { describe, expect, test } from 'vitest';
import { checkFreeAnswer } from '@/modules/hda/free-answer/check';
import { maskObfuscatedContacts, REDACTED, sanitizeForAi } from '@/modules/hda/util';
import { hasLink } from '@/modules/hdi/util';
import { findInText } from '@/modules/hdk/checks';
import { compareClientTextInvariants } from '@/modules/hdk/translation';
import { emailToText } from '@/modules/hdn/inbound/email-text';
import { LINK_LIKE } from '@/modules/hdn/mail/sanitize';

// Время разбора враждебного текста (решение 0480, находка R1). Шаблоны почты и доменов с неограниченной частью до "@"
// или до точки проверяли каждую позицию строки до её конца: 20 000 букв подряд (предел описания и ответа) держали
// процесс 6-7 секунд на один шаблон, а очистка перед моделью проходит несколько шаблонов на каждое сообщение. Клиент с
// пределом 60 ответов в час занимал фоновый процесс на десятки минут: помощник, почта и сроки стояли. Теперь части
// адреса ограничены длиной по RFC (64 знака до "@", 63 в части домена), разбор линейный.
//
// Предел времени с большим запасом против медленной машины: до исправления каждая строка шла секунды.

const LIMIT_MS = 1500;
const N = 20_000;

const HOSTILE: Record<string, string> = {
  'кириллица подряд': 'а'.repeat(N),
  'латиница подряд': 'a'.repeat(N),
  'буква и точка': 'a.'.repeat(N / 2),
  'кириллица и точка': 'а.'.repeat(N / 2),
  'буква и дефис': 'a-'.repeat(N / 2),
  'почта без домена': `${'a'.repeat(N)}@`,
  'домен без конца': `a@${'a.'.repeat(N / 2)}1`,
  'почта словами без конца': `a [at] ${'b.'.repeat(N / 2)}`,
};

function timed(run: () => unknown): number {
  const started = performance.now();
  run();
  return performance.now() - started;
}

describe('враждебный текст разбирается за линейное время', () => {
  test.each(Object.entries(HOSTILE))('%s: очистка перед моделью', (_name, text) => {
    expect(timed(() => sanitizeForAi(text))).toBeLessThan(LIMIT_MS);
    expect(timed(() => maskObfuscatedContacts(text, REDACTED))).toBeLessThan(LIMIT_MS);
  });

  test.each(Object.entries(HOSTILE))('%s: проверки текста модели, идей и писем', (_name, text) => {
    expect(
      timed(() =>
        checkFreeAnswer({ text, sources: [], ticketText: 'вопрос', locale: 'ru', system: 'Отвечай по источникам.', allowedDomains: ['smartup24.com'] }),
      ),
    ).toBeLessThan(LIMIT_MS);
    expect(timed(() => hasLink(text))).toBeLessThan(LIMIT_MS);
    expect(timed(() => findInText(text))).toBeLessThan(LIMIT_MS);
    expect(timed(() => compareClientTextInvariants({ title: 'т', body: text }, { title: 't', body: text }))).toBeLessThan(LIMIT_MS);
    expect(timed(() => LINK_LIKE.test(text))).toBeLessThan(LIMIT_MS);
  });
});

describe('ограничение длины не пропускает адреса', () => {
  test('схема ссылки распознаётся внутри текста и требует буквы', () => {
    expect(LINK_LIKE.test('1+HTTPS://host')).toBe(true);
    expect(LINK_LIKE.test('адрес (git+ssh://host)')).toBe(true);
    expect(LINK_LIKE.test('рядом WWW.1')).toBe(true);
    expect(LINK_LIKE.test('123+.-://host')).toBe(false);
    expect(LINK_LIKE.test('текст 123://host')).toBe(false);
  });

  test('обычная почта и почта словами вырезаются', () => {
    expect(sanitizeForAi('пишите ivan.petrov@mail.ru срочно')).toBe(`пишите ${REDACTED.email} срочно`);
    expect(sanitizeForAi('пишите ivan (собака) mail (точка) ru')).toBe(`пишите ${REDACTED.email}`);
  });

  test('часть до "@" длиннее 64 знаков: адрес вместе с доменом всё равно заменяется меткой', () => {
    const out = sanitizeForAi(`адрес ${'x'.repeat(100)}@mail.ru`);
    expect(out).toContain(REDACTED.email);
    expect(out).not.toContain('@');
    expect(out).not.toContain('mail.ru');
  });

  test('длинный поддомен: адрес заменяется меткой', () => {
    const out = sanitizeForAi(`адрес a@${'sub.'.repeat(20)}example.com`);
    expect(out).toContain(REDACTED.email);
    expect(out).not.toContain('example.com');
  });

  test('ссылки и почта находятся в идеях, письмах и тексте модели', () => {
    expect(findInText(`пишите ${'x'.repeat(100)}@mail.ru`).map((hit) => hit.kind)).toContain('email');
    expect(hasLink(`смотрите ${'a'.repeat(100)}.evil.com`)).toBe(true);
    expect(LINK_LIKE.test(`${'a'.repeat(100)}.example`)).toBe(true);
    expect(checkFreeAnswer({ text: `Пишите на ${'x'.repeat(100)}@evil.example [1]`, sources: [], ticketText: 'вопрос', locale: 'ru', system: 'Отвечай.', allowedDomains: [] }).issues.map((i) => i.kind)).toContain('contact');
    expect(checkFreeAnswer({ text: `Пишите на ${'узел'.repeat(30)} точка com [1]`, sources: [], ticketText: 'вопрос', locale: 'ru', system: 'Отвечай.', allowedDomains: [] }).issues.map((i) => i.kind)).toContain('contact');
  });
});

describe('письмо HTML со стилями разбирается за линейное время', () => {
  test('длинный <style> без фигурных скобок', () => {
    const html = `<style>${'a b '.repeat(N * 5)}</style><p>Не печатается накладная</p>`;
    let text = '';
    expect(timed(() => (text = emailToText({ html, text: null })))).toBeLessThan(LIMIT_MS);
    expect(text).toContain('Не печатается накладная');
  });

  test('тысячи скрывающих правил и тысячи элементов', () => {
    const rules = Array.from({ length: 3000 }, (_, i) => `.a.b${i}{display:none}`).join('');
    const html = `<style>${rules}</style><p>Видно</p>${'<span class="a">x</span>'.repeat(30_000)}`;
    expect(timed(() => emailToText({ html, text: null }))).toBeLessThan(LIMIT_MS);
  });

  test('скрытое правилом с несколькими классами не попадает в текст', () => {
    const html = `<style>${'.n{color:red}'.repeat(200)}div.a.b { display:none }</style><p>Видно</p><div class="b a">СКРЫТО</div>`;
    expect(emailToText({ html, text: null })).not.toContain('СКРЫТО');
  });
});

test('стиль из одних незакрытых комментариев', () => {
  const html = `<style>${'/*'.repeat(N * 5)}</style><p>Видно</p>`;
  expect(timed(() => emailToText({ html, text: null }))).toBeLessThan(LIMIT_MS);
});
