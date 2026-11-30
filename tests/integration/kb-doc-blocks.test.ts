import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { beforeEach, expect, test } from 'vitest';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { createDraftArticle, readPublishedSolution } from '@/modules/hdk/api/articles';
import { clientArticleLinks } from '@/modules/hdk/api/client';
import { saveSolutionDraft, solutionEditorState, staffArticleLinks } from '@/modules/hdk/api/editor';
import { presignSolutionFile } from '@/modules/hdk/api/files';
import { publishSolution } from '@/modules/hdk/api/publish';
import { createBlock, saveBlockDraft } from '@/modules/hdk/api/reusable';
import { saveTemplate } from '@/modules/hdk/api/templates';
import { DocView } from '@/ui/doc/DocView';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха K1, задача 1 (KB-36, KB-37, KB-59, K-T3, K-T5; план K1, решения 1-3 и 16; решение 0201): сервер держит тот же
// закрытый список блоков, что и редактор (одна схема Zod в doc-rules.ts и doc-schema.ts). Документ в обход редактора
// с вредным содержимым не сохраняется, ссылка на статью только на видимую автору, клиент не узнаёт заголовка
// внутренней статьи, на которую сослался сотрудник, и в копии hdk_published нет ничего, чего не пропустила бы схема.

let f: Fixture;
let moduleId: string;
let serial = 0;
const id = () => `kdb${String(++serial).padStart(9, '0')}`;
const p = (text: string, marks?: unknown[]) => ({ type: 'paragraph', attrs: { id: id() }, content: [{ type: 'text', text, ...(marks ? { marks } : {}) }] });
const doc = (...blocks: unknown[]) => ({ version: 1, blocks });
const link = (href: string) => p('ссылка', [{ type: 'link', attrs: { href } }]);
const FILE = '019ab8c0-0000-7000-8000-0000000000aa';
const image = (attrs: Record<string, unknown> = {}) => ({ type: 'image', attrs: { id: id(), fileId: FILE, alt: '', ...attrs } });

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Склад"}') returning module_id`, [`kdb-${Date.now()}-${Math.random()}`])).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
});

async function article(opts: { audience?: 'clients' | 'internal'; spaceCode?: string; title?: string; blocks?: unknown[] } = {}) {
  return createDraftArticle(staffCtx(f.l1), {
    summary: 'Ответ в одном предложении.',
    locale: 'ru',
    title: opts.title ?? `Остатки не сходятся, склад ${'АБВГДЕЖЗИК'[serial % 10]}`,
    audience: opts.audience ?? 'clients',
    moduleId,
    // Шаг нужен готовности к публикации (readiness этапа 1).
    doc: doc(...(opts.blocks ?? [p('Проверьте склад по умолчанию')]), { type: 'step', attrs: { id: id() }, content: [p('Откройте настройки склада')] }),
    ...(opts.spaceCode ? { spaceCode: opts.spaceCode } : {}),
  });
}

async function save(ctx: ReturnType<typeof staffCtx>, number: number, body: unknown) {
  const state = await solutionEditorState(ctx, { number });
  return saveSolutionDraft(ctx, { number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, title: 'Остатки не сходятся', doc: body });
}

async function publish(number: number) {
  const ctx = staffCtx(await staffWithRole('agent_l2'));
  const state = await solutionEditorState(ctx, { number });
  return publishSolution(ctx, { number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: true });
}

