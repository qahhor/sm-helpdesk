import { afterEach, beforeEach, expect, test } from 'vitest';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { addApiChangesToRelease, apiDocsPage, decideApiSpec, publishApiSpec, submitApiSpec, uploadApiSpec } from '@/modules/hdk/api/api-docs';
import { publicArticlePage } from '@/modules/hdk/api/public';
import { getReleaseDraft, saveReleaseDraft } from '@/modules/hdk/api/release-editor';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { publicSearchKb } from '@/modules/hdk/api/public';
import { setBotCheckForTests } from '@/security/bot-check';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type ApiFlow, apiFile as file, apiFlow, type ApiMethod as Method, API_V1 as V1 } from './helpers/api-docs';
import type { ReaderStaff } from './helpers/kb-reader';

// План HDK3, часть В: база вида "Документация API". Одна загрузка, одно согласование, одна публикация; каждый метод это
// статья с постоянным адресом, текст читателю только из hdk_published.

let staff: ReaderStaff;
let release: ApiFlow['release'];
let upload: ApiFlow['upload'];
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  ({ staff, release, upload } = await apiFlow());
  await pools.root.query('delete from hdc_rate_limits');
});
afterEach(() => {
  setJobQueueForTests(null);
  setBotCheckForTests(null);
});

type Copy = { number: number; title: string; slug: string; api_operation: string | null; audience: string; doc: string };
const copies = async () =>
  (await pools.root.query(`select p.article_number::int as number, p.title, p.slug, p.api_operation, p.audience, p.doc::text as doc from hdk_published p join hdk_spaces s using (space_id) where s.code = 'api' order by p.article_number`)).rows as Copy[];
const byOperation = async (operation: string) => (await copies()).find((row) => row.api_operation === operation);

test('загрузка, одно согласование и публикация: методы открыты посетителю, секрет из примера не сохранён', async () => {
  expect(await release('1.0', V1)).toMatchObject({ status: 'published' });
  const rows = await copies();
  expect(rows.map((row) => row.api_operation)).toEqual([null, 'GET /orders', 'GET /orders/{id}', 'POST /clients']);
  expect(rows.every((row) => row.audience === 'public')).toBe(true);
  const method = await byOperation('POST /clients');
  const page = await publicArticlePage({ ref: `${method!.number}-${method!.slug}`, locale: 'ru' });
  expect(page).toMatchObject({ kind: 'article', title: 'Создать клиента', operation: 'POST /clients' });
  expect(page?.kind === 'article' && page.crumbs.map((crumb) => crumb.name)).toEqual(['Клиенты']);
  // Дерево базы: группы и методы с пометкой метода, обзор без раздела.
  expect(page?.kind === 'article' && page.api).toMatchObject({ articles: [{ title: 'Smartup API' }], sections: [{ name: 'Заказы', articles: [{ operation: 'GET /orders' }, { operation: 'GET /orders/{id}' }] }, { name: 'Клиенты', articles: [{ operation: 'POST /clients' }] }] });
  const stored = (await pools.root.query(`select source::text as s from hdk_api_specs`)).rows[0].s as string;
  expect(stored + rows.map((row) => row.doc).join('')).not.toContain('sk-live-777');
  // Рецензенту одно уведомление на всю версию, а не по одному на метод.
  const notices = (await pools.root.query(`select count(*)::int as n from hdn_notifications where kind = 'kb_review_requested'`)).rows[0].n;
  expect(notices).toBe(2);
  await runIndexJob({ type: 'system', job: 'kb.index' }, { articleId: (await pools.root.query(`select article_id from hdk_published where api_operation = 'POST /clients'`)).rows[0].article_id });
  const found = await publicSearchKb({ text: 'Создать клиента', locale: 'ru', site: 'api' });
  expect(found.articles.map((hit) => hit.title)).toContain('Создать клиента');
});

