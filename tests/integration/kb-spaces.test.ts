import { expect, test } from 'vitest';
import type { Actor, StaffActor } from '@/db/with-actor';
import { deleteSection, listSpaces, moveSection, myLevels, saveSection, saveSpace, setMemberLevel, setRoleLevel, spaceDetail } from '@/modules/hdk/api/spaces';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';

// Веха K0, задача 2 (ТЗ 18.5, KB-25, KB-33; решения 0188 и 0191): пространства, разделы, уровни доступа. Права
// проверяет база запросом напрямую и слой api; каждое изменение пишет журнал аудита той же транзакцией.

const SYSTEM = { type: 'system', job: 'integration-test' } as const;
const spaceId = async (code: string) => (await pools.root.query(`select space_id from hdk_spaces where code = $1`, [code])).rows[0].space_id as string;
const level = (actor: Actor, space: string) => asActor(pools.app, actor, (c) => c.query(`select app.kb_level($1::uuid) as level`, [space])).then((r) => r.rows[0].level as number);
const count = (actor: Actor, sql: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(sql, params)).then((r) => r.rowCount ?? 0);
const audit = (action: string) => pools.root.query(`select actor_id, object_id, diff from hdc_audit_log where action = $1 order by created_on`, [action]).then((r) => r.rows);
const newSection = (actor: Actor, space: string, parent: string | null = null) =>
  asActor(pools.app, actor, (c) => c.query(`insert into hdk_sections (space_id, parent_id) values ($1, $2) returning section_id`, [space, parent])).then((r) => r.rows[0].section_id as string);

test('three default spaces exist with names in ru, uz, en and default role levels', async () => {
  const spaces = (await pools.root.query(`select code, max_audience, approval_policy, is_default from hdk_spaces order by position`)).rows;
  expect(spaces).toEqual([
    { code: 'help', max_audience: 'public', approval_policy: { steps: 2, self_publish: false, final_roles: ['care'] }, is_default: true },
    { code: 'clients', max_audience: 'clients', approval_policy: { steps: 1, self_publish: true }, is_default: true },
    { code: 'internal', max_audience: 'internal', approval_policy: { steps: 1, self_publish: true }, is_default: true },
  ]);
  const names = (await pools.root.query(`select s.code, t.locale, t.name from hdk_space_translations t join hdk_spaces s using (space_id) order by s.position, t.locale`)).rows;
  expect(names.map((r) => `${r.code}.${r.locale}=${r.name}`)).toEqual([
    'help.en=Help',
    "help.ru=Справка",
    "help.uz=Ma'lumotnoma",
    'clients.en=For clients',
    'clients.ru=Для клиентов',
    'clients.uz=Mijozlar uchun',
    'internal.en=Internal',
    'internal.ru=Внутреннее',
    'internal.uz=Ichki',
  ]);
  // Уровни ролей с вехи K2 по ТЗ 18.5, вариант Б (решение владельца 0220, п. 2; решение 0211; в K0 как права этапа 1).
  const levels = (await pools.root.query(`select s.code, m.role, m.level from hdk_space_members m join hdk_spaces s using (space_id) where m.user_id is null order by s.position, m.role`)).rows;
  const byCode = (code: string) => Object.fromEntries(levels.filter((r) => r.code === code).map((r) => [r.role, r.level]));
  expect(byCode('help')).toEqual({ admin: 5, agent_l1: 2, agent_l2: 3, care: 4, product: 3, sales: 1 });
  expect(byCode('clients')).toEqual({ admin: 5, agent_l1: 2, agent_l2: 4, care: 4, product: 3, sales: 1 });
  expect(byCode('internal')).toEqual({ admin: 5, agent_l1: 2, agent_l2: 4, care: 4, product: 1, sales: 1 });
  // Сервис отдаёт названия на трёх языках и уровень сотрудника.
  const admin = staffCtx(await staffWithRole('admin'));
  const listed = await listSpaces(admin);
  expect(listed.map((s) => [s.code, s.level, s.names.ru, s.names.uz, s.names.en])).toEqual([
    ['help', 5, 'Справка', "Ma'lumotnoma", 'Help'],
    ['clients', 5, 'Для клиентов', 'Mijozlar uchun', 'For clients'],
    ['internal', 5, 'Внутреннее', 'Ichki', 'Internal'],
  ]);
  expect(await myLevels(staffCtx(await staffWithRole('product')))).toEqual({ help: 3, clients: 3, internal: 1 });
});

