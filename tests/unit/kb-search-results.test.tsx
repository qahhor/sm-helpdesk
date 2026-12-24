import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { type AnswerState, type RatingState, ResultRow, type ResultsState, SearchResultsView, type SearchResultsLabels, updatedLabel } from '@/ui/kb/SearchResults';
import type { KbCard } from '@/ui/kb/search-client';

// Страница поиска справки без браузера (проход исправлений K3 и K4): одна живая область с коротким состоянием (U-I1),
// итог оценки ответа без ложного "спасибо" (U-M5), раздел и дата обновления в строке выдачи (макет 18.9).

const labels: SearchResultsLabels = {
  title: 'Поиск по справке',
  query: 'Вы искали:',
  enterQuery: 'Введите вопрос.',
  loading: 'Ищем статьи.',
  preparing: 'Готовим ответ по статьям.',
  failed: 'Не получилось.',
  articles: 'Статьи',
  updated: 'обновлено {date}',
  empty: { title: 'Ничего не нашлось', text: 'Попробуйте другие слова.' },
  ask: { title: 'Не нашли ответ?', button: 'Создать обращение', note: 'Нужен вход в кабинет Smartup' },
  thinking: { title: 'Тез готовит ответ', hint: 'Читаю статьи справки.' },
  status: { answerReady: 'Ответ готов.', noAnswer: 'Ответа нет.', found: { one: 'Найдена {n} статья.', few: 'Найдено {n} статьи.', many: 'Найдено {n} статей.', other: 'Найдено {n} статьи.' } },
  rating: { question: 'Ответ помог?', yes: 'Да', no: 'Нет', thanks: 'Спасибо за оценку.', failed: 'Не получилось отправить.', limited: 'Слишком много оценок.' },
  answer: { title: 'Ответ', assistant: 'Тез · AI-ассистент', badge: 'подготовлен по статьям', more: 'Показать полностью', source: 'Источник', summary: 'Коротко', leads: { direct_answer: 'Вот ответ.', steps: 'Вот шаги.', closest_match: 'Ближе всего.' }, view: { warning: 'Внимание', info: 'Заметка', step: 'Шаг {n}' } },
};

test('поиск на сайте оставляет виджет открытым при чтении статьи, источника ответа и создании обращения', () => {
  const html = renderToStaticMarkup(<SearchResultsView q="Как создать заказ?" zone="site" locale="ru" labels={labels}
    results={done(1)} answer={answered} rating="idle" embedded />);
  const links = html.match(/<a\s+[^>]+>/g) ?? [];
  expect(links.length).toBeGreaterThanOrEqual(3);
  expect(links.every((link) => link.includes('target="_blank"') && link.includes('noopener'))).toBe(true);
  // Посетитель создаёт обращение через вход с возвратом в форму с вопросом (план KB1, решение 6).
  expect(links.some((link) => link.includes(`/ru/login?next=${encodeURIComponent('/ru/tickets/new?q=')}`))).toBe(true);
});

const card = (number: number, over: Partial<KbCard> = {}): KbCard => ({ number, slug: `a${number}`, title: `Статья ${number}`, summary: '', locale: 'ru', type: 'faq', section: null, updatedOn: null, ...over });
const done = (n: number): ResultsState => ({ state: 'done', articles: Array.from({ length: n }, (_, i) => card(i + 1)), logId: null });
const answered: AnswerState = {
  state: 'answered',
  answerId: '019ab8c0-0000-7000-8000-000000000001',
  pollToken: 'token',
  data: { leadId: 'steps', blocks: [{ article: 1, block: { type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'Откройте Кассу' }] } }], sources: [card(1)] },
};

const render = (results: ResultsState, answer: AnswerState, rating: RatingState = 'idle', locale: 'ru' | 'uz' = 'ru') =>
  renderToStaticMarkup(<SearchResultsView q="как закрыть смену" zone="site" locale={locale} labels={labels} results={results} answer={answer} rating={rating} botSlot={<div data-testid="kb-bot-check" />} />);
const liveRegions = (html: string) => (html.match(/role="status"|aria-live=/g) ?? []).length;
const status = (html: string) => /<p role="status"[^>]*>([^<]*)<\/p>/.exec(html)?.[1];

