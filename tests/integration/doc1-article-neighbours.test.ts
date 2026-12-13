import { afterEach, beforeEach, expect, test } from 'vitest';
import { publicArticlePage } from '@/modules/hdk/api/public';
import { clientHelpArticle } from '@/modules/hdk/api/reader';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import type { ClientContext } from '@/modules/hdu/api/orgs';
import { clientA } from './helpers/db';
import { article, type ReaderStaff, readerStaff, section } from './helpers/kb-reader';

// DOC1-2 (решение 0490): "Назад / Далее" по разделу. Соседи берутся из тех же видимых читателю копий раздела в порядке
// раздела, что и "Ещё в разделе": статья, закрытая аудиторией, читателю соседом не становится.

const client = { actor: clientA } as ClientContext;
let staff: ReaderStaff;

beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  staff = await readerStaff();
});
afterEach(() => setJobQueueForTests(null));

/** Страница по номеру: адрес без slug отвечает "перенесено", по нему и читаем. */
async function open<T extends { kind: string }>(load: (ref: string) => Promise<T | { kind: 'moved'; to: string } | null>, number: number) {
  const first = await load(String(number));
  return (first?.kind === 'moved' ? await load((first as { to: string }).to.split('/').at(-1)!) : first) as T | null;
}
const neighbours = (page: unknown) => {
  const found = page as { kind: string; prev: { title: string } | null; next: { title: string } | null } | null;
  return found?.kind === 'article' ? { prev: found.prev?.title ?? null, next: found.next?.title ?? null } : null;
};

test('у средней статьи раздела есть обе ссылки, у крайних по одной, закрытая статья пропускается', async () => {
  const s = await section(staff, 'help', { ru: 'Внедрение заказов' });
  const first = await article(staff, { title: 'Шаг 1: справочники', sectionId: s.sectionId });
  const closed = await article(staff, { title: 'Шаг 2: цены для клиентов', audience: 'clients', sectionId: s.sectionId });
  const last = await article(staff, { title: 'Шаг 3: первый заказ', sectionId: s.sectionId });

  // Посетитель: статья для клиентов не видна и соседом не становится.
  const visitor = (number: number) => open((ref) => publicArticlePage({ ref, locale: 'ru' }), number);
  expect(neighbours(await visitor(first.number))).toEqual({ prev: null, next: 'Шаг 3: первый заказ' });
  expect(neighbours(await visitor(last.number))).toEqual({ prev: 'Шаг 1: справочники', next: null });

  // Клиент видит все три статьи по порядку раздела.
  const reader = (number: number) => open((ref) => clientHelpArticle(client, { ref, locale: 'ru' }), number);
  expect(neighbours(await reader(first.number))).toEqual({ prev: null, next: 'Шаг 2: цены для клиентов' });
  expect(neighbours(await reader(closed.number))).toEqual({ prev: 'Шаг 1: справочники', next: 'Шаг 3: первый заказ' });
  expect(neighbours(await reader(last.number))).toEqual({ prev: 'Шаг 2: цены для клиентов', next: null });
});

test('у статьи без раздела соседей нет', async () => {
  const alone = await article(staff, { title: 'Статья без раздела' });
  const page = await open((ref) => publicArticlePage({ ref, locale: 'ru' }), alone.number);
  expect(neighbours(page)).toEqual({ prev: null, next: null });
});
