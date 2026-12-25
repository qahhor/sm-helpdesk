import { afterEach, beforeEach, expect, test } from 'vitest';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { clientSolutionPage } from '@/modules/hdk/api/client';
import { saveSolutionMeta } from '@/modules/hdk/api/editor';
import { publicArticlePage, publicRedirect, publicSection } from '@/modules/hdk/api/public';
import { archiveSolution, scheduleArchive } from '@/modules/hdk/api/publish';
import { clientHelpArticle, clientHelpHome, clientHelpSection } from '@/modules/hdk/api/reader';
import { ARTICLE_NUMBER_MAX } from '@/modules/hdk/pref';
import { staffCtx } from './helpers/auth';
import { asActor, clientA, pools } from './helpers/db';
import { approve, type Draft, editPublished, publish } from './helpers/kb-flow';
import { article, type ReaderStaff, readerStaff, section, SYSTEM, VISITOR } from './helpers/kb-reader';

// Веха K3, задача А2 (KB-42, K-T3, K-I14; решения 2, 3 и 4 плана K3): постоянный адрес с номером. Статья и раздел
// ищутся по номеру, slug сверяется: неверный и прежний адрес ведёт на действующий. Таблица hdk_redirects держит то,
// что по номеру не найти. Строку перенаправления читает система, цель читает актор запросившего: цель не видна,
// значит "не найдено" без заголовка.

const client = { actor: clientA };
let staff: ReaderStaff;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  staff = await readerStaff();
});
afterEach(() => setJobQueueForTests(null));

const redirects = () => pools.root.query(`select from_path, to_path, to_article_id, hits::int as hits from hdk_redirects order by from_path`).then((r) => r.rows);
const addRedirect = (fromPath: string, to: { articleId: string } | { path: string }) =>
  asActor(pools.app, SYSTEM, (c) =>
    c.query(`insert into hdk_redirects (from_path, to_article_id, to_path) values ($1, $2, $3)`, [fromPath, 'articleId' in to ? to.articleId : null, 'path' in to ? to.path : null]),
  );

/** Архив статьи с заменой (KB-24): замену ставит публикующий, архив сразу. */
async function archiveWith(d: Draft, replacement: Draft | null) {
  if (replacement) await scheduleArchive(staffCtx(staff.care), { number: d.number, archiveAt: null, replacedBy: replacement.number });
  await archiveSolution(staffCtx(staff.care), { number: d.number });
}

test('wrong slug moves to the current address', async () => {
  const d = await article(staff, { title: 'Как открыть отчёт' });
  const address = `/ru/kb/a/${d.number}-kak-otkryt-otchyot`;
  expect(await publicArticlePage({ ref: `${d.number}-kak-otkryt-otchyot`, locale: 'ru' })).toMatchObject({ kind: 'article', number: d.number, slug: 'kak-otkryt-otchyot' });
  // Неверный slug и адрес без slug: перенаправление на действующий адрес, текста статьи в ответе нет.
  for (const ref of [`${d.number}-drugoe`, String(d.number)]) expect(await publicArticlePage({ ref, locale: 'ru' }), ref).toEqual({ kind: 'moved', to: address });
  // Страница другого языка без своей копии: адрес с языком страницы и slug показанной копии.
  expect(await publicArticlePage({ ref: `${d.number}-x`, locale: 'uz' })).toEqual({ kind: 'moved', to: `/uz/kb/a/${d.number}-kak-otkryt-otchyot` });
  expect(await publicArticlePage({ ref: `${d.number}-kak-otkryt-otchyot`, locale: 'uz' })).toMatchObject({ kind: 'article', locale: 'ru', isFallback: true });
  // Кабинет: то же правило с адресом кабинета; клиентская статья там есть, в открытой зоне её нет.
  const cli = await article(staff, { title: 'Сверка банка', audience: 'clients' });
  expect(await clientHelpArticle(client, { ref: String(cli.number), locale: 'ru' })).toEqual({ kind: 'moved', to: `/ru/help/a/${cli.number}-sverka-banka` });
  expect(await clientHelpArticle(client, { ref: `${cli.number}-sverka-banka`, locale: 'ru' })).toMatchObject({ kind: 'article', audience: 'clients', title: 'Сверка банка' });
  expect(await publicArticlePage({ ref: `${cli.number}-sverka-banka`, locale: 'ru' })).toBeNull();
  expect(await publicArticlePage({ ref: String(cli.number), locale: 'ru' })).toBeNull();
});