test('kb_level: personal record replaces role level, no record gives 0, non-staff gets 0', async () => {
  const internal = await spaceId('internal');
  const l1 = await staffWithRole('agent_l1');
  const other = await staffWithRole('agent_l1');
  expect(await level(l1.actor, internal)).toBe(2);
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 0)`, [internal, l1.userId]);
  expect(await level(l1.actor, internal)).toBe(0);
  expect(await level(other.actor, internal)).toBe(2);
  // Записи роли нет: 0.
  await pools.root.query(`delete from hdk_space_members where space_id = $1 and role = 'agent_l1'`, [internal]);
  expect(await level(other.actor, internal)).toBe(0);
  // Личная запись выше роли тоже заменяет её.
  await pools.root.query(`update hdk_space_members set level = 4 where space_id = $1 and user_id = $2`, [internal, l1.userId]);
  expect(await level(l1.actor, internal)).toBe(4);
  // Администратор всегда 5; не сотрудник 0.
  expect(await level((await staffWithRole('admin')).actor, internal)).toBe(5);
  for (const actor of [SYSTEM, { type: 'client', userId: l1.userId, orgId: l1.userId, orgRole: 'client_admin' } as const]) expect(await level(actor, internal)).toBe(0);
});

test('section depth over three, parent in another space and a cycle are refused by the database', async () => {
  const admin = (await staffWithRole('admin')).actor;
  const clients = await spaceId('clients');
  const internal = await spaceId('internal');
  const a = await newSection(admin, clients);
  const b = await newSection(admin, clients, a);
  const c = await newSection(admin, clients, b);
  await expect(newSection(admin, clients, c)).rejects.toThrow(/трёх уровней/);
  await expect(newSection(admin, internal, a)).rejects.toThrow(/hdk_sections_f2/);
  // Перенос a внутрь c: цикл. Перенос d с вложенным под b: глубина 4.
  await expect(count(admin, `update hdk_sections set parent_id = $1 where section_id = $2`, [c, a])).rejects.toThrow(/него самого/);
  const d = await newSection(admin, clients);
  await newSection(admin, clients, d);
  await expect(count(admin, `update hdk_sections set parent_id = $1 where section_id = $2`, [b, d])).rejects.toThrow(/трёх уровней/);
  expect(await count(admin, `update hdk_sections set parent_id = $1 where section_id = $2`, [a, d])).toBe(1);
  await expect(count(admin, `update hdk_sections set space_id = $1 where section_id = $2`, [internal, a])).rejects.toThrow(/не меняются/);
});

test('manual order of sections is kept', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const first = await saveSection(admin, { code: 'clients', parentId: null, names: { ru: 'Заказы', uz: 'Buyurtmalar', en: 'Orders' } });
  const second = await saveSection(admin, { code: 'clients', parentId: null, names: { ru: 'Склад' } });
  const child = await saveSection(admin, { code: 'clients', parentId: first.sectionId, names: { ru: 'Возвраты' } });
  const order = async () => (await spaceDetail(admin, { code: 'clients' }))!.sections.map((s) => [s.names.ru, s.depth]);
  expect(await order()).toEqual([
    ['Заказы', 1],
    ['Возвраты', 2],
    ['Склад', 1],
  ]);
  await moveSection(admin, { sectionId: second.sectionId, direction: 'up' });
  expect(await order()).toEqual([
    ['Склад', 1],
    ['Заказы', 1],
    ['Возвраты', 2],
  ]);
  // Выше первого некуда: порядок тот же.
  await moveSection(admin, { sectionId: second.sectionId, direction: 'up' });
  expect((await order())[0]).toEqual(['Склад', 1]);
  await moveSection(admin, { sectionId: child.sectionId, parentId: second.sectionId });
  expect(await order()).toEqual([
    ['Склад', 1],
    ['Возвраты', 2],
    ['Заказы', 1],
  ]);
  const slugs = (await pools.root.query(`select locale, slug from hdk_section_translations where section_id = $1 order by locale`, [first.sectionId])).rows;
  expect(slugs).toEqual([
    { locale: 'en', slug: 'orders' },
    { locale: 'ru', slug: 'zakazy' },
    { locale: 'uz', slug: 'buyurtmalar' },
  ]);
});

test('staff with level 0 does not see the space, its sections and members', async () => {
  const internal = await spaceId('internal');
  const l1 = await staffWithRole('agent_l1');
  const admin = (await staffWithRole('admin')).actor;
  const section = await newSection(admin, internal);
  await asActor(pools.app, admin, (c) => c.query(`insert into hdk_section_translations (section_id, locale, name) values ($1, 'ru', 'Регламенты')`, [section]));
  expect(await count(l1.actor, `select 1 from hdk_spaces where space_id = $1`, [internal])).toBe(1);
  expect(await count(l1.actor, `select 1 from hdk_sections where space_id = $1`, [internal])).toBe(1);
  // Уровни пространства видит только управляющий.
  expect(await count(l1.actor, `select 1 from hdk_space_members`)).toBe(0);
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 0)`, [internal, l1.userId]);
  for (const sql of [
    `select 1 from hdk_spaces where space_id = $1`,
    `select 1 from hdk_space_translations where space_id = $1`,
    `select 1 from hdk_sections where space_id = $1`,
    `select 1 from hdk_section_translations t join hdk_sections s using (section_id) where s.space_id = $1`,
    `select 1 from hdk_space_members where space_id = $1`,
  ])
    expect(await count(l1.actor, sql, [internal]), sql).toBe(0);
  expect((await listSpaces(staffCtx(l1))).map((s) => s.code)).toEqual(['help', 'clients']);
  expect(await spaceDetail(staffCtx(l1), { code: 'internal' })).toBeNull();
  // Клиент видит Справку и Для клиентов, не видит Внутреннего; агент и запрос без актора ничего.
  const client = { type: 'client', userId: l1.userId, orgId: l1.userId, orgRole: 'client_user' } as const;
  expect((await asActor(pools.app, client, (c) => c.query(`select code from hdk_spaces order by position`))).rows.map((r) => r.code)).toEqual(['help', 'clients']);
  expect(await count(client, `select 1 from hdk_space_members`)).toBe(0);
  expect((await pools.app.query(`select 1 from hdk_spaces`)).rowCount).toBe(0);
});

