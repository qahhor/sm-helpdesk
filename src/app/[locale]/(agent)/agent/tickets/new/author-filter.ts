import { compileSearch } from '@/lib/search';

// Поиск автора обращения за клиента в уже загруженном списке участников (аудит удобства 06.12.2026, Р-8; план UX8,
// решение 7): имя и почта без учёта регистра, телефон по цифрам. Первой и второй линии номер приходит маской
// (+998 90 *** ** 17, план C7, решение 13): ищутся только видимые цифры, скрытые не угадываются.

export type AuthorOption = { value: string; name: string; email: string | null; phone: string | null };

/** С какого числа цифр запрос сравнивается с номером. */
const PHONE_DIGITS_MIN = 2;

const digitsOf = (text: string) => text.replace(/\D/gu, '');

/** Группы видимых цифр номера: полный номер одной группой, маска по частям между звёздочками. */
const phoneGroups = (phone: string) => phone.split('*').map(digitsOf).filter(Boolean);

/** Подпись участника в списке: имя, затем почта и телефон, если есть. */
export function authorLabel(member: AuthorOption): string {
  const extra = [member.email, member.phone].filter(Boolean).join(', ');
  return extra ? `${member.name} (${extra})` : member.name;
}

/** Участники под запрос. Выбранный остаётся в списке и при поиске: иначе выбор пропал бы молча. */
export function filterAuthors(members: AuthorOption[], query: string, selected: string): AuthorOption[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return members;
  const digits = digitsOf(needle);
  const rank = compileSearch(needle, 'name');
  return members.filter(
    (member) =>
      member.value === selected ||
      rank(member.name) !== null ||
      (member.email?.toLowerCase().includes(needle) ?? false) ||
      (digits.length >= PHONE_DIGITS_MIN && member.phone !== null && phoneGroups(member.phone).some((group) => group.includes(digits))),
  ).sort((a,b) => (rank(a.name) ?? 0) - (rank(b.name) ?? 0));
}

/** Участник с изменившимся именем мог перейти через границу страницы. */
export function appendAuthors(previous: AuthorOption[], page: AuthorOption[]): AuthorOption[] {
  return [...new Map([...previous, ...page].map((member) => [member.value, member])).values()];
}