// Документы в обход редактора: то, во что превратились бы образцы tests/fixtures/paste/harmful/*.html, если бы
// вставку разбирала не схема редактора, а злоумышленник собрал JSON сам и отправил серверу.
const nested = (depth: number): unknown => ({
  type: 'bulletList',
  attrs: { id: id() },
  content: [{ type: 'listItem', content: depth > 1 ? [p('пункт'), nested(depth - 1)] : [p('пункт')] }],
});
const row = () => ({ type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 1, rowspan: 1 }, content: [p('x')] }] });
const crafted: [string, () => unknown][] = [
  ['javascript link', () => doc(link('javascript:alert(1)'))],
  ['data:text/html link', () => doc(link('data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=='))],
  ['vbscript link', () => doc(link('vbscript:msgbox(1)'))],
  ['link with credentials', () => doc(link('https://user:pass@smartup.uz/'))],
  ['link with backslash', () => doc(link('https://smartup.uz\\@evil.example/'))],
  ['protocol-relative link', () => doc(link('//evil.example/x'))],
  ['http link', () => doc(link('http://smartup.uz/'))],
  ['script node', () => doc({ type: 'script', attrs: { id: id() }, content: [{ type: 'text', text: 'alert(1)' }] })],
  ['iframe node', () => doc({ type: 'iframe', attrs: { id: id(), src: 'https://evil.example' } })],
  ['html field', () => doc({ ...p('x'), html: '<img src=x onerror=alert(1)>' })],
  ['style attribute', () => doc({ type: 'paragraph', attrs: { id: id(), style: 'background:url(javascript:alert(1))' } })],
  ['event handler attribute', () => doc(image({ onerror: 'alert(1)' }))],
  ['image with a foreign url', () => doc(image({ src: 'https://evil.example/pixel.png' }))],
  ['image with a data address instead of a file', () => doc(image({ fileId: 'data:image/svg+xml;base64,PHN2Zz4=' }))],
  ['image of a file the article does not own', () => doc(image())],
  ['svg node', () => doc({ type: 'svg', attrs: { id: id() }, content: [{ type: 'text', text: '<script>alert(1)</script>' }] })],
  ['unknown block', () => doc({ type: 'embed', attrs: { id: id(), src: 'https://evil.example' } })],
  ['video with a url', () => doc({ type: 'video', attrs: { id: id(), url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' } })],
  ['video from a site outside the list', () => doc({ type: 'video', attrs: { id: id(), provider: 'rutube', videoId: 'dQw4w9WgXcQ', title: '' } })],
  // Вредные видео при утверждённом перечне YouTube и Vimeo (решение 0220): адрес кадра в документ не попадает никак.
  ['video with an embed src', () => doc({ type: 'video', attrs: { id: id(), provider: 'youtube', videoId: 'dQw4w9WgXcQ', title: '', src: 'https://evil.example/frame' } })],
  ['video with a url as id', () => doc({ type: 'video', attrs: { id: id(), provider: 'vimeo', videoId: 'https://evil.example/76979871', title: '' } })],
  ['video id breaking the attribute', () => doc({ type: 'video', attrs: { id: id(), provider: 'youtube', videoId: 'x" onload="alert(1)', title: '' } })],
  ['video id with a path', () => doc({ type: 'video', attrs: { id: id(), provider: 'youtube', videoId: '../../evil', title: '' } })],
  ['video with a direction override in the title', () => doc({ type: 'video', attrs: { id: id(), provider: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'a\u202eb' } })],
  ['code with marks', () => doc({ type: 'codeBlock', attrs: { id: id() }, content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href: 'https://smartup.uz' } }] }] })],
  ['nested details', () => doc({ type: 'details', attrs: { id: id() }, content: [{ type: 'detailsSummary' }, { type: 'details', attrs: { id: id() }, content: [{ type: 'detailsSummary' }, p('x')] }] })],
  ['article link with a title', () => doc({ type: 'articleLink', attrs: { id: id(), articleNumber: 1, title: 'Чужой заголовок' } })],
  ['reusable block with a non-uuid id', () => doc({ type: 'reusableBlock', attrs: { id: id(), blockId: '../../etc/passwd' } })],
  ['table over 200 rows', () => doc({ type: 'table', attrs: { id: id() }, content: Array.from({ length: 201 }, row) })],
  ['lists deeper than three levels', () => doc(nested(4))],
  ['61 images', () => doc(...Array.from({ length: 61 }, () => image()))],
  ['text over 200 KB', () => doc(...Array.from({ length: 21 }, () => p('я'.repeat(5000))))],
  ['direction override', () => doc(p('abc‮dcba'))],
  ['NUL character', () => doc(p('a\u0000b'))],
  ['caption over 300 chars', () => doc(image({ caption: 'x'.repeat(301) }))],
];

test.each(crafted)('crafted document is refused by saveSolutionDraft: %s', async (_, build) => {
  const a = await article();
  await expect(save(staffCtx(f.l1), a.number, build())).rejects.toMatchObject({ code: 'invalid_input' });
  // Черновик прежний: в базу ничего не записано.
  const stored = (await pools.root.query(`select doc from hdk_article_versions where article_id = $1 and state = 'draft'`, [a.articleId])).rows[0].doc;
  expect(JSON.stringify(stored)).toContain('Проверьте склад по умолчанию');
});