test('old slug after a title change moves to the new one', async () => {
  const d = await article(staff, { title: 'Как открыть отчёт' });
  const v2 = await editPublished(staff.author, d, 'Отчёт по остаткам');
  await approve(staff.author, d, v2, { first: staff.tech, final: staff.care });
  expect(await publish(staff.care, d, v2)).toMatchObject({ status: 'published' });
  expect(await publicArticlePage({ ref: `${d.number}-kak-otkryt-otchyot`, locale: 'ru' })).toEqual({ kind: 'moved', to: `/ru/kb/a/${d.number}-otchyot-po-ostatkam` });
  expect(await publicArticlePage({ ref: `${d.number}-otchyot-po-ostatkam`, locale: 'ru' })).toMatchObject({ kind: 'article', title: 'Отчёт по остаткам' });
  // Строка перенаправления для этого не нужна: статья найдена по номеру.
  expect(await redirects()).toEqual([]);
});

test('article moved to another section keeps its address', async () => {
  const from = await section(staff, 'help', { ru: 'Склад' });
  const to = await section(staff, 'help', { ru: 'Касса' });
  const d = await article(staff, { title: 'Как открыть отчёт', sectionId: from.sectionId });
  const ref = `${d.number}-kak-otkryt-otchyot`;
  expect((await publicArticlePage({ ref, locale: 'ru' })) as unknown).toMatchObject({ kind: 'article', crumbs: [{ name: 'Склад' }] });
  await saveSolutionMeta(staffCtx(staff.care), { number: d.number, moduleId: staff.moduleId, audience: 'public', spaceCode: 'help', sectionId: to.sectionId });
  expect((await publicArticlePage({ ref, locale: 'ru' })) as unknown).toMatchObject({ kind: 'article', slug: 'kak-otkryt-otchyot', crumbs: [{ name: 'Касса' }] });
  expect(await redirects()).toEqual([]);
});

test('renamed section keeps its old address through hdk_redirects', async () => {
  const s = await section(staff, 'help', { ru: 'Склад', uz: 'Ombor' });
  await article(staff, { title: 'Как открыть отчёт', sectionId: s.sectionId });
  expect(await publicSection({ ref: `${s.number}-sklad`, locale: 'ru' })).toMatchObject({ kind: 'section', name: 'Склад', slug: 'sklad' });
  expect(await redirects()).toEqual([]);
  await section(staff, 'help', { ru: 'Склад и остатки' }, null, s.sectionId);
  // Триггер записал прежний адрес: цель это раздел по номеру, действующий slug подставляется при чтении.
  expect(await redirects()).toEqual([{ from_path: `/kb/s/${s.number}-sklad`, to_path: `/kb/s/${s.number}`, to_article_id: null, hits: 0 }]);
  const current = `/ru/kb/s/${s.number}-sklad-i-ostatki`;
  expect(await publicRedirect({ path: `/ru/kb/s/${s.number}-sklad` })).toBe(current);
  expect((await redirects())[0]).toMatchObject({ hits: 1 });
  // Страница раздела находит его по номеру и ведёт на действующий адрес; адрес без slug тоже.
  for (const ref of [`${s.number}-sklad`, String(s.number)]) expect(await publicSection({ ref, locale: 'ru' }), ref).toEqual({ kind: 'moved', to: current });
  expect(await publicSection({ ref: `${s.number}-sklad-i-ostatki`, locale: 'ru' })).toMatchObject({ kind: 'section', name: 'Склад и остатки' });
  // Узбекское название не менялось: его адрес прежний, строки для него нет.
  expect(await publicSection({ ref: `${s.number}-ombor`, locale: 'uz' })).toMatchObject({ kind: 'section', name: 'Ombor' });
  // Второе переименование: оба прежних адреса ведут на действующий, цепочки нет.
  await section(staff, 'help', { ru: 'Остатки' }, null, s.sectionId);
  for (const old of ['sklad', 'sklad-i-ostatki']) expect(await publicRedirect({ path: `/ru/kb/s/${s.number}-${old}` }), old).toBe(`/ru/kb/s/${s.number}-ostatki`);
  // Название вернули: строка действующего адреса снята, петли нет.
  await section(staff, 'help', { ru: 'Склад' }, null, s.sectionId);
  expect((await redirects()).map((r) => r.from_path)).toEqual([`/kb/s/${s.number}-ostatki`, `/kb/s/${s.number}-sklad-i-ostatki`]);
  expect(await publicRedirect({ path: `/ru/kb/s/${s.number}-sklad` })).toBeNull();
  // Кабинет: раздел по номеру с адресом кабинета.
  expect(await clientHelpSection(client, { ref: `${s.number}-ostatki`, locale: 'ru' })).toEqual({ kind: 'moved', to: `/ru/help/s/${s.number}-sklad` });
  expect(await clientHelpSection(client, { ref: `${s.number}-sklad`, locale: 'ru' })).toMatchObject({ kind: 'section', name: 'Склад' });
  expect((await clientHelpHome(client, { locale: 'ru' })).spaces.map((space) => space.code)).toEqual(['help', 'clients']);
});