test('вторая версия обновляет те же адреса, удалённый метод уходит в архив и перенаправляет, список изменений опубликован', async () => {
  await release('1.0', V1);
  const before = await copies();
  const articles = async () => (await pools.root.query(`select count(*)::int as n from hdk_articles a join hdk_spaces s using (space_id) where s.code = 'api'`)).rows[0].n as number;
  const count = await articles();
  expect(await upload('1.0', V1)).toEqual({ status: 'unchanged' });
  const V2: Method[] = [V1[0]!, { ...V1[2]!, required: ['note'] }, { path: '/orders/{number}/lines', summary: 'Строки заказа', tag: 'Заказы' }];
  await release('2.0', V2);
  const after = await copies();
  // Прежние статьи на месте, прибавились метод и "Что изменилось", удалённая осталась в архиве.
  expect(await articles()).toBe(count + 2);
  for (const operation of ['GET /orders', 'POST /clients']) expect(after.find((row) => row.api_operation === operation)!.number).toBe(before.find((row) => row.api_operation === operation)!.number);
  const removed = before.find((row) => row.api_operation === 'GET /orders/{id}')!;
  expect(after.some((row) => row.number === removed.number)).toBe(false);
  expect(await publicArticlePage({ ref: `${removed.number}-${removed.slug}`, locale: 'ru' })).toMatchObject({ kind: 'moved' });
  const changes = after.find((row) => row.title === 'Что изменилось в API')!;
  expect(changes.doc).toContain('Версия 2.0');
  expect(changes.doc).toContain('Несовместимо');
  // Неизменённый метод новой версии статьи не получил.
  const versions = (await pools.root.query(`select count(*)::int as n from hdk_article_versions v join hdk_api_methods m using (article_id) where m.operation = 'GET /orders'`)).rows[0].n;
  expect(versions).toBe(1);
  // Переименованный путь того же метода (operationId) сохраняет статью и адрес.
  const states = (await pools.root.query(`select status from hdk_api_specs order by created_on`)).rows.map((row) => row.status);
  expect(states).toEqual(['superseded', 'published']);
});

test('переименованный путь с тем же operationId остаётся той же статьёй', async () => {
  await release('1.0', [{ path: '/orders', summary: 'Заказы', id: 'orders' }]);
  const old = (await byOperation('GET /orders'))!.number;
  await release('2.0', [{ path: '/v2/orders', summary: 'Заказы', id: 'orders' }]);
  expect((await byOperation('GET /v2/orders'))!.number).toBe(old);
  expect(await byOperation('GET /orders')).toBeUndefined();
});

test('порядок методов и полей берётся из файла: база его не переставляет', async () => {
  const field = { type: 'string' };
  const bytes = new TextEncoder().encode(JSON.stringify({
    openapi: '3.0.3', info: { version: '1.0', title: 'API' }, servers: [{ url: 'https://api.example.test' }],
    paths: { '/warehouse/stock': { post: { summary: 'Остатки', requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { warehouse_code: field, id: field } } } } }, responses: {} } }, '/a': { get: { summary: 'Последний', responses: {} } } },
  }));
  const admin = staffCtx(staff.admin);
  expect(await uploadApiSpec(admin, { code: 'api', locale: 'ru', name: 'a.json', bytes })).toEqual({ status: 'ready' });
  await submitApiSpec(admin, { code: 'api', reviewerId: staff.tech.userId });
  await decideApiSpec(staffCtx(staff.tech), { code: 'api', decision: 'approve', nextReviewerId: staff.care.userId });
  await decideApiSpec(staffCtx(staff.care), { code: 'api', decision: 'approve', customerDataChecked: true });
  expect(await publishApiSpec(staffCtx(staff.care), { code: 'api', confirmFindings: true })).toMatchObject({ status: 'published' });
  const method = (await byOperation('POST /warehouse/stock'))!;
  expect(method.doc.indexOf('warehouse_code')).toBeLessThan(method.doc.indexOf('"id"', method.doc.indexOf('warehouse_code')));
  const page = await publicArticlePage({ ref: `${method.number}-${method.slug}`, locale: 'ru' });
  expect(page?.kind === 'article' && page.api?.articles.map((item) => item.operation)).toEqual([null, 'POST /warehouse/stock', 'GET /a']);
});

