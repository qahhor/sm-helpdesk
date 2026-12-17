import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { AnswerCard, type AnswerCardLabels } from '@/ui/kb/AnswerCard';
import type { KbAnswerBlock, KbCard } from '@/ui/kb/search-client';

// Блок "Ответ" над выдачей поиска по справке (веха K4, поток Д, задача 13; KB-14, KB-46; ТЗ 18.9, строки 4493-4516;
// решения 0229 и 0238). Ответ рисуется только из блоков опубликованных статей (DocView) и вступления из утверждённых
// шаблонов по идентификатору. Источник ссылкой на статью; фрагмент для AI источником не показывается.

const labels: AnswerCardLabels = {
  title: 'Ответ',
  assistant: 'Тез · AI-ассистент',
  badge: 'подготовлен по статьям',
  more: 'Показать полностью',
  leads: { direct_answer: 'Вот ответ из статьи справки.', steps: 'Вот что нужно сделать.', closest_match: 'Ближе всего к вашему вопросу.' },
  source: 'Источник',
  summary: 'Коротко',
  view: { warning: 'Внимание', info: 'Заметка', step: (n) => `Шаг ${n}` },
};

const card = (number: number, title: string, summary = ''): KbCard => ({ number, slug: `a${number}`, title, summary, locale: 'ru', type: 'instruction', section: null, updatedOn: null });
const paragraph = (id: string, text: string): KbAnswerBlock['block'] => ({ type: 'paragraph', attrs: { id }, content: [{ type: 'text', text }] });
const image = (id: string, fileId: string): KbAnswerBlock['block'] => ({ type: 'image', attrs: { id, fileId, alt: 'Снимок', caption: null } });

const render = (answer: { leadId: string; blocks: KbAnswerBlock[]; sources: KbCard[] } & Record<string, unknown>) =>
  renderToStaticMarkup(
    <AnswerCard
      answer={answer as never}
      labels={labels}
      articleHref={(c) => `/ru/kb/a/${c.number}-${c.slug}`}
      imageHref={(number, fileId) => `/ru/kb/a/${number}/files/${fileId}`}
      rating={<button type="button">Да</button>}
    />,
  );

test('lead from the template by id, the badge, article blocks and the source link', () => {
  const html = render({ leadId: 'steps', blocks: [{ article: 12, block: paragraph('p1', 'Откройте раздел Касса') }, { article: 12, block: paragraph('p2', 'Нажмите Закрыть смену') }], sources: [card(12, 'Закрытие смены')] });
  expect(html).toContain('Ответ');
  expect(html).toContain('подготовлен по статьям');
  expect(html).toContain('Вот что нужно сделать.');
  expect(html).toContain('Откройте раздел Касса');
  expect(html).toContain('Нажмите Закрыть смену');
  expect(html).toMatch(/Источник[\s\S]*<a[^>]*href="\/ru\/kb\/a\/12-a12"[^>]*>Закрытие смены<\/a>/);
  expect(html).toContain('<button type="button">Да</button>');
  // Блок ответа и рисованный документ: data-testid для браузерных тестов.
  expect(html).toContain('data-testid="kb-answer"');
});

test('nothing but blocks and the template reaches the reader: a text field of the model is never shown', () => {
  const html = render({ leadId: 'direct_answer', lead: 'МОДЕЛЬ НАПИСАЛА ЭТО', text: 'И ЭТО', blocks: [{ article: 12, block: paragraph('p1', 'Текст статьи') }], sources: [card(12, 'Статья')] });
  expect(html).not.toContain('МОДЕЛЬ НАПИСАЛА');
  expect(html).not.toContain('И ЭТО');
  expect(html).toContain('Вот ответ из статьи справки.');
});

test('an unknown lead id shows no lead at all', () => {
  const html = render({ leadId: 'whatever', blocks: [{ article: 12, block: paragraph('p1', 'Текст статьи') }], sources: [card(12, 'Статья')] });
  for (const lead of Object.values(labels.leads)) expect(html).not.toContain(lead);
  expect(html).toContain('Текст статьи');
});