test('K-I14: redirect to an internal or client article answers null for a visitor and never returns the title', async () => {
  const pub = await article(staff, { title: 'Как открыть отчёт' });
  const cli = await article(staff, { title: 'Тайная сверка банка', audience: 'clients' });
  const int = await article(staff, { title: 'Тайная памятка линии', audience: 'internal' });
  const fragment = await article(staff, { title: 'Тайный фрагмент', audience: 'clients', type: 'ai_fragment' });
  await addRedirect('/kb/old/report', { articleId: pub.articleId });
  await addRedirect('/kb/old/bank', { articleId: cli.articleId });
  await addRedirect('/kb/old/memo', { articleId: int.articleId });
  await addRedirect('/kb/old/fragment', { articleId: fragment.articleId });
  // Цель по адресу статьи: внутренний путь на статью, которой посетителю нет.
  await addRedirect('/kb/old/bank-by-path', { path: `/kb/a/${cli.number}` });
  await addRedirect('/kb/old/memo-by-path', { path: `/kb/a/${int.number}` });
  await addRedirect('/kb/old/report-by-path', { path: `/kb/a/${pub.number}` });

  expect(await publicRedirect({ path: '/ru/kb/old/report' })).toBe(`/ru/kb/a/${pub.number}-kak-otkryt-otchyot`);
  expect(await publicRedirect({ path: '/uz/kb/old/report-by-path' })).toBe(`/uz/kb/a/${pub.number}-kak-otkryt-otchyot`);
  for (const path of ['/ru/kb/old/bank', '/ru/kb/old/memo', '/ru/kb/old/fragment', '/ru/kb/old/bank-by-path', '/ru/kb/old/memo-by-path', '/ru/kb/old/none']) {
    const answer = await publicRedirect({ path });
    expect(answer, path).toBeNull();
    // Ни заголовка, ни адреса из заголовка в ответе нет.
    expect(JSON.stringify(answer)).not.toMatch(/tayn|Тайн/i);
  }
  // Строку перенаправления не читает ни посетитель, ни клиент, ни сотрудник. Администратор портала читает и пишет с
  // решения 0676 (согласие владельца 25.12.2026), его права держит isolation/redirects-admin.test.ts.
  for (const actor of [VISITOR, clientA, staff.care.actor, staff.publisher.actor])
    await expect(asActor(pools.app, actor, (c) => c.query(`select 1 from hdk_redirects`)).then((r) => r.rows)).resolves.toEqual([]);
  // И не пишет: вставка только от системы и администратора.
  for (const actor of [VISITOR, clientA, staff.care.actor, staff.publisher.actor])
    await expect(asActor(pools.app, actor, (c) => c.query(`insert into hdk_redirects (from_path, to_path) values ('/kb/x', '/kb')`))).rejects.toMatchObject({ code: '42501' });
});