test('возврат на доработку одним замечанием, новая загрузка заменяет черновики', async () => {
  await upload('1.0', V1);
  await submitApiSpec(staffCtx(staff.admin), { code: 'api', reviewerId: staff.tech.userId });
  await expect(decideApiSpec(staffCtx(staff.tech), { code: 'api', decision: 'return' })).rejects.toMatchObject({ code: 'invalid_input' });
  await decideApiSpec(staffCtx(staff.tech), { code: 'api', decision: 'return', note: 'Опишите ошибки' });
  expect((await apiDocsPage(staffCtx(staff.admin), { code: 'api' }))!.draft).toMatchObject({ stage: 'draft', notes: ['Опишите ошибки'] });
  await upload('1.1', V1);
  const page = (await apiDocsPage(staffCtx(staff.admin), { code: 'api' }))!;
  expect(page.draft).toMatchObject({ version: '1.1', stage: 'draft', notes: [] });
  await submitApiSpec(staffCtx(staff.admin), { code: 'api', reviewerId: staff.tech.userId });
  await decideApiSpec(staffCtx(staff.tech), { code: 'api', decision: 'approve', nextReviewerId: staff.care.userId });
});

test('права и пределы: рецензент не загружает, автор не публикует своё, чужая база и неверный файл отклонены', async () => {
  await expect(uploadApiSpec(staffCtx(staff.tech), { code: 'api', locale: 'ru', ...file('1.0', V1) })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(uploadApiSpec(staffCtx(staff.admin), { code: 'help', locale: 'ru', ...file('1.0', V1) })).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await uploadApiSpec(staffCtx(staff.admin), { code: 'api', locale: 'ru', name: 'a.json', bytes: new TextEncoder().encode('{}') })).toEqual({ status: 'invalid', reason: 'file' });
  expect(await upload('1.0', [{ path: '/a/{x}', summary: 'А' }, { path: '/a/{y}', summary: 'Б' }])).toEqual({ status: 'invalid', reason: 'duplicate' });
  expect(await upload('1.0', Array.from({ length: 201 }, (_, i) => ({ path: `/m${i}`, summary: `М${i}` })))).toEqual({ status: 'invalid', reason: 'operations' });
  await upload('1.0', V1);
  // Без согласования открытая база не публикуется, черновики читателю не видны.
  expect(await publishApiSpec(staffCtx(staff.admin), { code: 'api', confirmFindings: true })).toMatchObject({ status: 'refused' });
  expect(await copies()).toEqual([]);
  expect(await apiDocsPage(staffCtx(staff.author), { code: 'api' })).toBeNull();
});

test('изменения версии ложатся пунктами в черновик релиза, несовместимое помечено', async () => {
  await release('1.0', V1);
  await release('2.0', [V1[0]!, V1[2]!]);
  const admin = staffCtx(staff.admin);
  const empty = { title: '', intro: '' };
  const draft = await saveReleaseDraft(admin, { version: '9.1', releasedAt: '2026-12-25', audience: 'public', moduleIds: [], translations: { ru: { title: 'Релиз', intro: '' }, uz: empty, en: empty }, items: [] });
  expect(await addApiChangesToRelease(admin, { code: 'api', releaseId: draft.releaseId })).toEqual({ added: 1 });
  const saved = await getReleaseDraft(admin, { releaseId: draft.releaseId });
  expect(saved.items[0]).toMatchObject({ kind: 'improved', articleNumber: null });
  expect(saved.items[0]!.texts.ru).toContain('Несовместимо');
  expect(saved.items[0]!.texts.uz).not.toBe('');
  // Повтор не удваивает пункты.
  expect(await addApiChangesToRelease(admin, { code: 'api', releaseId: draft.releaseId })).toEqual({ added: 0 });
});
