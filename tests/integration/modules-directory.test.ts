import { beforeEach, expect, test } from 'vitest';
import { listActiveModules, listModuleOptions, replyOptions } from '@/modules/hdr/api';
import { applyModulesImport, createModule, exportModules, listModuleDirectory, moveModule, previewModulesImport, readModule, setModuleState, updateModule } from '@/modules/hdr/api/modules';
import { moduleTicketCounts } from '@/modules/hdt/api/module-usage';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Справочник модулей продукта с экрана (FR-ADM-04; план HDR2, 0.1): правка, порядок, скрытие, загрузка с предпросмотром
// и выгрузка. Меняет только администратор со свежим входом, каждое изменение пишет журнал.

const ID = '019a1111-1111-7111-8111-111111111111';
let f: Fixture;
let admin: ReturnType<typeof staffCtx>;

beforeEach(async () => {
  f = await seedTwoOrgs();
  admin = staffCtx(f.adminStaff);
});

const audit = () => pools.root.query(`select action, object_id, diff from hdc_audit_log where action like 'modules.%' order by created_on, audit_id`).then((r) => r.rows);
const add = (code: string, ru: string, parentId: string | null = null) => createModule(admin, { code, name: { ru }, parentId }).then((r) => r.moduleId);
const codes = async () => (await listActiveModules(admin.actor, 'ru')).map((m) => m.code);
const file = (...records: unknown[]) => JSON.stringify(records);

test('новый модуль встаёт в конец списка и виден клиенту, код занят без учёта регистра, запись в журнале', async () => {
  const stock = await add('stock', 'Склад');
  const sales = (await createModule(admin, { code: 'a.sales', name: { ru: ' Продажи ', uz: 'Savdo', en: '' }, parentId: stock })).moduleId;
  expect(await listModuleDirectory(admin)).toEqual([
    { moduleId: stock, code: 'stock', name: { ru: 'Склад' }, parentId: null, screens: 0, state: 'active' },
    { moduleId: sales, code: 'a.sales', name: { ru: 'Продажи', uz: 'Savdo' }, parentId: stock, screens: 0, state: 'active' },
  ]);
  // Порядок справочника один для всех списков: форма клиента, поля выбора, поле ответа.
  expect(await codes()).toEqual(['stock', 'a.sales']);
  expect((await listModuleOptions(admin.actor, 'ru', [])).map((m) => m.code)).toEqual(['stock', 'a.sales']);
  expect((await replyOptions(admin, {}, 'ru')).modules.map((m) => m.code)).toEqual(['stock', 'a.sales']);
  await expect(createModule(admin, { code: 'STOCK', name: { ru: 'Другой' }, parentId: null })).rejects.toMatchObject({ code: 'code_taken' });
  await expect(createModule(admin, { code: 'код', name: { ru: '' }, parentId: ID })).rejects.toMatchObject({ code: 'invalid_input', fields: ['code', 'name'] });
  await expect(createModule(admin, { code: 'x', name: { ru: 'X' }, parentId: ID })).rejects.toMatchObject({ code: 'invalid_input', fields: ['parentId'] });
  expect(await audit()).toEqual([
    { action: 'modules.created', object_id: stock, diff: { code: 'stock', name: { ru: 'Склад' }, parent: null } },
    { action: 'modules.created', object_id: sales, diff: { code: 'a.sales', name: { ru: 'Продажи', uz: 'Savdo' }, parent: 'stock' } },
  ]);
});

test('правка меняет название и родителя, код и экраны остаются, без изменений журнал не пишется', async () => {
  const stock = await add('stock', 'Склад');
  const sales = await add('sales', 'Продажи');
  await pools.root.query(`update hdr_product_modules set screens = '[{"code": "orders", "name": {"ru": "Заказы"}}]' where module_id = $1`, [sales]);
  await updateModule(admin, { moduleId: sales, name: { ru: 'Продажи', en: 'Sales' }, parentId: stock });
  await updateModule(admin, { moduleId: sales, name: { en: 'Sales', ru: 'Продажи' }, parentId: stock });
  expect(await readModule(admin, sales)).toEqual({ moduleId: sales, code: 'sales', name: { ru: 'Продажи', en: 'Sales' }, parentId: stock, screens: 1, state: 'active' });
  expect((await audit()).slice(2)).toEqual([
    { action: 'modules.updated', object_id: sales, diff: { code: 'sales', name: { from: { ru: 'Продажи' }, to: { ru: 'Продажи', en: 'Sales' } }, parent: { from: null, to: 'stock' } } },
  ]);
  // Круг родителей и сам себе родитель.
  for (const parentId of [sales, stock]) await expect(updateModule(admin, { moduleId: stock, name: { ru: 'Склад' }, parentId })).rejects.toMatchObject({ code: 'invalid_input', fields: ['parentId'] });
  await expect(updateModule(admin, { moduleId: ID, name: { ru: 'Нет' }, parentId: null })).rejects.toMatchObject({ code: 'not_found' });
  expect(await readModule(admin, ID)).toBeNull();
  expect(await readModule(admin, 'не идентификатор')).toBeNull();
});

