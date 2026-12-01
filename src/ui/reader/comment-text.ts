// Текст комментария клиента к статье (веха K3, задача В2; K-T9; решение 10 плана K3). Комментарий это простой текст
// без разметки: всё, кроме адресов https, выводится как текст. Чистая функция без React и без сервера: её проверяет
// tests/unit/kb-comment-text.test.ts, а компонент Comments только расставляет части.

/** Часть текста комментария: текст как есть или адрес https, который становится ссылкой. */
export type CommentPart = { text: string } | { href: string };

/** rel ссылки из комментария: без передачи веса поисковикам, помечена как текст пользователя, без доступа к окну. */
export const COMMENT_LINK_REL = 'nofollow ugc noopener noreferrer';
/** Сколько адресов комментария становятся ссылками; остальные остаются текстом (спам ссылками). */
export const COMMENT_LINKS_MAX = 5;
const HREF_MAX = 2000;

// Кандидат: https:// и знаки до пробела, кавычки или угловой скобки. Перед схемой нет буквы и цифры.
const CANDIDATE = /(?<![\p{L}\p{N}])https:\/\/[^\s<>"'`]+/gu;
// Управляющие знаки, знаки направления письма и невидимые знаки: адрес с ними остаётся текстом.
const UNSAFE = /[\u0000-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028-\u202F\u2060-\u206F\uFEFF]/;
const TRAILING = /[.,;:!?'"»”’…]$/;

/** Адрес без знаков препинания конца фразы и без закрывающей скобки, у которой нет пары внутри адреса. */
function trimCandidate(raw: string): string {
  let value = raw;
  for (;;) {
    if (TRAILING.test(value)) value = value.slice(0, -1);
    else if (value.endsWith(')') && value.split(')').length > value.split('(').length) value = value.slice(0, -1);
    else if (value.endsWith(']') && value.split(']').length > value.split('[').length) value = value.slice(0, -1);
    else return value;
  }
}

/** Адрес ссылки или null: только https, без учётных данных, с именем узла из двух частей, не адрес сети. */
function safeHref(candidate: string): string | null {
  if (candidate.length > HREF_MAX || UNSAFE.test(candidate)) return null;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null;
  const host = url.hostname;
  if (!host.includes('.') || host.startsWith('[') || /^[\d.]+$/.test(host)) return null;
  // Разбор адреса не должен был ничего молча убрать или подставить: учётные данные и знаки проверены выше.
  return url.href.length <= HREF_MAX ? url.href : null;
}

/**
 * Части комментария по порядку. Склейка частей даёт исходный текст (у ссылки её адрес в записи ASCII). Ссылкой
 * становятся первые COMMENT_LINKS_MAX безопасных адресов https; разметка, скрипты, javascript: и остальные схемы
 * остаются текстом, который React выводит без разбора.
 */
export function commentParts(body: string): CommentPart[] {
  const parts: CommentPart[] = [];
  let last = 0;
  let links = 0;
  const push = (text: string) => {
    if (text === '') return;
    const previous = parts[parts.length - 1];
    if (previous && 'text' in previous) previous.text += text;
    else parts.push({ text });
  };
  for (const match of body.matchAll(CANDIDATE)) {
    if (links >= COMMENT_LINKS_MAX) break;
    const candidate = trimCandidate(match[0]);
    const href = safeHref(candidate);
    if (href === null) continue;
    push(body.slice(last, match.index));
    parts.push({ href });
    links += 1;
    last = match.index + candidate.length;
  }
  push(body.slice(last));
  return parts;
}
