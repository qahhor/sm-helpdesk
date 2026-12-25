import { afterEach, beforeEach, expect, test } from 'vitest';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { publicRedirect } from '@/modules/hdk/api/public';
import { addRedirect, deleteRedirect, redirectsPage } from '@/modules/hdk/api/redirects';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { audit } from './helpers/kb-flow';
import { article, type ReaderStaff, readerStaff, slugOf } from './helpers/kb-reader';

// План HDK3, Ж2 (решение 0676): экран прежних адресов справки. Администратор добавляет адрес и цель, посетитель попадает на
// действующую статью; цель, которую посетитель не видит, по-прежнему "не найдено".

let staff: ReaderStaff;
let admin: ReturnType<typeof staffCtx>;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  staff = await readerStaff();
  admin = staffCtx(staff.admin);
});
afterEach(() => setJobQueueForTests(null));

test('адрес со статьёй: посетитель попадает на неё, счётчик и журнал видны администратору', async () => {
  const target = await article(staff, { title: 'Новый заказ' });
  const { redirectId } = await addRedirect(admin, { from: '/ru/kb/staryi-zakaz', to: `№${target.number}` });
  expect(await publicRedirect({ path: '/uz/kb/staryi-zakaz' })).toBe(`/uz/kb/a/${target.number}-${await slugOf(target.articleId)}`);
  const page = await redirectsPage(admin);
  expect(page).toMatchObject({ next: null, rows: [{ redirectId, from: '/kb/staryi-zakaz', to: { number: target.number, title: 'Новый заказ' }, opens: true, hits: 1 }] });
  await deleteRedirect(admin, { redirectId });
  expect(await publicRedirect({ path: '/ru/kb/staryi-zakaz' })).toBeNull();
  expect((await audit('kb.redirect_added')).map((row) => row.diff)).toEqual([{ from: '/kb/staryi-zakaz', to: target.number }]);
  expect((await audit('kb.redirect_deleted')).map((row) => row.diff)).toEqual([{ from: '/kb/staryi-zakaz', to: target.number, hits: 1 }]);
  await expect(deleteRedirect(admin, { redirectId })).rejects.toMatchObject({ code: 'not_found' });
});

test('цель закрыта от посетителя: адрес отвечает "не найдено", администратор видит, что он не открывается', async () => {
  const hidden = await article(staff, { title: 'Для своих', space: 'internal', audience: 'internal' });
  await addRedirect(admin, { from: '/kb/svoi', to: String(hidden.number) });
  expect(await publicRedirect({ path: '/ru/kb/svoi' })).toBeNull();
  expect((await redirectsPage(admin)).rows[0]).toMatchObject({ opens: false, hits: 0 });
});

test('повтор, цепочка, занятый и чужой адрес и несуществующая статья отклоняются с причиной', async () => {
  await addRedirect(admin, { from: '/kb/odin', to: '/kb' });
  const refused = (from: string, to: string) => addRedirect(admin, { from, to }).then(() => 'принято', (error: { code: string }) => error.code);
  expect(await refused('/kb/odin', '/kb/s/1')).toBe('conflict');
  // Цель сама перенаправляет, и наоборот: прежний адрес уже чья-то цель.
  expect(await refused('/kb/dva', '/kb/odin')).toBe('conflict');
  await addRedirect(admin, { from: '/kb/tri', to: '/kb/pyat' });
  expect(await refused('/kb/pyat', '/kb')).toBe('conflict');
  for (const [from, to] of [['/kb/a/5', '/kb'], ['https://evil.example/kb/x', '/kb'], ['/kb/x', 'https://evil.example'], ['/kb/x', '/kb/x']] as const) expect(await refused(from, to), `${from} ${to}`).toBe('invalid_input');
  expect(await refused('/kb/x', '999999')).toBe('not_found');
  // Адрес отдельной справки занят её главной.
  await pools.root.query(`insert into hdk_spaces (code, max_audience, approval_policy) values ('dev', 'public', '{"steps":1,"self_publish":false}')`);
  await pools.root.query(`insert into hdk_help_sites (space_id, code) select space_id, 'developers' from hdk_spaces where code = 'dev'`);
  expect(await refused('/kb/developers', '/kb')).toBe('conflict');
});

test('только администратор; список ищется и листается', async () => {
  for (const person of [staff.care, staff.publisher, staff.author]) {
    const ctx = staffCtx(person);
    await expect(redirectsPage(ctx)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(addRedirect(ctx, { from: '/kb/x', to: '/kb' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(deleteRedirect(ctx, { redirectId: '00000000-0000-4000-8000-000000000001' })).rejects.toMatchObject({ code: 'forbidden' });
  }
  await pools.root.query(`insert into hdk_redirects (from_path, to_path) select '/kb/old-' || n, '/kb' from generate_series(1, 105) n`);
  const first = await redirectsPage(admin);
  const second = await redirectsPage(admin, { after: first.next! });
  expect([first.rows.length, second.rows.length, second.next]).toEqual([100, 5, null]);
  expect(new Set([...first.rows, ...second.rows].map((row) => row.redirectId)).size).toBe(105);
  expect((await redirectsPage(admin, { q: 'old-105' })).rows.map((row) => row.from)).toEqual(['/kb/old-105']);
});