test('порядок меняется среди действующих, край списка ничего не меняет', async () => {
  const a = await add('a', 'А');
  const b = await add('b', 'Б');
  const c = await add('c', 'В');
  await setModuleState(admin, { moduleId: b, state: 'passive' });
  await moveModule(admin, { moduleId: c, direction: 'up' });
  expect(await codes()).toEqual(['c', 'a']);
  await moveModule(admin, { moduleId: c, direction: 'up' });
  await moveModule(admin, { moduleId: b, direction: 'up' });
  await moveModule(admin, { moduleId: a, direction: 'down' });
  expect(await codes()).toEqual(['c', 'a']);
  expect((await audit()).filter((row) => row.action === 'modules.moved')).toEqual([{ action: 'modules.moved', object_id: c, diff: { code: 'c', direction: 'up' } }]);
  await expect(moveModule(admin, { moduleId: ID, direction: 'up' })).rejects.toMatchObject({ code: 'not_found' });
});

test('скрытый модуль не выбирается, у обращения остаётся; возврат возвращает его на место', async () => {
  const stock = await add('stock', 'Склад');
  await add('sales', 'Продажи');
  await pools.root.query(`update hdt_tickets set module_id = $1 where ticket_id = $2`, [stock, f.tickets.aOrg.ticketId]);
  expect(await moduleTicketCounts(admin)).toEqual(new Map([[stock, 1]]));
  await setModuleState(admin, { moduleId: stock, state: 'passive' });
  await setModuleState(admin, { moduleId: stock, state: 'passive' });
  expect(await codes()).toEqual(['sales']);
  expect((await pools.root.query(`select module_id from hdt_tickets where ticket_id = $1`, [f.tickets.aOrg.ticketId])).rows[0].module_id).toBe(stock);
  await setModuleState(admin, { moduleId: stock, state: 'active' });
  expect(await codes()).toEqual(['stock', 'sales']);
  expect((await audit()).slice(2)).toEqual([
    { action: 'modules.hidden', object_id: stock, diff: { code: 'stock' } },
    { action: 'modules.restored', object_id: stock, diff: { code: 'stock' } },
  ]);
});

test('"дополнить" ничего не скрывает и не стирает то, чего в файле нет', async () => {
  const stock = await add('stock', 'Склад');
  await createModule(admin, { code: 'sales', name: { ru: 'Продажи', uz: 'Savdo' }, parentId: stock });
  await pools.root.query(`update hdr_product_modules set screens = '[{"code": "orders", "name": {"ru": "Заказы"}}]' where code = 'sales'`);
  // Родитель из справочника, а не из файла, в этом режиме допустим.
  const text = file({ code: 'crm', parentCode: 'stock', name: { ru: 'Клиенты' } }, { code: 'sales', name: { ru: 'Продажи и заказы' } });
  const preview = await previewModulesImport(admin, { text, mode: 'merge' });
  expect(preview).toMatchObject({ ok: true, added: [{ code: 'crm', name: 'Клиенты' }], updated: [{ code: 'sales', name: 'Продажи и заказы', fields: ['name'] }], hidden: [], same: 0, reordered: false });
  if (!preview.ok) throw new Error('предпросмотр не прошёл');
  expect(await codes()).toEqual(['stock', 'sales']);
  expect(await applyModulesImport(admin, { text, mode: 'merge', digest: preview.digest })).toEqual({ ok: true, added: 1, updated: 1, passive: 0 });
  expect((await listModuleDirectory(admin)).map((m) => [m.code, m.name, m.parentId, m.screens, m.state])).toEqual([
    ['stock', { ru: 'Склад' }, null, 0, 'active'],
    ['sales', { ru: 'Продажи и заказы', uz: 'Savdo' }, stock, 1, 'active'],
    ['crm', { ru: 'Клиенты' }, stock, 0, 'active'],
  ]);
  expect((await audit()).at(-1)).toMatchObject({ action: 'modules.imported', diff: { added: 1, updated: 1, passive: 0, source: 'screen', mode: 'merge' } });
});

test('"заменить" называет скрываемые модули и берёт порядок из файла', async () => {
  await add('a', 'А');
  await add('b', 'Б');
  await add('c', 'В');
  const text = file({ code: 'c', name: { ru: 'В' } }, { code: 'a', name: { ru: 'А' } });
  const preview = await previewModulesImport(admin, { text, mode: 'replace' });
  expect(preview).toMatchObject({ ok: true, added: [], updated: [], hidden: [{ code: 'b', name: 'Б' }], same: 2, reordered: true });
  if (!preview.ok) throw new Error('предпросмотр не прошёл');
  // Справочник изменился после предпросмотра: загрузка просит посмотреть заново.
  await add('d', 'Г');
  await expect(applyModulesImport(admin, { text, mode: 'replace', digest: preview.digest })).rejects.toMatchObject({ code: 'changed' });
  expect(await codes()).toEqual(['a', 'b', 'c', 'd']);
  const again = await previewModulesImport(admin, { text, mode: 'replace' });
  if (!again.ok) throw new Error('предпросмотр не прошёл');
  await applyModulesImport(admin, { text, mode: 'replace', digest: again.digest });
  expect(await codes()).toEqual(['c', 'a']);
});

