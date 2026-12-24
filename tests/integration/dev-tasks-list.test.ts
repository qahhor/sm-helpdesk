import { beforeEach, expect, test } from 'vitest';
import { takeTicket } from '@/modules/hdt/api';
import { createProblem } from '@/modules/hdp/api/problems';
import { attachDevTask, readDevDesk, findDevSources, unlinkFromDevelopment, unlinkDevTaskFromProblem, DEV_TASKS_PAGE, linkDevTaskToProblem, listDevTasks, sendToDevelopment, setDevTaskStatus } from '@/modules/hdw/api/dev-tasks';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Экран "Задачи разработки" (HDW1, часть Е; решение 0580): все задачи портала одним списком. Читают все сотрудники,
// открытые сверху, затем недавно изменённые; у задачи число привязанных обращений, идей и проблем. Статус из списка
// меняют те же роли и тем же действием, что на странице обращения.

let f: Fixture;
let l2: ReturnType<typeof staffCtx>;

beforeEach(async () => {
  f = await seedTwoOrgs();
  l2 = staffCtx(await staffWithRole('agent_l2'));
});

const task = (ref: string) => ({ externalId: ref, url: `https://tracker.smartup.example/tasks/${ref}`, title: `Задача ${ref}` });
const refs = (list: { externalId: string }[]) => list.map((item) => item.externalId);

test('открытые сверху, затем по времени изменения; счётчики обращений, идей и проблем', async () => {
  await takeTicket(l2, f.tickets.aOrg.number);
  await takeTicket(l2, f.tickets.bOrg.number);
  await sendToDevelopment(l2, { ticketNumber: f.tickets.aOrg.number, ...task('DEV-1') });
  await sendToDevelopment(l2, { ticketNumber: f.tickets.bOrg.number, externalId: 'DEV-1', url: 'https://x.example/1', title: 'x' });
  const { number: problem } = await createProblem(l2, { internalTitle: 'Склад' });
  const second = await linkDevTaskToProblem(l2, { problemNumber: problem, ...task('DEV-2') });
  const { number: other } = await createProblem(l2, { internalTitle: 'Касса' });
  const third = await linkDevTaskToProblem(l2, { problemNumber: other, ...task('DEV-3') });
  // DEV-2 закрыта: уходит вниз, хотя изменена последней.
  await setDevTaskStatus(l2, { devTaskId: third.devTaskId, status: 'in_progress' });
  await setDevTaskStatus(l2, { devTaskId: second.devTaskId, status: 'done', version: '5.12.3' });

  const page = await listDevTasks(staffCtx(f.l1), {});
  expect(refs(page.items)).toEqual(['DEV-3', 'DEV-1', 'DEV-2']);
  expect(page.nextCursor).toBeNull();
  expect(page.items[1]).toMatchObject({ externalId: 'DEV-1', status: 'todo', tickets: 2, ideas: 0, problems: 0, title: 'Задача DEV-1' });
  expect(page.items[2]).toMatchObject({ externalId: 'DEV-2', status: 'done', version: '5.12.3', tickets: 0, problems: 1 });
  expect(page.items[0]?.modifiedOn).toBeInstanceOf(Date);
  expect((await listDevTasks(l2, { state: 'done', query: '5.12' })).items).toHaveLength(1);
  expect((await listDevTasks(l2, { state: 'todo', scope: 'problems', tracker: 'manual' })).counts).toEqual({ todo: 0, in_progress: 1, done: 1, cancelled: 0 });
  expect(refs((await listDevTasks(l2, { query: 'DEV-3 задача' })).items)).toEqual(['DEV-3']);
  expect(refs((await listDevTasks(l2, { query: 'SUP-' + f.tickets.aOrg.number })).items)).toEqual(['DEV-1']);
  expect(refs((await listDevTasks(l2, { query: 'kp-' + other })).items)).toEqual(['DEV-3']);
  expect((await listDevTasks(l2, { scope: 'tickets', tracker: 'manual' })).items).toHaveLength(1);
  expect((await listDevTasks(l2, { scope: 'none' })).items).toHaveLength(0);
  expect((await listDevTasks(l2, { tracker: 'smartup' })).items).toHaveLength(0);
  // Читают все сотрудники, в том числе product; клиент нет.
  expect((await listDevTasks(staffCtx(await staffWithRole('product')), {})).items).toHaveLength(3);
  await expect(listDevTasks((await clientCtx(f.aUser)) as never, {})).rejects.toMatchObject({ code: 'forbidden' });
});

