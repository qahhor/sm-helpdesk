import { expect, test } from 'vitest';
import { COMMENT_LINKS_MAX, COMMENT_LINK_REL, commentParts } from '@/ui/reader/comment-text';

// Веха K3, задача В2 (K-T9 "ссылки с nofollow"; решение 10 плана K3): комментарий это простой текст. Ссылкой становится
// только адрес https без учётных данных и управляющих знаков, остальное выводится как текст.

const hrefs = (body: string) => commentParts(body).flatMap((part) => ('href' in part ? [part.href] : []));
const texts = (body: string) => commentParts(body).flatMap((part) => ('text' in part ? [part.text] : []));
/** Части складываются обратно в исходный текст: ничего не теряется и не добавляется. */
const joined = (body: string) =>
  commentParts(body)
    .map((part) => ('href' in part ? part.href : part.text))
    .join('');

test('markup, script and javascript: address stay plain text', () => {
  for (const body of [
    '<script>alert(1)</script>',
    '<a href="https://evil.example/">нажми</a><img src=x onerror=alert(1)>',
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1) и data:text/html;base64,PHNjcmlwdD4=',
    '[текст](javascript:alert(1)) **жирный** # заголовок',
    'http://plain.example/path ftp://files.example/ //evil.example/ www.evil.example',
    'vbscript:msgbox(1) file:///etc/passwd mailto:a@b.example tel:+998',
  ]) {
    const parts = commentParts(body);
    if (body.includes('https://evil.example/')) {
      // Адрес внутри разметки остаётся адресом, а разметка вокруг него текстом.
      expect(hrefs(body)).toEqual(['https://evil.example/']);
      expect(texts(body).join('')).toContain('<a href="');
    } else expect(parts, body).toEqual([{ text: body }]);
    expect(joined(body), body).toBe(body);
  }
  expect(commentParts('')).toEqual([]);
});

test('https address becomes a nofollow link', () => {
  expect(commentParts('Смотрите https://smartup.uz/help/a/12-ostatok, там шаги.')).toEqual([{ text: 'Смотрите ' }, { href: 'https://smartup.uz/help/a/12-ostatok' }, { text: ', там шаги.' }]);
  expect(commentParts('https://a.example/x?y=1&z=2#frag')).toEqual([{ href: 'https://a.example/x?y=1&z=2#frag' }]);
  // Знаки препинания и скобка после адреса в ссылку не входят; парная скобка внутри адреса остаётся.
  expect(hrefs('(см. https://a.example/path). Или https://b.example/wiki/A_(b)! И https://c.example/?')).toEqual(['https://a.example/path', 'https://b.example/wiki/A_(b)', 'https://c.example/']);
  expect(hrefs('строка\nhttps://a.example/one\nhttps://b.example/two')).toEqual(['https://a.example/one', 'https://b.example/two']);
  // Только https, только со схемой в нижнем регистре, не внутри слова.
  expect(hrefs('HTTPS://a.example/ Https://b.example/ xhttps://c.example/')).toEqual([]);
  // Ссылка получает rel, который запрещает передачу веса и доступ к окну портала.
  expect(COMMENT_LINK_REL.split(' ').sort()).toEqual(['nofollow', 'noopener', 'noreferrer', 'ugc']);
  // Сотня ссылок: ссылками становятся первые, остальные остаются текстом.
  const many = Array.from({ length: 100 }, (_, i) => `https://spam${i}.example/`).join(' ');
  expect(hrefs(many)).toHaveLength(COMMENT_LINKS_MAX);
  expect(COMMENT_LINKS_MAX).toBeLessThanOrEqual(10);
  expect(joined(many)).toBe(many);
});

test('address with credentials or a control character stays text', () => {
  for (const body of [
    'https://user:pass@evil.example/',
    'https://smartup.uz@evil.example/login',
    'https://evil.example\u0000.smartup.uz/',
    'https://evil.example/\u0007path',
    'https://evil.example/\u202Egnp.exe',
    'https://evil.example/\u200Bhidden',
    'https://',
    'https:///nohost',
    'https://exa mple',
    'https://localhost/admin',
    'https://127.0.0.1/',
    'https://[::1]/',
    `https://a.example/${'x'.repeat(2100)}`,
  ])
    expect(hrefs(body), JSON.stringify(body)).toEqual([]);
  // Имя узла в национальной записи показывается в записи ASCII: похожие буквы не выдают себя за известный адрес.
  expect(hrefs('https://smаrtup.uz/')).toEqual(['https://xn--smrtup-4nf.uz/']);
});