test('level 5 edits sections, level 4 is refused', async () => {
  const clients = await spaceId('clients');
  const care = await staffWithRole('care');
  await expect(newSection(care.actor, clients)).rejects.toThrow(/row-level security/);
  await expect(saveSection(staffCtx(care), { code: 'clients', parentId: null, names: { ru: 'Склад' } })).rejects.toMatchObject({ code: 'forbidden' });
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 5)`, [clients, care.userId]);
  const made = await saveSection(staffCtx(care), { code: 'clients', parentId: null, names: { ru: 'Склад' } });
  expect(await count(care.actor, `update hdk_sections set position = 7 where section_id = $1`, [made.sectionId])).toBe(1);
  // В другом пространстве у care уровень 4: правка не проходит.
  const internalSection = await newSection((await staffWithRole('admin')).actor, await spaceId('internal'));
  expect(await count(care.actor, `update hdk_sections set position = 7 where section_id = $1`, [internalSection])).toBe(0);
  expect(await count(care.actor, `delete from hdk_sections where section_id = $1`, [internalSection])).toBe(0);
  await deleteSection(staffCtx(care), { sectionId: made.sectionId });
  expect((await pools.root.query(`select 1 from hdk_sections where section_id = $1`, [made.sectionId])).rowCount).toBe(0);
});

test('admin role record cannot be changed or deleted', async () => {
  const admin = await staffWithRole('admin');
  const help = await spaceId('help');
  for (const sql of [
    `update hdk_space_members set level = 0 where space_id = $1 and role = 'admin'`,
    `delete from hdk_space_members where space_id = $1 and role = 'admin'`,
  ])
    await expect(count(admin.actor, sql, [help]), sql).rejects.toThrow(/admin/);
  await expect(setRoleLevel(staffCtx(admin), { code: 'help', role: 'admin', level: 1 })).rejects.toMatchObject({ code: 'forbidden' });
  // Даже суперпользователь не ставит роли admin уровень ниже 5: защищает триггер.
  await expect(pools.root.query(`update hdk_space_members set level = 4 where space_id = $1 and role = 'admin'`, [help])).rejects.toThrow(/admin/);
  expect((await pools.root.query(`select level from hdk_space_members where space_id = $1 and role = 'admin'`, [help])).rows).toEqual([{ level: 5 }]);
});

test('narrowing max_audience below existing articles is refused', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  await pools.root.query(`insert into hdk_articles (audience, original_locale) values ('clients', 'ru'), ('clients', 'ru'), ('internal', 'ru')`);
  await expect(saveSpace(admin, { code: 'clients', names: { ru: 'Для клиентов' }, maxAudience: 'internal' })).rejects.toMatchObject({ code: 'conflict' });
  await expect(count(admin.actor as StaffActor, `update hdk_spaces set max_audience = 'internal' where code = 'clients'`)).rejects.toThrow(/2/);
  // Расширить можно; сузить пустое пространство тоже.
  await saveSpace(admin, { code: 'internal', names: { ru: 'Внутреннее' }, maxAudience: 'clients' });
  expect((await pools.root.query(`select max_audience from hdk_spaces where code = 'internal'`)).rows[0].max_audience).toBe('clients');
  expect((await pools.root.query(`select distinct space_max_audience from hdk_articles where audience = 'internal'`)).rows).toEqual([{ space_max_audience: 'clients' }]);
  await saveSpace(admin, { code: 'help', names: { ru: 'Справка' }, maxAudience: 'clients' });
  expect((await pools.root.query(`select max_audience from hdk_spaces where code = 'help'`)).rows[0].max_audience).toBe('clients');
});

test('every change writes an audit row in the same transaction', async () => {
  const admin = await staffWithRole('admin');
  const ctx = staffCtx(admin);
  const l1 = await staffWithRole('agent_l1');
  const created = await saveSpace(ctx, { code: 'partners', names: { ru: 'Партнёры', en: 'Partners' }, maxAudience: 'clients' });
  expect(created.created).toBe(true);
  // Новое пространство получает уровни ролей пространства по умолчанию с той же аудиторией ("Для клиентов", решение 0211).
  expect((await spaceDetail(ctx, { code: 'partners' }))!.roleLevels).toEqual({ admin: 5, agent_l1: 2, agent_l2: 4, care: 4, product: 3, sales: 1 });
  await saveSpace(ctx, { code: 'partners', names: { ru: 'Партнёры и дилеры' }, maxAudience: 'clients', approvalPolicy: { steps: 2, selfPublish: false } });
  await setRoleLevel(ctx, { code: 'partners', role: 'agent_l1', level: 1 });
  await setMemberLevel(ctx, { code: 'partners', userId: l1.userId, level: 3 });
  await setMemberLevel(ctx, { code: 'partners', userId: l1.userId, level: null });
  const section = await saveSection(ctx, { code: 'partners', parentId: null, names: { ru: 'Договоры' } });
  await saveSection(ctx, { code: 'partners', sectionId: section.sectionId, parentId: null, names: { ru: 'Договоры и акты' } });
  const second = await saveSection(ctx, { code: 'partners', parentId: null, names: { ru: 'Цены' } });
  await moveSection(ctx, { sectionId: second.sectionId, direction: 'up' });
  await deleteSection(ctx, { sectionId: second.sectionId });
  expect((await audit('kb.space_created')).map((r) => r.diff)).toEqual([{ code: 'partners', maxAudience: 'clients', kind: 'help' }]);
  expect((await audit('kb.space_updated')).map((r) => r.diff)).toEqual([{ code: 'partners', maxAudience: { from: 'clients', to: 'clients' } }]);
  // Правило из формы пространства пишется тем же действием и видом, что из формы правила (план HDK2, К26).
  expect((await audit('kb.policy_changed')).map((r) => r.diff)).toEqual([{ code: 'partners', from: { steps: 1, self_publish: true }, to: { steps: 2, self_publish: false } }]);
  expect((await audit('kb.level_changed')).map((r) => r.diff)).toEqual([{ code: 'partners', role: 'agent_l1', from: 2, to: 1 }]);
  expect((await audit('kb.member_changed')).map((r) => r.diff)).toEqual([
    { code: 'partners', userId: l1.userId, from: null, to: 3 },
    { code: 'partners', userId: l1.userId, from: 3, to: null },
  ]);
  expect((await audit('kb.section_saved')).map((r) => r.object_id)).toEqual([section.sectionId, section.sectionId, second.sectionId]);
  expect((await audit('kb.section_moved')).map((r) => r.object_id)).toEqual([second.sectionId]);
  expect((await audit('kb.section_deleted')).map((r) => r.object_id)).toEqual([second.sectionId]);
  for (const action of ['kb.space_created', 'kb.level_changed', 'kb.section_deleted']) expect((await audit(action))[0].actor_id).toBe(admin.userId);
  // Отказ базы откатывает и запись журнала: раздел четвёртого уровня не создан, строки журнала нет.
  const a = await saveSection(ctx, { code: 'partners', parentId: null, names: { ru: 'А' } });
  const b = await saveSection(ctx, { code: 'partners', parentId: a.sectionId, names: { ru: 'Б' } });
  const c = await saveSection(ctx, { code: 'partners', parentId: b.sectionId, names: { ru: 'В' } });
  const before = (await audit('kb.section_saved')).length;
  await expect(saveSection(ctx, { code: 'partners', parentId: c.sectionId, names: { ru: 'Г' } })).rejects.toMatchObject({ code: 'invalid_input' });
  expect((await audit('kb.section_saved')).length).toBe(before);
  // Раздел со вложенным не удаляется.
  await expect(deleteSection(ctx, { sectionId: a.sectionId })).rejects.toMatchObject({ code: 'conflict' });
});

test('level change without a fresh sign-in is refused', async () => {
  const fresh = staffCtx(await staffWithRole('admin'));
  const stale = { ...fresh, freshAuthAt: new Date(Date.now() - 901e3) };
  const l1 = await staffWithRole('agent_l1');
  for (const call of [
    (ctx: typeof fresh) => setRoleLevel(ctx, { code: 'internal', role: 'product', level: 0 }),
    (ctx: typeof fresh) => setMemberLevel(ctx, { code: 'internal', userId: l1.userId, level: 1 }),
    (ctx: typeof fresh) => saveSpace(ctx, { code: 'internal', names: { ru: 'Внутреннее' }, maxAudience: 'internal' }),
  ]) {
    await expect(call(stale)).rejects.toMatchObject({ code: 'stale_session' });
    await expect(call(fresh)).resolves.not.toThrow();
  }
  // Входные данные проверяет схема: уровень вне 0-5, неизвестная роль, лишнее поле.
  for (const input of [
    { code: 'internal', role: 'product', level: 6 },
    { code: 'internal', role: 'agent_bot', level: 1 },
    { code: 'internal', role: 'product', level: 1, orgId: l1.userId },
  ])
    await expect(setRoleLevel(fresh, input)).rejects.toMatchObject({ code: 'invalid_input' });
  // Не управляющий пространством уровни не меняет даже со свежим входом.
  await expect(setRoleLevel(staffCtx(await staffWithRole('care')), { code: 'internal', role: 'product', level: 1 })).rejects.toMatchObject({ code: 'forbidden' });
});

// Волна W15, строка A1.5 (долг K0 B6; решение 0224): смена max_audience пространства каскадом (hdk_articles_f5) меняет
// у его статей только повтор space_max_audience. Это не правка статьи: "обновлено" и автор последней правки остаются,
// иначе у всех статей пространства разом менялась бы дата и порядок выдачи агенту. Обычная правка метит строку, как раньше.
test('changing max_audience of a space does not rewrite modified_on and modified_by of its articles and copies', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const author = await staffWithRole('agent_l1');
  const article = (await asActor(pools.app, author.actor, (c) => c.query(`insert into hdk_articles (audience, original_locale) values ('internal', 'ru') returning article_id, number`))).rows[0];
  const doc = { version: 1, blocks: [{ type: 'paragraph', attrs: { id: 'stamp00001' }, content: [{ type: 'text', text: 'Текст' }] }] };
  const version = (
    await pools.root.query(`insert into hdk_article_versions (article_id, locale, number, title, doc, state) values ($1, 'ru', 1, 'Статья', $2, 'published') returning version_id`, [article.article_id, doc])
  ).rows[0].version_id;
  await pools.root.query(
    `insert into hdk_published (article_id, article_number, locale, version_id, audience, title, doc, body_text, slug, original_locale) values ($1, $2, 'ru', $3, 'internal', 'Статья', $4, 'Текст', 'statya', 'ru')`,
    [article.article_id, article.number, version, doc],
  );
  const stamps = async () => ({
    article: (await pools.root.query(`select modified_on::text as on, modified_by as by, space_max_audience as max from hdk_articles where article_id = $1`, [article.article_id])).rows[0],
    copy: (await pools.root.query(`select modified_on::text as on, modified_by as by from hdk_published where article_id = $1`, [article.article_id])).rows[0],
  });
  const before = await stamps();
  expect(before.article).toMatchObject({ by: author.userId, max: 'internal' });

  await saveSpace(admin, { code: 'internal', names: { ru: 'Внутреннее' }, maxAudience: 'clients' });

  const after = await stamps();
  // Каскад дошёл: повтор аудитории пространства новый, а отметки правки прежние.
  expect(after.article.max).toBe('clients');
  expect({ on: after.article.on, by: after.article.by }).toEqual({ on: before.article.on, by: before.article.by });
  expect(after.copy).toEqual(before.copy);
  // Правка самой статьи (модуль, аудитория, архив) метит строку, как раньше, даже вместе с каскадной колонкой.
  await asActor(pools.app, admin.actor, (c) => c.query(`update hdk_articles set staff_useful_count = staff_useful_count + 1 where article_id = $1`, [article.article_id]));
  const edited = await stamps();
  expect(edited.article.by).toBe(admin.actor.userId);
  expect(edited.article.on).not.toBe(before.article.on);
});

test('a section name that a sibling already has is refused; another parent or space may repeat it', async () => {
  // Долг K0 (решение 0193, пункт 9): дубль названия среди разделов одного родителя сервер не отклонял.
  const admin = staffCtx(await staffWithRole('admin'));
  const orders = await saveSection(admin, { code: 'clients', parentId: null, names: { ru: 'Заказы', uz: 'Buyurtmalar' } });
  const stock = await saveSection(admin, { code: 'clients', parentId: null, names: { ru: 'Склад' } });
  const before = (await audit('kb.section_saved')).length;
  // То же название, другой регистр и пробелы по краям: тот же раздел для читателя.
  await expect(saveSection(admin, { code: 'clients', parentId: null, names: { ru: 'Заказы' } })).rejects.toMatchObject({ code: 'conflict' });
  await expect(saveSection(admin, { code: 'clients', parentId: null, names: { ru: '  заказы ' } })).rejects.toMatchObject({ code: 'conflict' });
  // Совпадение на любом языке раздела.
  await expect(saveSection(admin, { code: 'clients', parentId: null, names: { ru: 'Покупки', uz: 'buyurtmalar' } })).rejects.toMatchObject({ code: 'conflict' });
  // Переименование в название соседа.
  await expect(saveSection(admin, { code: 'clients', sectionId: stock.sectionId, parentId: null, names: { ru: 'Заказы' } })).rejects.toMatchObject({ code: 'conflict' });
  expect((await audit('kb.section_saved')).length).toBe(before);
  expect((await pools.root.query(`select count(*)::int as n from hdk_sections where space_id = $1`, [await spaceId('clients')])).rows[0].n).toBe(2);
  // Своё название раздел сохраняет; под другим родителем и в другом пространстве название свободно.
  await saveSection(admin, { code: 'clients', sectionId: orders.sectionId, parentId: null, names: { ru: 'Заказы', uz: 'Buyurtmalar' } });
  const nested = await saveSection(admin, { code: 'clients', parentId: stock.sectionId, names: { ru: 'Заказы' } });
  await saveSection(admin, { code: 'internal', parentId: null, names: { ru: 'Заказы' } });
  // Перенос под родителя, где такое название уже есть: отказ, раздел остаётся на месте.
  const moves = (await audit('kb.section_moved')).length;
  await expect(moveSection(admin, { sectionId: nested.sectionId, parentId: null })).rejects.toMatchObject({ code: 'conflict' });
  await expect(saveSection(admin, { code: 'clients', sectionId: nested.sectionId, parentId: null, names: { ru: 'Заказы' } })).rejects.toMatchObject({ code: 'conflict' });
  expect((await pools.root.query(`select parent_id from hdk_sections where section_id = $1`, [nested.sectionId])).rows[0].parent_id).toBe(stock.sectionId);
  expect((await audit('kb.section_moved')).length).toBe(moves);
});

test('two tabs saving the same new section name at once create one section', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const results = await Promise.allSettled(Array.from({ length: 4 }, () => saveSection(admin, { code: 'clients', parentId: null, names: { ru: 'Возвраты' } })));
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  for (const r of results) if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 'conflict' });
  const rows = await pools.root.query(`select count(*)::int as n from hdk_section_translations t join hdk_sections s using (section_id) where s.space_id = $1 and t.name = 'Возвраты'`, [await spaceId('clients')]);
  expect(rows.rows[0].n).toBe(1);
});