test('blocks of an ai fragment are shown without a source and without its files', () => {
  const html = render({
    leadId: 'direct_answer',
    blocks: [
      { article: null, block: paragraph('f1', 'Утверждённый текст фрагмента') },
      { article: null, block: image('f2', 'FILE0001') },
      { article: 12, block: image('i1', 'FILE0002') },
    ],
    sources: [card(12, 'Статья')],
  });
  expect(html).toContain('Утверждённый текст фрагмента');
  expect(html).not.toContain('FILE0001');
  expect(html).toContain('/ru/kb/a/12/files/FILE0002');
  expect(html.match(/<a[^>]*href="\/ru\/kb\/a\//g)).toHaveLength(1);
});

test('an answer only from a fragment has no source line; an empty answer renders nothing', () => {
  const only = render({ leadId: 'direct_answer', blocks: [{ article: null, block: paragraph('f1', 'Фрагмент') }], sources: [] });
  expect(only).toContain('Фрагмент');
  expect(only).not.toContain('Источник');
  expect(render({ leadId: 'steps', blocks: [], sources: [card(12, 'Статья')] })).toBe('');
});

test('blocks of an article carry the language of its copy, source links are tap targets of 44 px', () => {
  // Проход исправлений K3 и K4, находки U-M3 и U-M4: узбекская страница, ответ из русской копии (запасной язык).
  const html = render({ leadId: 'steps', blocks: [{ article: 12, block: paragraph('p1', 'Откройте раздел Касса') }], sources: [card(12, 'Закрытие смены')] });
  expect(html).toMatch(/<div lang="ru"[^>]*>[\s\S]*Откройте раздел Касса/);
  const source = /<a [^>]*href="\/ru\/kb\/a\/12-a12"[^>]*>/.exec(html)?.[0] ?? '';
  // Высота токеном (HDA2, Д6): карточка ответа стоит в зоне клиента, где min-h-control равна 44 px.
  expect(source).toContain('min-h-control');
});

test('KB-61: "In short" of the main source from the published copy; no summary, no block', () => {
  // Главный источник первый в списке: его блоки выбраны первыми. "Коротко" второго источника не показывается.
  const html = render({
    leadId: 'steps',
    blocks: [{ article: 12, block: paragraph('p1', 'Откройте раздел Касса') }, { article: 14, block: paragraph('p2', 'Сверьте остаток') }],
    sources: [card(12, 'Закрытие смены', 'Смена закрывается в разделе Касса.'), card(14, 'Остатки', 'Остаток сверяется по журналу.')],
  });
  expect(html).toMatch(/data-testid="kb-answer-summary"[^>]*>[\s\S]*Коротко[\s\S]*Смена закрывается в разделе Касса\./);
  expect(html).not.toContain('Остаток сверяется по журналу.');
  // Язык копии только у текста "Коротко", а не у подписи на языке интерфейса (проверка 08.12.2026).
  const english = render({
    leadId: 'steps',
    blocks: [{ article: 12, block: paragraph('p1', 'Open Cash') }],
    sources: [{ ...card(12, 'Closing a shift', 'A shift closes in Cash.'), locale: 'en' }],
  });
  expect(/<p[^>]*data-testid="kb-answer-summary"[^>]*>/.exec(english)?.[0]).not.toContain('lang=');
  expect(english).toMatch(/<span lang="en"[^>]*>A shift closes in Cash\.<\/span>/);
  // "Коротко" идёт до блоков статьи.
  expect(html.indexOf('Смена закрывается')).toBeLessThan(html.indexOf('Откройте раздел Касса'));

  const plain = render({ leadId: 'steps', blocks: [{ article: 12, block: paragraph('p1', 'Откройте раздел Касса') }], sources: [card(12, 'Закрытие смены')] });
  expect(plain).not.toContain('kb-answer-summary');
  expect(plain).not.toContain('Коротко');
  // Ответ только из фрагмента для AI: источника нет, "Коротко" тоже.
  expect(render({ leadId: 'steps', blocks: [{ article: null, block: paragraph('f1', 'Фрагмент') }], sources: [] })).not.toContain('kb-answer-summary');
});

// HDK1 Б6 (FR-SOL-06, KB-63, FR-SOL-18): ответ по машинному или отстающему переводу помечен, как страница статьи.
test('a source copy that is a machine or outdated translation is marked in the answer', () => {
  const marked = { ...labels, translation: { machine: 'Машинный перевод.', outdated: 'Перевод может отставать от оригинала.' } };
  const draw = (source: KbCard) =>
    renderToStaticMarkup(
      <AnswerCard answer={{ leadId: 'steps', blocks: [{ article: 12, block: paragraph('p1', 'Текст') }], sources: [source] }} labels={marked} articleHref={() => '#'} imageHref={() => '#'} />,
    );
  expect(draw({ ...card(12, 'Статья'), machine: true })).toContain('Машинный перевод.');
  const outdated = draw({ ...card(12, 'Статья'), outdated: true });
  expect(outdated).toContain('Перевод может отставать от оригинала.');
  expect(outdated).toContain('data-testid="kb-answer-translation"');
  const plain = draw(card(12, 'Статья'));
  expect(plain).not.toContain('Машинный перевод.');
  expect(plain).not.toContain('kb-answer-translation');
});
