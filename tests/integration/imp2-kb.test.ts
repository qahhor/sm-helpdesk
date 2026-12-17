import { afterEach, beforeEach, expect, test } from 'vitest';
import { createStubScanner } from '@/modules/hdc/antivirus/stub';
import { MemoryJobQueue, MemoryStorage, setJobQueueForTests, setScannerForTests, setStorageForTests } from '@/modules/hdc/testing';
import { publicArticlePage, publicLlmsArticles, publicLlmsFull, publicSection } from '@/modules/hdk/api/public';
import { saveSection, spaceDetail } from '@/modules/hdk/api/spaces';
import { staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { article, docWith, type ReaderStaff, readerStaff, republish, section, slugOf, uploadImage } from './helpers/kb-reader';

// IMP2-б (план docs/archive/plans/IMP2.md, решения 8, 9 и 10): размеры картинки из файла в документе статьи и в открытой копии,
// описание раздела под RLS (пишет управляющий пространством, посетитель читает), llms.txt по открытым статьям.

let staff: ReaderStaff;
let storage: MemoryStorage;

beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  storage = new MemoryStorage();
  setStorageForTests(storage);
  setScannerForTests(createStubScanner());
  staff = await readerStaff();
});
afterEach(() => {
  setStorageForTests(null);
  setScannerForTests(null);
  setJobQueueForTests(null);
});

type Node = { type?: string; attrs?: Record<string, unknown>; content?: Node[]; blocks?: Node[] };
/** Атрибуты всех картинок документа в порядке обхода. */
function imageAttrs(doc: unknown): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const walk = (node: Node | undefined) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'image' && node.attrs) out.push(node.attrs);
    for (const child of [...(node.content ?? []), ...(node.blocks ?? [])]) walk(child);
  };
  walk(doc as Node);
  return out;
}
const versionDoc = (versionId: string) => pools.root.query(`select doc from hdk_article_versions where version_id = $1`, [versionId]).then((r) => r.rows[0].doc as unknown);

test('размеры картинки из файла (PNG 2 x 1) попадают в документ версии, в открытую копию и на страницу посетителя', async () => {
  const { mediaId } = await uploadImage(staff, storage);
  const d = await article(staff, { title: 'Картинка с размерами', doc: docWith({ images: [{ fileId: mediaId }] }) });
  expect(imageAttrs(await versionDoc(d.versionId))).toEqual([expect.objectContaining({ fileId: mediaId, width: 2, height: 1 })]);
  const copy = await pools.root.query(`select doc from hdk_published where article_id = $1 and locale = 'ru'`, [d.articleId]);
  expect(imageAttrs(copy.rows[0].doc)).toEqual([expect.objectContaining({ width: 2, height: 1 })]);
  const page = await publicArticlePage({ ref: `${d.number}-${await slugOf(d.articleId)}`, locale: 'ru' });
  expect(page?.kind).toBe('article');
  if (page?.kind !== 'article') return;
  expect(imageAttrs(page.doc)).toEqual([expect.objectContaining({ width: 2, height: 1 })]);
  // Сохранение черновика без размеров (редактор их не прислал): сервер ставит размеры из медиатеки снова.
  await republish(staff, d, 'Картинка с размерами, версия 2', docWith({ images: [{ fileId: mediaId }] }));
  const latest = await pools.root.query(`select version_id from hdk_published where article_id = $1 and locale = 'ru'`, [d.articleId]);
  expect(imageAttrs(await versionDoc(latest.rows[0].version_id))).toEqual([expect.objectContaining({ width: 2, height: 1 })]);
});

test('картинка без описания закрывает новую публикацию открытой статьи, уже опубликованная копия не трогается', async () => {
  const { mediaId } = await uploadImage(staff, storage);
  const published = await article(staff, { title: 'Открытая статья с описанием картинки', doc: docWith({ images: [{ fileId: mediaId }] }) });
  // Описание картинки снято после публикации (старая статья без подписи): копия остаётся, проверка только при публикации.
  await pools.root.query(`update hdk_media set alt = '{}'::jsonb where media_id = $1`, [mediaId]);
  const copies = await pools.root.query(`select count(*)::int as n from hdk_published where article_id = $1 and audience = 'public'`, [published.articleId]);
  expect(copies.rows[0].n).toBe(1);
  // Новая открытая статья с той же картинкой без описания: пункт готовности mediaAlt не пускает публикацию.
  await expect(article(staff, { title: 'Открытая статья без описания картинки', doc: docWith({ images: [{ fileId: mediaId }] }) })).rejects.toThrow(/not_ready|mediaAlt/);
});