test('archived public article with a visible replacement moves, without one answers null', async () => {
  const replacement = await article(staff, { title: 'Новый отчёт' });
  const old = await article(staff, { title: 'Старый отчёт' });
  const gone = await article(staff, { title: 'Снятая статья' });
  const toClient = await article(staff, { title: 'Заменена клиентской' });
  const cli = await article(staff, { title: 'Тайная сверка банка', audience: 'clients' });
  await archiveWith(old, replacement);
  await archiveWith(gone, null);
  await archiveWith(toClient, cli);

  expect(await publicArticlePage({ ref: `${old.number}-staryy-otchyot`, locale: 'ru' })).toEqual({ kind: 'moved', to: `/ru/kb/a/${replacement.number}-novyy-otchyot` });
  expect(await publicArticlePage({ ref: String(old.number), locale: 'uz' })).toEqual({ kind: 'moved', to: `/uz/kb/a/${replacement.number}-novyy-otchyot` });
  // Без замены и с заменой, которой посетитель не видит: "не найдено", как у несуществующего номера.
  expect(await publicArticlePage({ ref: String(gone.number), locale: 'ru' })).toBeNull();
  expect(await publicArticlePage({ ref: String(toClient.number), locale: 'ru' })).toBeNull();
  // Замена сама ушла в архив: цепочки нет.
  await archiveWith(replacement, null);
  expect(await publicArticlePage({ ref: String(old.number), locale: 'ru' })).toBeNull();

  // Кабинет: страница "больше не действует" со ссылкой на замену, если она видна клиенту.
  expect(await clientHelpArticle(client, { ref: String(toClient.number), locale: 'ru' })).toEqual({
    kind: 'archived',
    number: toClient.number,
    replacement: { title: 'Тайная сверка банка', href: `/ru/help/a/${cli.number}-taynaya-sverka-banka` },
  });
  expect(await clientHelpArticle(client, { ref: String(gone.number), locale: 'ru' })).toEqual({ kind: 'archived', number: gone.number, replacement: null });
  // Страница этапа 1: архивная публичная статья в кабинете теперь "больше не действует", а не "не найдено".
  expect(await clientSolutionPage(client, { ref: String(gone.number), locale: 'ru' })).toEqual({ kind: 'archived', number: gone.number });
});

test('archived internal article with a public replacement answers null', async () => {
  const replacement = await article(staff, { title: 'Новый отчёт' });
  const int = await article(staff, { title: 'Памятка линии', audience: 'internal' });
  const cli = await article(staff, { title: 'Сверка банка', audience: 'clients' });
  await archiveWith(int, replacement);
  await archiveWith(cli, replacement);
  // Посетитель: номер внутренней и клиентской статьи не выдаёт себя перенаправлением.
  expect(await publicArticlePage({ ref: String(int.number), locale: 'ru' })).toBeNull();
  expect(await publicArticlePage({ ref: String(cli.number), locale: 'ru' })).toBeNull();
  // Клиент: архивная клиентская со ссылкой на замену, внутренняя не существует.
  expect(await clientHelpArticle(client, { ref: String(cli.number), locale: 'ru' })).toMatchObject({ kind: 'archived', replacement: { title: 'Новый отчёт', href: `/ru/help/a/${replacement.number}-novyy-otchyot` } });
  expect(await clientHelpArticle(client, { ref: String(int.number), locale: 'ru' })).toBeNull();
  // Черновик без публикации в архиве: не существует и в кабинете.
  const draft = await article(staff, { title: 'Черновик', audience: 'clients', publish: false });
  await pools.root.query(`update hdk_articles set status = 'archived', archived_on = now() where article_id = $1`, [draft.articleId]);
  expect(await clientHelpArticle(client, { ref: String(draft.number), locale: 'ru' })).toBeNull();
});

