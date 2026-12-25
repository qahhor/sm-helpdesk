import { beforeEach, expect, test } from 'vitest';
import { createKnowledgeBase, helpSiteOfSpace, spaceDetail } from '@/modules/hdk/api/spaces';
import { publicHelpSite } from '@/modules/hdk/api/public';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type ReaderStaff, readerStaff } from './helpers/kb-reader';

// План HDK3, Д1: новая база по четырём ответам. Код, правило согласования, уровни и адрес сайта ставятся сами.

let staff: ReaderStaff;
beforeEach(async () => {
  staff = await readerStaff();
  await pools.root.query('delete from hdc_rate_limits');
});

test('открытая база сразу получает адрес сайта и правило двух проверок', async () => {
  const admin = staffCtx(staff.admin);
  const { code } = await createKnowledgeBase(admin, { names: { ru: 'Для партнёров' }, audience: 'public', kind: 'help' });
  expect(code).toBe('dlya_partnyorov');
  expect(await spaceDetail(admin, { code })).toMatchObject({ maxAudience: 'public', kind: 'help', approvalPolicy: { steps: 2, selfPublish: false } });
  expect(await helpSiteOfSpace(admin, { code })).toMatchObject({ code: 'dlya-partnyorov', accent: 'brand' });
  expect((await publicHelpSite({ code: 'dlya-partnyorov', locale: 'ru' }))?.site.name).toBe('Для партнёров');
});

test('занятое название получает номер, закрытая база сайта не имеет, код названия не из латиницы не пустой', async () => {
  const admin = staffCtx(staff.admin);
  const make = (ru: string, audience: string, address?: string) => createKnowledgeBase(admin, { names: { ru }, audience, kind: 'api', ...(address ? { address } : {}) });
  expect((await make('Партнёры', 'public')).code).toBe('partnyory');
  expect((await make('Партнёры', 'public')).code).toBe('partnyory_2');
  expect(await helpSiteOfSpace(admin, { code: 'partnyory_2' })).toMatchObject({ code: 'partnyory-2' });
  expect(await helpSiteOfSpace(admin, { code: (await make('Регламенты', 'internal')).code })).toBeNull();
  expect((await make('2026 !!!', 'clients')).code).toMatch(/^[a-z][a-z0-9_]+$/);
  // Свой адрес: занятый не заменяется молча.
  expect((await make('Документация', 'public', 'docs')).code).toBe('docs');
  await expect(make('Другая', 'public', 'docs')).rejects.toMatchObject({ code: 'conflict' });
  await expect(make('Плохой адрес', 'public', 'search')).rejects.toMatchObject({ code: 'invalid_input' });
});

test('создаёт только администратор со свежим входом', async () => {
  const input = { names: { ru: 'База' }, audience: 'internal', kind: 'help' };
  await expect(createKnowledgeBase(staffCtx(staff.care), input)).rejects.toMatchObject({ code: 'forbidden' });
});
