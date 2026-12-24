import { expect, test } from 'vitest';
import { listAllTemplates, listModuleOptions, listTemplates, readTemplate, renderTemplate, saveTemplate } from '@/modules/hdr/api';
import { staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Шаблоны ответов (FR-AG-06, 10.5; план M3, задача 10): по языкам портала, короткий код, ведёт администратор.

const GREET = { shortcut: 'greet', title: 'Приветствие', body: { ru: 'Здравствуйте! Спасибо за обращение.', uz: 'Assalomu alaykum! Murojaat uchun rahmat.' }, moduleId: null, isEnabled: true };

test('шаблон на языке обращения, без перевода русский с пометкой', async () => {
  const f = await seedTwoOrgs();
  await saveTemplate(staffCtx(f.adminStaff), GREET);
  const [template] = await listTemplates(staffCtx(f.l1), {});
  expect(template).toMatchObject({ shortcut: 'greet', title: 'Приветствие' });
  if (!template) throw new Error('шаблона нет');
  expect(renderTemplate(template, 'uz')).toEqual({ text: 'Assalomu alaykum! Murojaat uchun rahmat.', fallback: false });
  expect(renderTemplate(template, 'ru')).toEqual({ text: 'Здравствуйте! Спасибо за обращение.', fallback: false });
  expect(renderTemplate(template, 'en')).toEqual({ text: 'Здравствуйте! Спасибо за обращение.', fallback: true });
});

test('код уникален, недопустимые знаки отклоняются', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  await saveTemplate(admin, GREET);
  await expect(saveTemplate(admin, { ...GREET, title: 'Другое' })).rejects.toMatchObject({ code: 'shortcut_taken' });
  // Код приводится к строчным: "GREET" тот же код.
  await expect(saveTemplate(admin, { ...GREET, shortcut: 'GREET' })).rejects.toMatchObject({ code: 'shortcut_taken' });
  for (const shortcut of ['привет', 'a b', '-greet', '', 'x'.repeat(41), 'greet!'])
    await expect(saveTemplate(admin, { ...GREET, shortcut }), shortcut).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveTemplate(admin, { ...GREET, shortcut: 'no-ru', body: { uz: 'Faqat o‘zbekcha' } })).rejects.toMatchObject({ code: 'invalid_input' });
  // Правка существующего шаблона с тем же кодом и выключение.
  const [saved] = await listAllTemplates(admin);
  await saveTemplate(admin, { ...GREET, templateId: saved?.templateId, title: 'Приветствие клиента', isEnabled: false });
  expect((await listAllTemplates(admin)).map((t) => [t.shortcut, t.title, t.isEnabled])).toEqual([['greet', 'Приветствие клиента', false]]);
  expect(await listTemplates(staffCtx(f.l1), {})).toEqual([]);
});

test('неизвестная переменная отклоняется и названа вместе с полем языка; известная сохраняется', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  await expect(saveTemplate(admin, { ...GREET, body: { ru: 'Здравствуйте, {{client_name|коллега}}!', uz: 'Assalomu alaykum, {{ism}}!' } })).rejects.toMatchObject({ code: 'template_variable', fields: ['uz'], detail: '{{ism}}' });
  expect(await listAllTemplates(admin)).toEqual([]);
  await saveTemplate(admin, { ...GREET, body: { ru: 'Здравствуйте, {{client_name|коллега}}!' } });
  expect((await listAllTemplates(admin))[0]?.body.ru).toBe('Здравствуйте, {{client_name|коллега}}!');
});