test('one live region in every state, with a short phrase and never the answer itself', () => {
  for (const [results, answer, rating, phrase] of [
    [done(3), { state: 'waiting' }, 'idle', 'Найдено 3 статьи. Готовим ответ по статьям.'],
    [done(3), answered, 'idle', 'Ответ готов.'],
    [done(3), answered, 'done', 'Спасибо за оценку.'],
    [done(5), { state: 'missing' }, 'idle', 'Ответа нет. Найдено 5 статей.'],
    [done(1), { state: 'none' }, 'idle', 'Найдена 1 статья.'],
    [done(0), { state: 'none' }, 'idle', 'Ничего не нашлось'],
  ] as const) {
    const html = render(results, answer, rating);
    expect(liveRegions(html), phrase).toBe(1);
    expect(status(html), phrase).toBe(phrase);
  }
  // Место проверки "не робот" и сам ответ вне живой области.
  const html = render(done(3), answered);
  expect(html).toContain('Откройте Кассу');
  expect(status(html)).not.toContain('Откройте Кассу');
});

test('a failed rating keeps the buttons and says so, a limit says so, only an accepted rating thanks', () => {
  const failed = render(done(1), answered, 'failed');
  expect(failed).toContain('data-testid="kb-answer-rating"');
  expect(failed).toContain('Не получилось отправить.');
  expect(failed).not.toContain('Спасибо за оценку.');
  expect(render(done(1), answered, 'limited')).toContain('Слишком много оценок.');
  const thanked = render(done(1), answered, 'done');
  expect(thanked).not.toContain('data-testid="kb-answer-rating"');
  expect(thanked).toContain('data-testid="kb-answer-rated"');
});

test('a result row shows the section and the update date of the copy (layout 18.9)', () => {
  expect(updatedLabel('2026-11-02T09:00:00.000Z', 'ru', 'обновлено {date}')).toBe('обновлено 02.11.2026');
  expect(updatedLabel('2026-11-02T09:00:00.000Z', 'uz', 'yangilangan {date}')).toBe('yangilangan 02.11.2026');
  // Поиск справки в кабинете: дата в поясе клиента (веха CA, поток В; решение 0313), открытая справка по Ташкенту.
  expect(updatedLabel('2026-11-01T20:30:00.000Z', 'ru', 'обновлено {date}')).toBe('обновлено 02.11.2026');
  expect(updatedLabel('2026-11-01T20:30:00.000Z', 'ru', 'обновлено {date}', 'Europe/Berlin')).toBe('обновлено 01.11.2026');
  expect(renderToStaticMarkup(<ResultRow card={card(9, { updatedOn: '2026-11-01T20:30:00.000Z' })} href="/ru/help/a/9-a9" locale="ru" timeZone="Europe/Berlin" labels={labels} />)).toContain('обновлено 01.11.2026');
  const html = renderToStaticMarkup(<ResultRow card={card(7, { section: 'Маршруты', updatedOn: new Date().toISOString() })} href="/ru/kb/a/7-a7" locale="ru" labels={labels} />);
  expect(html).toContain('Статья 7');
  expect(html).toMatch(/data-testid="kb-search-row-meta"[^>]*>.*Маршруты.*обновлено \d\d\.\d\d\.\d{4}/);
  // Без раздела и даты строки метаданных нет.
  expect(renderToStaticMarkup(<ResultRow card={card(8)} href="/ru/kb/a/8-a8" locale="ru" labels={labels} />)).not.toContain('kb-search-row-meta');
});

// MR12 часть Б (решение 0510): "Возможно, вы о..." с 2-3 вариантами кнопками; текст из подписей, заголовки из
// карточек статей. Без подписей или обработчика выбора уточнение показывается строкой "ответа нет".
test('уточнение: подпись и варианты кнопками, без обработчика выбора строка "ответа нет"', () => {
  const clarify: AnswerState = { state: 'clarify', options: [card(2), card(1)] };
  const withLabels = { ...labels, clarify: { title: 'Возможно, вы о...', hint: 'Выберите статью.' } };
  const html = renderToStaticMarkup(<SearchResultsView q="касса" zone="site" locale="ru" labels={withLabels} results={done(3)} answer={clarify} rating="idle" onChoose={() => undefined} />);
  expect(html).toContain('data-testid="kb-answer-clarify"');
  expect(html).toContain('Возможно, вы о...');
  expect([...html.matchAll(/data-clarify-option="(\d+)"/g)].map((m) => m[1])).toEqual(['2', '1']);
  expect(status(html)).toBe('Возможно, вы о... Найдено 3 статьи.');
  const bare = renderToStaticMarkup(<SearchResultsView q="касса" zone="site" locale="ru" labels={labels} results={done(3)} answer={clarify} rating="idle" />);
  expect(bare).not.toContain('kb-answer-clarify');
  expect(bare).toContain('data-testid="kb-answer-none"');
});

