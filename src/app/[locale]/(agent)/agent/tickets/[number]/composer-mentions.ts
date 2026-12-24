import { mentionName, mentionWord, type MentionPick, TEAM_MENTIONS } from '@/lib/mentions';
import { searchRank, SEARCH_LENGTH, SOUND_RANK } from '@/lib/search';

export type MentionPerson = { userId: string; name: string; detail: string };
export type MentionQuery = { start: number; end: number; query: string };

/** До передачи в браузер: только имя и роль. Неразличимых тёзок исключаем. */
export function mentionPeople<T extends MentionPerson>(people: T[], self: string): MentionPerson[] {
  const counts = new Map<string, number>();
  const rows = people.flatMap(({ userId, name, detail }) => {
    name = mentionName(name);
    if (self === userId || !name || name.includes('@')) return [];
    const key = JSON.stringify([name.toLowerCase(), detail]);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return [{ userId, name, detail, key }];
  });
  // При совпадении имени и роли порядковый номер не даёт узнать адресата.
  return rows.filter(({key}) => counts.get(key) === 1).map(({userId,name,detail}) => ({userId,name,detail}));
}

export function rankMentions(people: MentionPerson[], query: string) {
  return people.flatMap((person) => {
    const rank = searchRank(person.name, query, 'name');
    return rank === null ? [] : [{ person, rank }];
  }).sort((a, b) => a.rank - b.rank || a.person.name.localeCompare(b.person.name, 'ru') || a.person.userId.localeCompare(b.person.userId))
    .map(({ person, rank }) => rank === SOUND_RANK ? { ...person, sound: true } : person);
}

/** Ищем только от последнего @ в начале слова. Набор текста после уже выбранного имени не открывает список. */
export function mentionQuery(body: string, caret: number, picks: MentionPick[] = []): MentionQuery | null {
  const start = body.lastIndexOf('@', caret - 1);
  if (start < 0 || start >= caret || caret - start > SEARCH_LENGTH + 1 || (start && !/[\s([{«"]/u.test(body[start - 1]!))) return null;
  const query = body.slice(start + 1, caret);
  const mistyped = /^[a-z,.;\[\]'\x60=\-]+(?: [a-z,.;\[\]'\x60=\-]+)*$/i.test(query);
  if (query && !mistyped && !/^[\p{L}\p{M}\p{N}'‘’ʻʼ`´-]+(?: [\p{L}\p{M}\p{N}'‘’ʻʼ`´-]+)*$/u.test(query)) return null;
  const lower = query.toLowerCase();
  if (Object.keys(TEAM_MENTIONS).some((team) => lower === team || lower.startsWith(team + ' '))) return null;
  const index = body.slice(0, start).split('@').length - 1;
  return picks.some((pick) => pick.index === index) ? null : { start, end: caret, query };
}

/**
 * Позиция каретки после правки ограничивает общий префикс и суффикс. Это важно, если удалили первое
 * из двух одинаковых имён. Целые упоминания сдвигаем, исправленное имя снова разбирается как ручное.
 */
export function editMentions(before: string, body: string, caret: number, picks: MentionPick[]): MentionPick[] {
  if (!picks.length || before === body) return picks;
  let right = before.length;
  const delta = body.length - before.length;
  while (right > 0 && right + delta > caret && before[right - 1] === body[right + delta - 1]) right--;
  let left = 0;
  while (left < Math.min(caret, right) && before[left] === body[left]) left++;
  const starts = [...before.matchAll(/@/g)].map((m) => m.index);
  const indices = new Map([...body.matchAll(/@/g)].map((m, i) => [m.index, i]));
  return picks.flatMap((pick) => {
    const start = starts[pick.index];
    if (start === undefined || (start < right && start + 1 + pick.length > left)) return [];
    const at = start < right ? start : start + delta;
    const index = indices.get(at);
    if (index === undefined || mentionWord.test(body[at - 1] ?? '') || mentionWord.test(body[at + 1 + pick.length] ?? '')) return [];
    return [{ ...pick, index }];
  });
}

export function insertMention(before: string, { start, end }: MentionQuery, person: MentionPerson, picks: MentionPick[]) {
  const prefix = before.slice(0, start);
  const suffix = before.slice(end);
  const gap = !suffix || suffix.startsWith('@') || mentionWord.test(suffix[0]!) ? ' ' : '';
  const text = `${prefix}@${person.name}${gap}`;
  const body = text + suffix;
  const pick = { index: prefix.split('@').length - 1, userId: person.userId, length: person.name.length };
  return { body, caret: text.length, picks: [...editMentions(before, body, text.length, picks), pick] };
}