test('new blocks are saved and the client copy keeps only what the schema allows', async () => {
  const target = await article({ title: 'Склад по умолчанию' });
  expect(await publish(target.number)).toMatchObject({ status: 'published' });
  const blocks = [
    p('Текст с <script>alert(1)</script> как текст'),
    { type: 'codeBlock', attrs: { id: id() }, content: [{ type: 'text', text: 'ORA-20001\n  at sale.post' }] },
    { type: 'details', attrs: { id: id() }, content: [{ type: 'detailsSummary', content: [{ type: 'text', text: 'Подробнее' }] }, p('Внутри')] },
    { type: 'articleLink', attrs: { id: id(), articleNumber: target.number } },
    // Видео с утверждённого сайта (решение 0220): в копии только код поставщика, идентификатор и название.
    { type: 'video', attrs: { id: id(), provider: 'vimeo', videoId: '76979871', title: 'Как провести документ' } },
  ];
  const a = await article({ blocks });
  expect(await publish(a.number)).toMatchObject({ status: 'published' });
  const read = await readPublishedSolution(await clientCtx(f.aUser), { number: a.number, locale: 'ru' });
  expect(read!.doc.blocks.map((block) => block.type)).toEqual(['paragraph', 'codeBlock', 'details', 'articleLink', 'video', 'step']);
  expect(read!.doc.blocks.find((block) => block.type === 'video')?.attrs).toEqual({ id: expect.any(String), provider: 'vimeo', videoId: '76979871', title: 'Как провести документ' });
  const copy = (await pools.root.query(`select doc, body_text from hdk_published where article_id = $1`, [a.articleId])).rows[0];
  expect(copy.body_text).toContain('ORA-20001');
  expect(copy.body_text).toContain('Подробнее');
  const html = renderToStaticMarkup(
    createElement(DocView, {
      doc: read!.doc,
      labels: { warning: 'Внимание', info: 'Совет', step: (n: number) => `Шаг ${n}`, articleUnavailable: 'Статья недоступна' },
      articleLinks: (n: number) => (n === target.number ? { title: 'Склад по умолчанию', href: '/ru/help/a/x' } : null),
    }),
  );
  expect(html).not.toMatch(/<script|<iframe|<img|on[a-z]+=|style=/);
  expect(html).toContain('&lt;script&gt;');
  // Страница статьи с кадром по нажатию: до нажатия кадра нет, адреса поставщика в разметке только ссылка на страницу.
  const articlePage = renderToStaticMarkup(
    createElement(DocView, { doc: read!.doc, labels: { warning: 'Внимание', info: 'Совет', step: (n: number) => `Шаг ${n}`, video: 'На сайте', videoPlay: 'Смотреть видео' }, videoFrames: true }),
  );
  expect(articlePage).toContain('Смотреть видео');
  expect(articlePage).not.toMatch(/<iframe|<img|<script|player\.vimeo/);
  expect(articlePage).toContain('href="https://vimeo.com/76979871"');
});

