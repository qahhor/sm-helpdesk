import { afterEach, beforeEach, expect, test } from 'vitest';
import { createStubScanner } from '@/modules/hdc/antivirus/stub';
import { MemoryJobQueue, MemoryStorage, setJobQueueForTests, setScannerForTests, setStorageForTests } from '@/modules/hdc/testing';
import { clientArticleLinks, clientSolutionFileResponse } from '@/modules/hdk/api/client';
import { publicArticleFileResponse, publicArticleLinks, publicArticlePage } from '@/modules/hdk/api/public';
import { archiveSolution } from '@/modules/hdk/api/publish';
import type { ClientContext } from '@/modules/hdu/api/orgs';
import { staffCtx } from './helpers/auth';
import { clientA, pools } from './helpers/db';
import { article, docWith, type ReaderStaff, readerStaff, republish, uploadImage } from './helpers/kb-reader';

// Веха K3, задача А3 (K-T3, K-I11; решение 7 плана K3): вложенное. Изображение отдаётся по адресу статьи, только если
// оно упомянуто в file_ids копии, видимой запросившему; ссылка-блок получает заголовок и адрес только у статьи, копия
// которой ему видна. Закрытое по открытому адресу неотличимо от несуществующего.

const client = { actor: clientA } as ClientContext;
let staff: ReaderStaff;
let storage: MemoryStorage;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  storage = new MemoryStorage();
  setStorageForTests(storage);
  setScannerForTests(createStubScanner());
  staff = await readerStaff();
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
});
afterEach(() => {
  setStorageForTests(null);
  setScannerForTests(null);
  setJobQueueForTests(null);
});

const status = (ref: string | number, fileId: string) => publicArticleFileResponse({ ref: String(ref), fileId }).then((response) => response.status);

test('K-I11: image of an internal article is not found without sign-in', async () => {
  const open = await uploadImage(staff, storage);
  const secret = await uploadImage(staff, storage);
  const pub = await article(staff, { title: 'Как открыть отчёт', doc: docWith({ images: [{ fileId: open.mediaId }] }) });
  const int = await article(staff, { title: 'Памятка линии', audience: 'internal', doc: docWith({ images: [{ fileId: secret.mediaId }] }) });

  const ok = await publicArticleFileResponse({ ref: `${pub.number}-kak-otkryt-otchyot`, fileId: open.mediaId });
  expect(ok.status).toBe(200);
  expect(ok.headers.get('content-type')).toBe('image/png');
  expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
  expect(new Uint8Array(await ok.arrayBuffer())).toEqual(open.bytes);
  // Адрес без slug и с любым slug: файл ищется по номеру статьи; идентификатор заглавными буквами тот же.
  expect(await status(pub.number, open.mediaId)).toBe(200);
  expect(await status(`${pub.number}-drugoe`, open.mediaId.toUpperCase())).toBe(200);
  // Изображение внутренней статьи: ни по её адресу, ни по адресу публичной.
  expect(await status(int.number, secret.mediaId)).toBe(404);
  expect(await status(pub.number, secret.mediaId)).toBe(404);
  // Неверный адрес, неверный идентификатор, чужой номер: тот же 404.
  for (const [ref, fileId] of [
    ['999999', open.mediaId],
    [`${pub.number}%2F`, open.mediaId],
    ['0', open.mediaId],
    [String(pub.number), 'not-a-file'],
    [String(pub.number), '019ac000-0000-7000-8000-00000000ffff'],
    [String(int.number), open.mediaId],
  ] as const)
    expect(await status(ref, fileId), `${ref} ${fileId}`).toBe(404);
  // Ответы "не найдено" одинаковы: тело не выдаёт, есть ли статья.
  const [hidden, missing] = await Promise.all([publicArticleFileResponse({ ref: String(int.number), fileId: secret.mediaId }), publicArticleFileResponse({ ref: '999999', fileId: secret.mediaId })]);
  expect(await hidden.text()).toBe(await missing.text());
});