// HDK1 У2 (решение 0513): сбой и предел не выглядят как "ответа нет"; строка с причиной и кнопкой "Повторить".
test('HDK1 У2: ответ не подготовлен, строка причины и кнопка повтора, живая область говорит причину', () => {
  const withLabels: SearchResultsLabels = { ...labels, unavailable: { limited: 'Слишком много вопросов.', bot_check: 'Проверка не пройдена.', failed: 'Не получилось подготовить ответ.', retry: 'Повторить' } };
  for (const reason of ['limited', 'bot_check', 'failed'] as const) {
    const html = renderToStaticMarkup(<SearchResultsView q="касса" zone="site" locale="ru" labels={withLabels} results={done(2)} answer={{ state: 'unavailable', reason }} rating="idle" onRetry={() => undefined} />);
    expect(html).toContain('data-testid="kb-answer-unavailable"');
    expect(html).toContain(withLabels.unavailable![reason]);
    expect(html).toContain('>Повторить<');
    expect(html).not.toContain('Ответа нет.</p>');
    expect(status(html)).toBe(`${withLabels.unavailable![reason]} Найдено 2 статьи.`);
  }
});

// HDK1 У3, У4 (решение 0513): варианты уточнения строками во всю ширину с переносом; после выбора видно, по какой
// статье ответ, и есть возврат к вариантам.
test('HDK1 У3 и У4: варианты переносятся, выбранная статья подписана, есть "Другие варианты"', () => {
  const clarify: AnswerState = { state: 'clarify', options: [card(2), card(1)] };
  const withLabels: SearchResultsLabels = { ...labels, clarify: { title: 'Возможно, вы о...', hint: 'Выберите статью.', chosen: 'Ответ по статье: {title}', others: 'Другие варианты' } };
  const html = renderToStaticMarkup(<SearchResultsView q="касса" zone="site" locale="ru" labels={withLabels} results={done(3)} answer={clarify} rating="idle" onChoose={() => undefined} />);
  const option = html.match(/<button[^>]*data-clarify-option="2"[^>]*>/)?.[0] ?? '';
  expect(option).toContain('whitespace-normal');
  expect(option).toContain('w-full');
  expect(option).not.toContain('whitespace-nowrap');
  const chosen = renderToStaticMarkup(<SearchResultsView q="касса" zone="site" locale="ru" labels={withLabels} results={done(3)} answer={{ state: 'missing' }} rating="idle" chosen={card(2)} onChoose={() => undefined} onOthers={() => undefined} />);
  expect(chosen).toContain(`Ответ по статье: ${card(2).title}`);
  expect(chosen).toContain('>Другие варианты<');
  expect(chosen).toMatch(/id="kb-answer-slot"[^>]*tabindex="-1"|tabindex="-1"[^>]*id="kb-answer-slot"/);
});

// HDK1 У8 (решение 0513): id заголовка ответа уникален на странице (useId), подпись карточки ссылается на свой заголовок.
test('HDK1 У8: карточка ответа и ожидание подписаны своим заголовком, не общим id', () => {
  for (const answer of [answered, { state: 'waiting' } as AnswerState]) {
    const html = renderToStaticMarkup(<SearchResultsView q="касса" zone="site" locale="ru" labels={labels} results={done(1)} answer={answer} rating="idle" />);
    const ref = /<section aria-labelledby="([^"]+)"/.exec(html)?.[1];
    expect(ref).toBeTruthy();
    expect(ref).not.toBe('kb-answer-title');
    expect(html).toContain(`id="${ref}"`);
  }
});

test('в кабинете при наличии статей без ответа AI показаны материалы и переход в поддержку', () => {
  const html = renderToStaticMarkup(<SearchResultsView q="заказ" zone="portal" locale="ru" labels={labels} results={done(3)} answer={{ state: 'missing' }} rating="idle" />);
  expect(status(html)).toBe('Найдено 3 статьи.');
  expect(html).not.toContain(labels.status.noAnswer);
  expect(html).toContain('Статья 1');
  expect(html).toContain('data-testid="kb-search-ask"');
});