test('выгрузка и повторная загрузка дают тот же справочник', async () => {
  const stock = await add('stock', 'Склад');
  await createModule(admin, { code: 'a.sales', name: { ru: 'Продажи', uz: 'Savdo', en: 'Sales' }, parentId: stock });
  const old = await add('old', 'Старый');
  await setModuleState(admin, { moduleId: old, state: 'passive' });
  await pools.root.query(`update hdr_product_modules set screens = '[{"code": "orders", "name": {"ru": "Заказы"}}]' where code = 'a.sales'`);
  const before = await listModuleDirectory(admin);
  const text = await exportModules(admin);
  expect((JSON.parse(text) as { code: string }[]).map((m) => m.code)).toEqual(['stock', 'a.sales']);
  for (const mode of ['merge', 'replace'] as const) {
    const preview = await previewModulesImport(admin, { text, mode });
    expect(preview).toMatchObject({ ok: true, added: [], updated: [], hidden: [], same: 2, reordered: false });
  }
  expect(await listModuleDirectory(admin)).toEqual(before);
});

test('ошибки файла называют запись и строку, круг родителей ловится и через справочник', async () => {
  const stock = await add('stock', 'Склад');
  await add('sales', 'Продажи', stock);
  const problems = async (text: string, mode: 'merge' | 'replace') => {
    const result = await previewModulesImport(admin, { text, mode });
    return result.ok ? [] : result.problems;
  };
  expect(await problems('[\n  { "code": "x" }\n]', 'merge')).toMatchObject([{ code: 'field', record: 1, line: 2, field: 'name' }]);
  expect(await problems('{', 'merge')).toMatchObject([{ code: 'json' }]);
  expect(await problems(file({ code: 'stock', parentCode: 'sales', name: { ru: 'Склад' } }), 'merge')).toEqual([{ code: 'parent_cycle', record: 1, line: 1, module: 'stock' }]);
  expect(await problems(file({ code: 'x', parentCode: 'stock', name: { ru: 'X' } }), 'replace')).toEqual([{ code: 'parent_missing', record: 1, line: 1, module: 'stock' }]);
  expect(await problems(file({ code: 'x', parentCode: 'none', name: { ru: 'X' } }), 'merge')).toEqual([{ code: 'parent_missing', record: 1, line: 1, module: 'none' }]);
  expect(await problems(file({ code: 'x', name: { ru: 'X' } }, { code: 'x', name: { ru: 'X' } }), 'merge')).toEqual([{ code: 'duplicate', record: 2, line: 1, module: 'x', first: 1 }]);
  expect(await problems('{}', 'merge')).toMatchObject([{ code: 'list' }]);
  await expect(previewModulesImport(admin, { text: 'я'.repeat(500_000), mode: 'merge' })).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await codes()).toEqual(['stock', 'sales']);
});

test('справочник с экрана видит и меняет только администратор, изменение требует свежего входа', async () => {
  const stock = await add('stock', 'Склад');
  const before = await listModuleDirectory(admin);
  const calls = (ctx: ReturnType<typeof staffCtx>): Record<'read' | 'write', (() => Promise<unknown>)[]> => ({
    read: [() => listModuleDirectory(ctx), () => readModule(ctx, stock), () => exportModules(ctx), () => moduleTicketCounts(ctx)],
    write: [
      () => createModule(ctx, { code: 'x', name: { ru: 'X' }, parentId: null }),
      () => updateModule(ctx, { moduleId: stock, name: { ru: 'X' }, parentId: null }),
      () => setModuleState(ctx, { moduleId: stock, state: 'passive' }),
      () => moveModule(ctx, { moduleId: stock, direction: 'up' }),
      () => previewModulesImport(ctx, { text: '[]', mode: 'merge' }),
      () => applyModulesImport(ctx, { text: '[]', mode: 'merge', digest: 'x' }),
    ],
  });
  for (const role of ['agent_l1', 'agent_l2', 'care', 'product', 'sales'] as const) {
    const c = calls(staffCtx(await staffWithRole(role)));
    for (const call of [...c.read, ...c.write]) await expect(call(), role).rejects.toMatchObject({ code: 'forbidden' });
  }
  const stale = calls({ ...admin, freshAuthAt: null });
  for (const call of stale.write) await expect(call()).rejects.toMatchObject({ code: 'stale_session' });
  for (const call of stale.read) await call();
  expect(await listModuleDirectory(admin)).toEqual(before);
});
