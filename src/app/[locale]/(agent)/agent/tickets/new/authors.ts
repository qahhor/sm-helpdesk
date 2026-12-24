import 'server-only';
import { filterAuthors, appendAuthors, type AuthorOption } from './author-filter';
import { personForStaff } from '@/modules/hdu/api/person-card';
import { pageMembersForStaff, type StaffContext } from '@/modules/hdu/api';
import { memberPhones } from '@/modules/hdu/api/phones';

// Размер страницы ограничен и списком участников, и выборкой телефонов. Маску выставляет модуль hdu.
export async function ticketAuthors(staff: StaffContext, orgId: string, after?: string, preferred?: string | null) {
  const { members, next } = await pageMembersForStaff(staff, orgId, { state: 'active', limit: preferred ? 199 : 200, after });
  // Автор из карточки может быть за пределами первой страницы. Повторно проверяем организацию и состояние.
  if (preferred && next && !after && !members.some(m => m.userId === preferred)) {
    const person = await personForStaff(staff, orgId, preferred);
    if (person?.state === 'active') members.unshift({ ...person, isSelf: false });
  }
  const phones = await memberPhones(staff, members.map((member) => member.userId));
  return {
    members: members.map(({ userId, name, email }) => ({ value: userId, name, email, phone: phones.get(userId) || null })),
    next,
  };
}

// Сервер фильтрует только уже разрешённые подписи. Ограничиваем число страниц за один вызов,
// продолжаем по ключу участника, включая случай, когда текущая порция не дала ни одной строки.
export async function matchingAuthors(staff: StaffContext, orgId: string, after: string | undefined, query: string) {
  let members: AuthorOption[] = [];
  let next: string | null = after ?? null;
  for (let i = 0; i < 4; i++) {
    const page = await ticketAuthors(staff,orgId,next ?? undefined);
    members = appendAuthors(members,filterAuthors(page.members,query,''));
    next = page.next;
    if (!next || members.length) break;
  }
  return {members,next};
}
