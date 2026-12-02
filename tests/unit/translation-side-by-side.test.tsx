import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import ru from '../../messages/ru.json';

// Экран "перевод рядом с оригиналом" (веха K5, поток А, задача 2; экран 18.9; решение 2 плана K5): пометки блоков по
// состояниям, счёт изменённых блоков, предупреждения глоссария. Тексты из messages/ru.json, действия подменены.

vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: string) => {
    const root = namespace.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], ru);
    return (key: string, values: Record<string, unknown> = {}) => {
      const text = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], root);
      if (typeof text !== 'string') throw new Error(`нет текста ${namespace}.${key}`);
      return text.replace(/\{(\w+)(,[^{}]*(\{[^{}]*\}[^{}]*)*)?\}/g, (_, name: string) => String(values[name] ?? ''));
    };
  },
}));
vi.mock('@/app/[locale]/(agent)/agent/solutions/actions', () => ({ confirmAndPublishTranslationAction: async () => {} }));

const { TranslationSideBySide } = await import('@/app/[locale]/(agent)/agent/solutions/[number]/TranslationSideBySide');

const p = (id: string, text: string) => ({ type: 'paragraph', attrs: { id }, content: [{ type: 'text', text }] });
const row = (blockId: string, state: string, original: string | null, translation: string | null, glossary: object[] = []) => ({
  blockId,
  state,
  original: original === null ? null : p(blockId, original),
  translation: translation === null ? null : p(blockId, translation),
  glossary,
});
const VIEW = {
  number: 7,
  locale: 'uz',
  originalLocale: 'ru',
  original: { versionId: 'v-ru', number: 4, title: 'Как создать заказ с телефона', doc: { version: 1, blocks: [] } },
  translation: { versionId: 'v-uz', state: 'draft', revision: 'r1', title: 'Telefondan buyurtma yaratish', doc: { version: 1, blocks: [] }, isMachine: true, summary: '' },
  rows: [
    row('p000000001', 'outdated', 'Нажмите "+" внизу экрана и выберите клиента.', '"+" tugmasini bosing.'),
    row('p000000002', 'machine', 'Добавьте товары.', 'Tovarlarni qo‘shing.', [{ termId: 't1', from: 'товар', to: 'tovar' }]),
    row('p000000003', 'edited', 'Готово.', 'Tayyor.'),
    row('p000000004', 'same', '2026', '2026'),
    row('p000000005', 'new', 'Новый абзац.', null),
    row('p000000006', 'outdated', null, 'Eski xatboshi.'),
  ],
  changed: 2,
  total: 9,
  sourceCurrent: false,
};
const render = async (over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(await TranslationSideBySide({ view: { ...VIEW, ...over } as never, canPublish: false, render: (doc: { blocks: { content: { text: string }[] }[] }) => <p>{doc.blocks[0]!.content[0]!.text}</p> } as never));

test('пометки по состояниям: изменён после перевода, устарел, машинный, новый, удалён из оригинала', async () => {
  const html = await render();
  expect(html).toContain('Оригинал (RU, версия 4)');
  expect(html).toContain('изменён после перевода');
  expect(html).toContain('устарел: обновите этот абзац');
  expect(html).toContain('машинный, не проверен');
  expect(html).toContain('нет в переводе: переведите этот блок');
  expect(html).toContain('удалён из оригинала: уберите из перевода');
  // Пометки привязаны к строкам блоков.
  expect(html).toMatch(/data-block-id="p000000002"[^>]*data-state="machine"/);
  expect(html).toMatch(/data-block-id="p000000001"[^>]*data-state="outdated"[^>]*data-changed="yes"/);
  expect(html).toMatch(/data-block-id="p000000003"[^>]*data-state="edited"[^>]*data-changed="no"/);
  expect(html.match(/data-changed="yes"/g)).toHaveLength(2);
});

test('счёт блоков, "Коротко" пустое после машинного перевода, предупреждение глоссария у блока', async () => {
  const html = await render();
  expect(html).toContain('Изменено блоков: 2 из 9');
  expect(html).toContain('Напишите «Коротко» на языке перевода');
  expect(html).toContain('Перевод сделан с прежней версии оригинала');
  expect(html).toContain('«товар»');
  expect(html).toContain('«tovar»');
  const done = await render({ translation: { ...VIEW.translation, summary: 'Qisqacha.', isMachine: false }, changed: 0, sourceCurrent: true, rows: [row('p000000003', 'edited', 'Готово.', 'Tayyor.')] });
  expect(done).toContain('Изменено блоков: 0 из 9');
  expect(done).not.toContain('Напишите «Коротко»');
  expect(done).not.toContain('прежней версии');
});

test('опубликованный машинный перевод без черновика: публикующий видит "Подтвердить и опубликовать", автор нет', async () => {
  const published = { translation: { ...VIEW.translation, state: 'published', summary: 'Qisqacha.' } };
  expect(await render(published)).not.toContain('Подтвердить и опубликовать');
  const html = renderToStaticMarkup(await TranslationSideBySide({ view: { ...VIEW, ...published } as never, canPublish: true, render: () => null } as never));
  expect(html).toContain('Подтвердить и опубликовать');
  expect(html).toContain('name="versionId" value="v-uz"');
});

test('U-I6: блок, удалённый из оригинала, показан текстом перевода; у отмеченных строк переход к блоку перевода', async () => {
  const html = await render();
  expect(html).toMatch(/data-block-id="p000000006"[\s\S]*?Eski xatboshi\./);
  const goTo = html.match(/data-go-to-block="([^"]+)"/g) ?? [];
  // Отмеченные строки: устарел (два), машинный, новый. Правленый и одинаковый без перехода.
  expect(goTo.map((m) => m.slice(18, -1))).toEqual(['p000000001', 'p000000002', 'p000000005', 'p000000006']);
  expect(html).toContain(ru.agent.kb.translations.side.goTo);
});

test('U-M6: постоянные пометки экрана не объявляются живыми областями', async () => {
  const html = await render({ translation: { ...VIEW.translation, state: 'published' } });
  expect(html).toContain('Перевод сделан с прежней версии оригинала');
  expect(html).toContain('Напишите «Коротко»');
  expect(html).toContain(ru.agent.kb.translations.side.publishedMachine);
  expect(html).not.toContain('role="status"');
});

test('U-M7: версия оригинала, с которой сделан перевод, неизвестна или отмечать нечего: фразы "обновите отмеченные блоки" нет', async () => {
  const html = await render({ changed: 0, sourceCurrent: false, rows: [row('p000000003', 'edited', 'Готово.', 'Tayyor.')] });
  expect(html).not.toContain('прежней версии');
});

test('U-M8: пометки переносятся по словам, а не тянут колонку вбок на узком экране', async () => {
  const html = await render();
  for (const label of html.match(/<span class="[^"]*rounded-chip[^"]*"/g) ?? []) expect(label).toContain('whitespace-normal');
});