test('to_path outside the portal is rejected by the database', async () => {
  const insert = (fromPath: string, toPath: string | null, articleId: string | null = null) =>
    pools.root.query(`insert into hdk_redirects (from_path, to_path, to_article_id) values ($1, $2, $3)`, [fromPath, toPath, articleId]);
  for (const toPath of ['https://evil.example/kb', '//evil.example/kb', '/\\evil.example', '/agent', '/ru/kb', '/kb/../agent', '/kb//x', '/kb/x/', '/kb/a?next=//evil.example', '/kb/a#x', '/KB/x', '/kb/a b', '/kb/%2e%2e/agent', ''])
    await expect(insert('/kb/old/x', toPath), toPath).rejects.toMatchObject({ code: '23514' });
  for (const fromPath of ['/agent/x', 'kb/x', '/kb', '/kb/', '/kb/../x', '/kb//x', 'https://evil.example/kb/x', `/kb/${'a'.repeat(300)}`])
    await expect(insert(fromPath, '/kb'), fromPath).rejects.toMatchObject({ code: '23514' });
  // Цель ровно одна: статья или путь; путь сам на себя не ведёт.
  const d = await article(staff, { title: 'Как открыть отчёт' });
  await expect(insert('/kb/old/x', null)).rejects.toMatchObject({ code: '23514' });
  await expect(insert('/kb/old/x', '/kb/a/1', d.articleId)).rejects.toMatchObject({ code: '23514' });
  await expect(insert('/kb/old/x', '/kb/old/x')).rejects.toMatchObject({ code: '23514' });
  await insert('/kb/old/x', '/kb');
  await expect(insert('/kb/old/x', '/kb/a/1')).rejects.toMatchObject({ code: '23505' });
  // Счётчик пишет только система и только его: цель строки приложение не меняет.
  await expect(asActor(pools.app, SYSTEM, (c) => c.query(`update hdk_redirects set to_path = '/kb/a/2' where from_path = '/kb/old/x'`))).rejects.toMatchObject({ code: '42501' });
  expect(await publicRedirect({ path: '/en/kb/old/x' })).toBe('/en/kb');
});

test('number above ARTICLE_NUMBER_MAX and an encoded slash answer null', async () => {
  const d = await article(staff, { title: 'Как открыть отчёт' });
  const s = await section(staff, 'help', { ru: 'Склад' });
  const bad = [
    String(ARTICLE_NUMBER_MAX + 1),
    `${ARTICLE_NUMBER_MAX + 1}-kak-otkryt-otchyot`,
    '0',
    `0${d.number}`,
    `${d.number}%2Fkak`,
    `${d.number}/kak`,
    `${d.number}%`,
    `${d.number}-Kak`,
    `${d.number}-kak-otkryt-otchyot.md`,
    `${d.number}-`,
    `${d.number}--kak`,
    `${d.number}\n`,
    `-${d.number}`,
    `${d.number}e1`,
    '',
    'abc',
    'x'.repeat(500),
  ];
  for (const ref of bad) {
    expect(await publicArticlePage({ ref, locale: 'ru' }), `статья ${JSON.stringify(ref)}`).toBeNull();
    expect(await publicSection({ ref: ref.replace(String(d.number), String(s.number)), locale: 'ru' }), `раздел ${JSON.stringify(ref)}`).toBeNull();
    expect(await clientHelpArticle(client, { ref, locale: 'ru' }), `кабинет ${JSON.stringify(ref)}`).toBeNull();
  }
  // Номера нет: null. Статья с номером раздела и раздел с номером статьи не путаются.
  expect(await publicArticlePage({ ref: '999999', locale: 'ru' })).toBeNull();
  expect(await publicSection({ ref: '999999', locale: 'ru' })).toBeNull();
  // Язык не из перечня: null, а не ошибка.
  expect(await publicArticlePage({ ref: String(d.number), locale: 'de' as never })).toBeNull();
  // Перенаправление: путь без языка, вне справки, с кодированной чертой, с двойной чертой, со строкой запроса.
  await addRedirect('/kb/old/x', { path: '/kb' });
  for (const path of ['/kb/old/x', '/de/kb/old/x', '/ru/help/old/x', '/ru/kb/old%2Fx', '/ru//kb/old/x', '/ru/kb/old/x?a=1', '/ru/kb/old/x/', '//evil.example/kb/old/x', `/ru/kb/${'a'.repeat(400)}`, ''])
    expect(await publicRedirect({ path }), path).toBeNull();
  expect(await publicRedirect({ path: '/ru/kb/old/x' })).toBe('/ru/kb');
});