test('вести шаблоны может только администратор, клиент не видит ни одного', async () => {
  const f = await seedTwoOrgs();
  await expect(saveTemplate(staffCtx(f.l1), GREET)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(saveTemplate(staffCtx(f.care), GREET)).rejects.toMatchObject({ code: 'forbidden' });
  await saveTemplate(staffCtx(f.adminStaff), GREET);
  const moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('stock', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await saveTemplate(staffCtx(f.adminStaff), { ...GREET, shortcut: 'stock-check', title: 'Проверка остатков', moduleId });
  // Для обращения модуля: шаблоны модуля и общие; без модуля только общие.
  expect((await listTemplates(staffCtx(f.care), { moduleId })).map((t) => t.shortcut)).toEqual(['greet', 'stock-check']);
  expect((await listTemplates(staffCtx(f.care), {})).map((t) => t.shortcut)).toEqual(['greet']);
  expect((await listTemplates(staffCtx(f.care), { q: 'остат', moduleId })).map((t) => t.shortcut)).toEqual(['stock-check']);
  expect(await asActor(pools.app, f.aUser.actor, (c) => c.query(`select count(*)::int as n from hdr_reply_templates`).then((r) => r.rows[0].n))).toBe(0);
  const audit = await pools.root.query(`select count(*)::int as n from hdc_audit_log where action = 'template.saved'`);
  expect(audit.rows[0].n).toBe(2);
});

// План HDR1, часть А (разбор hdr-improve, Б1, Б2, К1, К2).

const templateAudit = () =>
  pools.root.query(`select diff from hdc_audit_log where action = 'template.saved' order by created_on, audit_id`).then((r) => r.rows.map((row) => row.diff));

test('журнал шаблона: создание и правка с "было/стало" по изменённым полям, без изменений ни записи, ни правки строки', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  await saveTemplate(admin, GREET);
  const [saved] = await listAllTemplates(admin);
  if (!saved) throw new Error('шаблона нет');
  await saveTemplate(admin, { ...GREET, templateId: saved.templateId, title: 'Приветствие клиента', body: { ...GREET.body, en: 'Hello!' } });
  const before = (await pools.root.query(`select modified_on from hdr_reply_templates`)).rows[0].modified_on;
  await saveTemplate(admin, { ...GREET, templateId: saved.templateId, title: 'Приветствие клиента', body: { ...GREET.body, en: 'Hello!' } });
  expect((await pools.root.query(`select modified_on from hdr_reply_templates`)).rows[0].modified_on).toEqual(before);
  expect(await templateAudit()).toEqual([
    { created: true, shortcut: 'greet', moduleId: null, isEnabled: true },
    {
      created: false,
      shortcut: 'greet',
      moduleId: null,
      isEnabled: true,
      changed: {
        title: { from: 'Приветствие', to: 'Приветствие клиента' },
        body: { from: GREET.body, to: { ...GREET.body, en: 'Hello!' } },
      },
    },
  ]);
});

test('правка несуществующего шаблона: not_found; одновременное создание одного кода: shortcut_taken, а не ошибка базы', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  await expect(saveTemplate(admin, { ...GREET, templateId: '01930000-0000-7000-8000-000000000000' })).rejects.toMatchObject({ code: 'not_found' });
  const results = await Promise.allSettled([saveTemplate(admin, GREET), saveTemplate(admin, { ...GREET, title: 'Второе' }), saveTemplate(admin, { ...GREET, title: 'Третье' })]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  for (const r of results) if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 'shortcut_taken' });
});

test('модуль, скрытый загрузкой справочника, остаётся в выборе шаблона с пометкой', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('stock', '{"ru": "Склад", "uz": "Ombor"}') returning module_id`)).rows[0].module_id as string;
  const salesId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('sales', '{"ru": "Продажи"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`insert into hdr_product_modules (code, name, state) values ('old', '{"ru": "Старый"}', 'passive')`);
  await saveTemplate(admin, { ...GREET, moduleId });
  await pools.root.query(`update hdr_product_modules set state = 'passive' where module_id = $1`, [moduleId]);
  // Скрытый модуль шаблона виден с пометкой (название без перевода: русское), другой скрытый модуль не виден.
  const sales = { moduleId: salesId, code: 'sales', name: 'Продажи', passive: false };
  expect(await listModuleOptions(admin.actor, 'uz', [moduleId, null])).toEqual([sales, { moduleId, code: 'stock', name: 'Ombor', passive: true }]);
  expect(await listModuleOptions(admin.actor, 'uz', [])).toEqual([sales]);
});

test('шаблон для страницы правки читает только администратор, неизвестный: null (план HDR1, Е)', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  await saveTemplate(admin, GREET);
  const [saved] = await listAllTemplates(admin);
  if (!saved) throw new Error('шаблона нет');
  expect(await readTemplate(admin, saved.templateId)).toEqual(saved);
  expect(await readTemplate(admin, '01930000-0000-7000-8000-000000000000')).toBeNull();
  await expect(readTemplate(admin, 'не-идентификатор')).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(readTemplate(staffCtx(f.l1), saved.templateId)).rejects.toMatchObject({ code: 'forbidden' });
});