test('описание раздела: пишет только управляющий пространством, посетитель читает его на странице раздела', async () => {
  const s = await section(staff, 'help', { ru: 'Склад', uz: 'Ombor' });
  const admin = staffCtx(staff.admin);
  await saveSection(admin, { code: 'help', sectionId: s.sectionId, parentId: null, names: { ru: 'Склад', uz: 'Ombor' }, descriptions: { ru: 'Как вести склад в Smartup.', uz: '' } });
  const stored = await pools.root.query(`select locale, description from hdk_section_translations where section_id = $1 order by locale`, [s.sectionId]);
  expect(stored.rows).toEqual([
    { locale: 'ru', description: 'Как вести склад в Smartup.' },
    { locale: 'uz', description: null },
  ]);
  // Сотрудник без уровня управляющего: отказ точки входа и ноль строк под RLS напрямую.
  await expect(saveSection(staffCtx(staff.author), { code: 'help', sectionId: s.sectionId, parentId: null, names: { ru: 'Склад' }, descriptions: { ru: 'Чужое' } })).rejects.toMatchObject({ code: 'forbidden' });
  const direct = await asActor(pools.app, staff.author.actor, (c) => c.query(`update hdk_section_translations set description = 'Чужое' where section_id = $1`, [s.sectionId]));
  expect(direct.rowCount).toBe(0);
  // Длиннее 300 знаков: отказ схемы и ограничения базы.
  await expect(saveSection(admin, { code: 'help', sectionId: s.sectionId, parentId: null, names: { ru: 'Склад' }, descriptions: { ru: 'я'.repeat(301) } })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(pools.root.query(`update hdk_section_translations set description = $2 where section_id = $1`, [s.sectionId, 'я'.repeat(301)])).rejects.toThrow(/hdk_section_translations_c4/);
  // Экран пространства получает описание для формы раздела.
  const detail = await spaceDetail(admin, { code: 'help' });
  expect(detail?.sections.find((row) => row.sectionId === s.sectionId)?.descriptions).toEqual({ ru: 'Как вести склад в Smartup.' });
  // Посетитель видит описание раздела с открытой статьёй.
  await article(staff, { title: 'Списание со склада', sectionId: s.sectionId });
  const page = await publicSection({ ref: `${s.number}-sklad`, locale: 'ru' });
  expect(page).toMatchObject({ kind: 'section', description: 'Как вести склад в Smartup.' });
  const uz = await publicSection({ ref: `${s.number}-ombor`, locale: 'uz' });
  expect(uz).toMatchObject({ kind: 'section', description: null });
  // Правка без поля описания его не стирает.
  await saveSection(admin, { code: 'help', sectionId: s.sectionId, parentId: null, names: { ru: 'Склад' } });
  expect((await publicSection({ ref: `${s.number}-sklad`, locale: 'ru' }))).toMatchObject({ description: 'Как вести склад в Smartup.' });
});

test('llms.txt и llms-full.txt: только открытые статьи, строка с "Коротко", текст статьи в Markdown', async () => {
  await article(staff, { title: 'Открытая инструкция llms', summary: 'Коротко об открытой.' });
  await article(staff, { title: 'Инструкция для клиентов llms', audience: 'clients', summary: 'Коротко о закрытой.' });
  const list = await publicLlmsArticles();
  expect(list).toEqual([expect.objectContaining({ locale: 'ru', title: 'Открытая инструкция llms', summary: 'Коротко об открытой.' })]);
  expect(list[0]!.path).toMatch(/^\/ru\/kb\/a\/\d+-otkrytaya-instruktsiya-llms$/);
  const full = await publicLlmsFull();
  expect(full).toContain('# Открытая инструкция llms');
  expect(full).toContain('Остаток не списывается при проведении');
  expect(full).not.toContain('для клиентов');
  expect(full).not.toContain('о закрытой');
});