test('articleLink to an article in a space without access is refused', async () => {
  const internal = await article({ audience: 'internal', spaceCode: 'internal', title: 'Пароль сервисного режима' });
  const blind = await staffWithRole('agent_l1');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 0 from hdk_spaces where code = 'internal'`, [blind.userId]);
  const own = await createDraftArticle(staffCtx(blind), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Своя статья', audience: 'clients', moduleId, doc: doc(p('Текст')) });
  const linkTo = (number: number) => doc(p('Смотрите'), { type: 'articleLink', attrs: { id: id(), articleNumber: number } });
  await expect(save(staffCtx(blind), own.number, linkTo(internal.number))).rejects.toMatchObject({ code: 'invalid_input' });
  // Несуществующий номер тоже отклоняется: существование и недоступность неразличимы.
  await expect(save(staffCtx(blind), own.number, linkTo(999_999_999))).rejects.toMatchObject({ code: 'invalid_input' });
  // Видимая автору статья ставится.
  const visible = await article({ title: 'Открытая статья' });
  expect(await save(staffCtx(blind), own.number, linkTo(visible.number))).toMatchObject({ status: 'saved' });
});

test('client copy renders an internal articleLink as unavailable', async () => {
  const internal = await article({ audience: 'internal', spaceCode: 'internal', title: 'Пароль сервисного режима' });
  expect(await publish(internal.number)).toMatchObject({ status: 'published' });
  const open = await article({ title: 'Склад по умолчанию' });
  expect(await publish(open.number)).toMatchObject({ status: 'published' });
  const a = await article({
    blocks: [p('Смотрите также'), { type: 'articleLink', attrs: { id: id(), articleNumber: internal.number } }, { type: 'articleLink', attrs: { id: id(), articleNumber: open.number } }],
  });
  expect(await publish(a.number)).toMatchObject({ status: 'published' });
  const client = await clientCtx(f.aUser);
  const read = await readPublishedSolution(client, { number: a.number, locale: 'ru' });
  // В копии только номера: ни заголовка, ни адреса внутренней статьи.
  expect(JSON.stringify(read!.doc)).not.toContain('Пароль сервисного режима');
  const links = await clientArticleLinks(client, { numbers: [internal.number, open.number], locale: 'ru' });
  expect([...links.keys()]).toEqual([open.number]);
  expect(links.get(open.number)).toMatchObject({ title: 'Склад по умолчанию', href: expect.stringMatching(new RegExp(`^/ru/help/a/${open.number}-`)) });
  const html = renderToStaticMarkup(
    createElement(DocView, {
      doc: read!.doc,
      labels: { warning: 'Внимание', info: 'Совет', step: (n: number) => `Шаг ${n}`, articleUnavailable: 'Статья недоступна' },
      articleLinks: (n: number) => links.get(n) ?? null,
    }),
  );
  expect(html).toContain('Статья недоступна');
  expect(html).toContain('Склад по умолчанию');
  expect(html).not.toContain('Пароль сервисного режима');
  // Сотрудник видит обе статьи.
  expect([...(await staffArticleLinks(staffCtx(f.l1), { numbers: [internal.number, open.number], locale: 'ru' })).keys()].sort()).toEqual([internal.number, open.number].sort());
  // Вход без схемы: отказ.
  await expect(clientArticleLinks(client, { numbers: ['1'], locale: 'ru' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('image upload over 5 MB is refused (KB-59)', async () => {
  const a = await article();
  await expect(presignSolutionFile(staffCtx(f.l1), { number: a.number, fileName: 'big.png', mime: 'image/png', size: 5 * 1024 * 1024 + 1 })).rejects.toMatchObject({ code: 'file_too_large' });
  expect(await presignSolutionFile(staffCtx(f.l1), { number: a.number, fileName: 'ok.png', mime: 'image/png', size: 5 * 1024 * 1024 })).toMatchObject({ fileId: expect.any(String) });
});

test('article link to an invisible article is refused on create, in a reusable block and in a template', async () => {
  // Находка B6 второго прохода (решение 0218): одна проверка видимости ссылки на статью во всех точках сохранения
  // документа: создание статьи, черновик, повторно используемый блок, шаблон.
  const internal = await article({ audience: 'internal', spaceCode: 'internal', title: 'Пароль сервисного режима' });
  const blind = await staffWithRole('agent_l1');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 0 from hdk_spaces where code = 'internal'`, [blind.userId]);
  const linkTo = (number: number) => doc(p('Смотрите'), { type: 'articleLink', attrs: { id: id(), articleNumber: number } });
  await expect(createDraftArticle(staffCtx(blind), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Ссылка', audience: 'clients', moduleId, spaceCode: 'clients', doc: linkTo(internal.number) })).rejects.toMatchObject({
    code: 'invalid_input',
  });
  const { blockId } = await createBlock(staffCtx(blind), { spaceCode: 'clients', name: 'Блок со ссылкой', audience: 'clients', locale: 'ru' });
  await expect(saveBlockDraft(staffCtx(blind), { blockId, locale: 'ru', doc: linkTo(internal.number) })).rejects.toMatchObject({ code: 'invalid_input' });
  // Шаблон: управляющий "Для клиентов" без доступа к "Внутреннему".
  const manager = await staffWithRole('agent_l2');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, case code when 'internal' then 0 else 5 end from hdk_spaces where code in ('internal', 'clients')`, [
    manager.userId,
  ]);
  await expect(saveTemplate(staffCtx(manager), { type: 'solution', locale: 'ru', name: 'Со ссылкой', doc: linkTo(internal.number) })).rejects.toMatchObject({ code: 'invalid_input' });
  // Видимая статья ставится везде.
  const visible = await article({ title: 'Открытая статья' });
  await expect(createDraftArticle(staffCtx(blind), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Ссылка', audience: 'clients', moduleId, spaceCode: 'clients', doc: linkTo(visible.number) })).resolves.toMatchObject({
    number: expect.any(Number),
  });
  await expect(saveBlockDraft(staffCtx(blind), { blockId, locale: 'ru', doc: linkTo(visible.number) })).resolves.toMatchObject({ number: 1 });
});