test('image of a client article is not found by the public address', async () => {
  const shot = await uploadImage(staff, storage);
  const cli = await article(staff, { title: 'Сверка банка', audience: 'clients', doc: docWith({ images: [{ fileId: shot.mediaId }] }) });
  expect(await status(`${cli.number}-sverka-banka`, shot.mediaId)).toBe(404);
  expect(await status(cli.number, shot.mediaId)).toBe(404);
  // Клиент в кабинете тот же файл получает.
  expect((await clientSolutionFileResponse(client, { ref: String(cli.number), fileId: shot.mediaId })).status).toBe(200);
  // Изображение фрагмента для AI: копия клиенту видна, но вид скрыт от читателя (решение 0229, пункт 3).
  const part = await uploadImage(staff, storage);
  const fragment = await article(staff, { title: 'Фрагмент', audience: 'clients', type: 'ai_fragment', doc: docWith({ images: [{ fileId: part.mediaId }] }) });
  expect(await status(fragment.number, part.mediaId)).toBe(404);
});

test('replaced image is served only while a visible copy mentions it', async () => {
  const first = await uploadImage(staff, storage);
  const second = await uploadImage(staff, storage);
  const pub = await article(staff, { title: 'Как открыть отчёт', doc: docWith({ images: [{ fileId: first.mediaId }] }) });
  expect(await status(pub.number, first.mediaId)).toBe(200);
  // Изображение черновика следующей версии ещё не отдаётся.
  expect(await status(pub.number, second.mediaId)).toBe(404);
  await republish(staff, pub, 'Как открыть отчёт', docWith({ images: [{ fileId: second.mediaId }] }));
  expect(await status(pub.number, first.mediaId)).toBe(404);
  expect(await status(pub.number, second.mediaId)).toBe(200);
  // Статья снята в архив: копии нет, файла по её адресу нет.
  await archiveSolution(staffCtx(staff.care), { number: pub.number });
  expect(await status(pub.number, second.mediaId)).toBe(404);
});

test('link block to a hidden article renders unavailable without its title', async () => {
  const target = await article(staff, { title: 'Открытая цель' });
  const cli = await article(staff, { title: 'Тайная клиентская цель', audience: 'clients' });
  const int = await article(staff, { title: 'Тайная внутренняя цель', audience: 'internal' });
  const fragment = await article(staff, { title: 'Тайный фрагмент', audience: 'clients', type: 'ai_fragment' });
  const gone = await article(staff, { title: 'Тайная архивная цель' });
  const numbers = [target.number, cli.number, int.number, fragment.number, gone.number, 999_999];
  const pub = await article(staff, { title: 'Статья со ссылками', doc: docWith({ links: numbers.slice(0, 5) }) });
  await archiveSolution(staffCtx(staff.care), { number: gone.number });

  // В документе только номера: заголовка и адреса цели в копии нет.
  const page = await publicArticlePage({ ref: `${pub.number}-statya-so-ssylkami`, locale: 'ru' });
  expect(page).toMatchObject({ kind: 'article' });
  expect(JSON.stringify(page)).not.toMatch(/Тайн|tayn/i);

  const links = await publicArticleLinks({ numbers, locale: 'ru' });
  expect([...links.entries()]).toEqual([[target.number, { title: 'Открытая цель', href: `/ru/kb/a/${target.number}-otkrytaya-tsel` }]]);
  // Язык страницы в адресе, копия по цепочке языков.
  expect((await publicArticleLinks({ numbers, locale: 'uz' })).get(target.number)).toEqual({ title: 'Открытая цель', href: `/uz/kb/a/${target.number}-otkrytaya-tsel` });
  // Клиент в кабинете видит ещё клиентскую цель, внутреннюю и архивную нет.
  expect([...(await clientArticleLinks(client, { numbers: numbers.slice(0, 5), locale: 'ru' })).keys()].sort()).toEqual([target.number, cli.number, fragment.number].sort());
  expect(await publicArticleLinks({ numbers: [], locale: 'ru' })).toEqual(new Map());
  // Неверный ввод отклоняется схемой.
  for (const input of [{ numbers: ['1'], locale: 'ru' }, { numbers: [0], locale: 'ru' }, { numbers: [1], locale: 'de' }, { numbers: [1] }, { numbers: [1], locale: 'ru', actor: { type: 'staff' } }, null])
    await expect(publicArticleLinks(input)).rejects.toMatchObject({ code: 'invalid_input' });
});
