import { beforeEach, expect, test, vi } from 'vitest';
import { ticketAuthors, matchingAuthors } from '@/app/[locale]/(agent)/agent/tickets/new/authors';
import type { StaffContext } from '@/modules/hdu/api';

const { page, person, phones } = vi.hoisted(() => ({ page: vi.fn(), person: vi.fn(), phones: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/modules/hdu/api', () => ({ pageMembersForStaff: page }));
vi.mock('@/modules/hdu/api/person-card', () => ({ personForStaff: person }));
vi.mock('@/modules/hdu/api/phones', () => ({ memberPhones: phones }));

const staff = {} as StaffContext;

test('поиск по раскладке доходит до 201-го автора и учитывает маску', async () => {
  page.mockResolvedValueOnce({members: Array.from({length:200},(_,i)=>({userId:String(i), name:'Другой',email:null})), next:'cursor'})
    .mockResolvedValueOnce({members:[{userId:'201',name:'Каримов',email:null}],next:null});
  phones.mockResolvedValue(new Map([['201','+99890 *** ** 42']]));
  const result = await matchingAuthors(staff,'org',undefined,'rfhbvjd');
  expect(result.members.map(row=>row.value)).toEqual(['201']);
  expect(result.next).toBeNull();
});
beforeEach(() => {
  vi.resetAllMocks();
  page.mockImplementation(async (_staff, _org, { limit }) => ({
    members: Array.from({ length: limit }, (_, i) => ({ userId: String(i), name: 'A', email: null })),
    next: 'cursor',
  }));
  phones.mockResolvedValue(new Map());
});

test('Выбранный участник за первой страницей добавляется после проверки, лимит номеров сохраняется', async () => {
  person.mockResolvedValue({ userId: '240', name: 'B', email: null, state: 'active', identities: ['private'] });
  const result = await ticketAuthors(staff, 'org', undefined, '240');
  expect(person).toHaveBeenCalledWith(staff, 'org', '240');
  expect(result.members[0]).toEqual({ value: '240', name: 'B', email: null, phone: null });
  expect(result.next).toBe('cursor');
  expect(phones.mock.calls[0][1]).toHaveLength(200);
});

test.each([null, { state: 'passive', userId: '240' }])('Чужого или отключённого автора нельзя добавить из адреса (%j)', async value => {
  person.mockResolvedValue(value);
  const result = await ticketAuthors(staff, 'org', undefined, '240');
  expect(result.members.some(m => m.value === '240')).toBe(false);
  expect(phones.mock.calls[0][1]).not.toContain('240');
});

test('Повторно не добавляем выбранного участника и не запрашиваем его каналы', async () => {
  const result = await ticketAuthors(staff, 'org', undefined, '1');
  expect(result.members.filter(m => m.value === '1')).toHaveLength(1);
  expect(person).not.toHaveBeenCalled();
});