test('отбор открытых и закрытых, поиск по номеру и названию без учёта регистра', async () => {
  for (const ref of ['DEV-10', 'DEV-11', 'OPS-7']) {
    const { number } = await createProblem(l2, { internalTitle: ref });
    const { devTaskId } = await linkDevTaskToProblem(l2, { problemNumber: number, ...task(ref) });
    if (ref === 'DEV-11') await setDevTaskStatus(l2, { devTaskId, status: 'cancelled' });
  }
  expect(refs((await listDevTasks(l2, { state: 'open' })).items).sort()).toEqual(['DEV-10', 'OPS-7']);
  expect(refs((await listDevTasks(l2, { state: 'closed' })).items)).toEqual(['DEV-11']);
  expect(refs((await listDevTasks(l2, { query: 'dev-1' })).items).sort()).toEqual(['DEV-10', 'DEV-11']);
  expect(refs((await listDevTasks(l2, { query: 'ops', state: 'closed' })).items)).toEqual([]);
  // Поиск по названию задачи (HDW1, Е): в номере OPS-7 слова "задача" нет.
  expect(refs((await listDevTasks(l2, { query: 'задача ops' })).items)).toEqual(['OPS-7']);
  // Знаки шаблона LIKE в поиске ищутся как есть.
  expect((await listDevTasks(l2, { query: '%' })).items).toEqual([]);
  await expect(listDevTasks(l2, { state: 'archived' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('листание по курсору без потерь и повторов при равном времени изменения', async () => {
  const total = DEV_TASKS_PAGE + 3;
  // Задачи пишутся одной вставкой: у всех одно время изменения, порядок держит идентификатор.
  await pools.root.query(
    `insert into hdw_dev_tasks (tracker, external_id, url, title, status)
     select 'manual', 'BULK-' || n, 'https://tracker.smartup.example/' || n, 'Задача ' || n, case when n % 4 = 0 then 'done' else 'todo' end
     from generate_series(1, $1) n`,
    [total],
  );
  const seen: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const page: Awaited<ReturnType<typeof listDevTasks>> = await listDevTasks(l2, { cursor });
    seen.push(...refs(page.items));
    cursor = page.nextCursor;
    pages++;
  } while (cursor && pages < 5);
  expect(pages).toBe(2);
  expect(seen).toHaveLength(total);
  expect(new Set(seen).size).toBe(total);
  // Открытые все раньше закрытых.
  const closedFrom = seen.findIndex((ref) => Number(ref.slice(5)) % 4 === 0);
  expect(seen.slice(closedFrom).every((ref) => Number(ref.slice(5)) % 4 === 0)).toBe(true);
  // Чужой или испорченный курсор: invalid_input, а не первая страница.
  await expect(listDevTasks(l2, { cursor: 'not-a-cursor' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('работа со связями из списка, проверка прав и отказ при устаревшем номере задачи', async () => {
  const { number } = await createProblem(l2, { internalTitle: 'Обмен остатков' });
  const { number: other } = await createProblem(l2, { internalTitle: 'Проверка отчёта' });
  const source = { number: f.tickets.aOrg.number, kind: 'ticket' };
  const { devTaskId } = await linkDevTaskToProblem(l2, { problemNumber: number, ...task('DEV-11') });
  const second = await linkDevTaskToProblem(l2, { problemNumber: other, ...task('DEV-21') });
  const q = { query: 'SUP-' + source.number };
  await expect(findDevSources(staffCtx(f.l1), q)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(attachDevTask(staffCtx(f.l1), { ...source, devTaskId })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(readDevDesk((await clientCtx(f.aUser)) as never, { devTaskId })).rejects.toMatchObject({ code: 'forbidden' });
  expect(await findDevSources(l2, { query: 'остатков обмен' })).toContainEqual(expect.objectContaining({ kind: 'problem', number, linked: 'DEV-11' }));
  await takeTicket(l2, source.number);
  expect(await findDevSources(l2, q)).toContainEqual(expect.objectContaining({ ...source, linked: null, status: 'in_progress' }));
  await attachDevTask(l2, { ...source, devTaskId });
  await expect(attachDevTask(l2, { ...source, devTaskId: second.devTaskId })).rejects.toMatchObject({ code: 'already_linked' });
  await expect(unlinkFromDevelopment(l2, { ticketNumber: source.number, devTaskId: second.devTaskId })).rejects.toMatchObject({ code: 'already_linked' });
  await expect(unlinkDevTaskFromProblem(l2, { problemNumber: number, devTaskId: second.devTaskId })).rejects.toMatchObject({ code: 'already_linked' });
  const detail = await readDevDesk(staffCtx(f.l1), { devTaskId });
  expect(detail?.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ ...source, status: 'in_development' }),
    expect.objectContaining({ kind: 'problem', number, title: 'Обмен остатков' }),
  ]));
  await unlinkDevTaskFromProblem(l2, { problemNumber: number, devTaskId });
  await attachDevTask(l2, { kind: 'problem', number, devTaskId: second.devTaskId });
  await setDevTaskStatus(l2, { devTaskId, status: 'done' });
  await unlinkFromDevelopment(l2, { ticketNumber: source.number, devTaskId });
  await expect(attachDevTask(l2, { ...source, devTaskId })).rejects.toMatchObject({ code: 'task_closed' });
  expect((await listDevTasks(l2, { scope: 'none' })).items[0]?.devTaskId).toBe(devTaskId);
});
