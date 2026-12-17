import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { tezAnnouncement } from '@/ui/ticket/tez-announce';
import { TezAnnouncer } from '@/ui/ticket/TezAnnouncer';
import { type TezLabels, TezMessageView, TezThinkingCard, tezLabels } from '@/ui/ticket/TezMessageView';

// HDA2, часть И (клиент): У3 живая область для ответа Теза, У4 "Тез ищет решение" в виджете, У5 уточнение на узком
// экране, Д9 общий вид сообщения Теза для портала и виджета. Без браузера: чистая функция и разметка компонентов.

const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const live = { answered: 'Тез ответил.', handedOff: 'Тез передал обращение сотруднику.', ack: 'Обращение передано сотрудникам.' };

// ---------------------------------------------------------------------------------------------------------------------
// У3: объявление
// ---------------------------------------------------------------------------------------------------------------------

test('У3: новое последнее сообщение Теза даёт текст объявления по виду, то же сообщение ничего не объявляет', () => {
  // Сообщение, которое было на экране при открытии, не объявляется.
  expect(tezAnnouncement('m1', { id: 'm1', kind: 'answer' }, live)).toBeNull();
  expect(tezAnnouncement(null, null, live)).toBeNull();
  // Новое сообщение после открытия: ответ, уточнение, известная проблема и сбой - "Тез ответил".
  for (const kind of ['answer', 'clarify', 'known_problem', 'outage', null]) expect(tezAnnouncement(null, { id: 'm2', kind }, live), String(kind)).toBe('Тез ответил.');
  expect(tezAnnouncement('m1', { id: 'm2', kind: 'handoff' }, live)).toBe('Тез передал обращение сотруднику.');
  // Подтверждение без помощника (FR-AI-15) объявляется своим текстом, без имени Теза.
  expect(tezAnnouncement('m1', { id: 'm2', kind: 'ack' }, live)).toBe('Обращение передано сотрудникам.');
});

test('У3: область объявления постоянная, вежливая и невидимая; при открытии пустая', () => {
  const markup = html(<TezAnnouncer last={{ id: 'm1', kind: 'answer' }} labels={live} />);
  expect(markup).toMatch(/role="status"/);
  expect(markup).toMatch(/aria-live="polite"/);
  expect(markup).toMatch(/class="sr-only"/);
  expect(markup).toContain('data-testid="tez-live"');
  expect(markup).not.toContain('Тез ответил');
  // Без сообщений Теза область тоже есть: первое сообщение появится внутри уже существующей области.
  expect(html(<TezAnnouncer last={null} labels={live} />)).toMatch(/role="status"/);
});

test('У3: ожидание "Тез ищет решение" без своей живой области: объявляет одна постоянная область страницы', () => {
  const markup = html(<TezThinkingCard labels={{ title: 'Тез ищет решение', hint: 'Обычно это меньше минуты.' }} />);
  expect(markup).toContain('data-testid="tez-thinking"');
  expect(markup).toContain('Тез ищет решение');
  expect(markup).not.toMatch(/role="status"|aria-live/);
});

test('У3: страница обращения и виджет ставят постоянную область объявления', () => {
  const portal = readFileSync('src/app/[locale]/(portal)/tickets/[number]/page.tsx', 'utf8');
  const widget = readFileSync('src/ui/widget/TicketView.tsx', 'utf8');
  expect(portal).toContain('<TezAnnouncer');
  expect(widget).toContain('<TezAnnouncer');
  // Своя живая область у ожидания убрана (иначе две области и объявление пропадает вместе с ожиданием).
  expect(readFileSync('src/app/[locale]/(portal)/tickets/[number]/AiThinking.tsx', 'utf8')).not.toMatch(/role="status"|aria-live/);
});

// ---------------------------------------------------------------------------------------------------------------------
// У5 и Д9: общий вид сообщения Теза
// ---------------------------------------------------------------------------------------------------------------------

const keys: Record<string, string> = {
  signature: 'Тез · AI-ассистент',
  caption: 'Ответ подготовлен AI по базе решений',
  withdrawn: 'Решение больше не действует.',
  'actions.label': 'Помог ли ответ',
  pickShort: 'Выбрать',
  'handoff.title': 'Передал обращение сотруднику.',
  'handoff.questions': 'Чтобы ускорить ответ, напишите:',
  'knownProblem.title': 'Это известная проблема.',
  'knownProblem.workaround': 'Пока можно так:',
  'knownProblem.after': 'Обращение у сотрудника.',
  'knownProblem.gone': 'Проблема больше не показывается.',
  'outage.title': 'Сейчас действует сбой.',
  'outage.after': 'Сообщим, когда всё заработает.',
  'outage.gone': 'Сбой закончился.',
};
const labels: TezLabels = tezLabels((key) => keys[key] ?? `!${key}`);
const LONG = 'Накладная из заказа не печатается и не сохраняется, если в настройках печати выбран другой формат бумаги и принтер';

test('Д9: подписи берутся одними ключами client.tez для портала и виджета', () => {
  expect(Object.values(labels).some((v) => v.startsWith('!'))).toBe(false);
});

test('У5: вариант уточнения - заголовок текстом, рядом короткая кнопка "Выбрать" с полным именем в aria-label', () => {
  const markup = html(
    <TezMessageView
      kind="clarify"
      when="17 декабря, 10:00"
      labels={labels}
      body={{ kind: 'clarify', question: 'Что ближе к вашему случаю?' }}
      actions={{
        options: [LONG, 'Короткий вариант'].map((title) => ({
          key: title,
          title,
          pick: (
            <button type="button" aria-label={`Выбрать: ${title}`}>
              Выбрать
            </button>
          ),
        })),
        buttons: [<button key="staff" type="button">Нужен сотрудник</button>],
      }}
    />,
  );
  // Заголовок варианта переносится по словам и не сидит внутри кнопки с whitespace-nowrap.
  const row = /<li[^>]*>(.*?)<\/li>/.exec(markup)?.[1] ?? '';
  expect(row).toMatch(new RegExp(`<span class="[^"]*break-words[^"]*">${LONG}</span>`));
  expect(row).toContain(`aria-label="Выбрать: ${LONG}"`);
  expect(row).toMatch(/>Выбрать<\/button>/);
  expect(markup).toContain('role="group" aria-label="Помог ли ответ"');
  expect(markup).toContain('data-testid="tez-actions"');
  expect(markup).toContain('Ответ подготовлен AI по базе решений');
});

test('Д9: один вид сообщения Теза: подпись, знак через TezMark, тело на мягкой подложке, отметка автора ai', () => {
  const markup = html(
    <TezMessageView
      kind="answer"
      when="17 декабря, 10:00"
      labels={labels}
      body={{ kind: 'answer', solution: { intro: 'Похоже, вам поможет это решение.', notes: ['Машинный перевод решения.'], title: 'Заголовок решения', locale: 'ru', steps: <p>Шаг</p>, link: null } }}
      actions={null}
    />,
  );
  expect(markup).toMatch(/<article [^>]*data-author="ai"/);
  expect(markup).toContain('data-message-kind="answer"');
  expect(markup).toContain('data-testid="tez-message"');
  expect(markup).toContain('data-tez=');
  expect(markup).toContain('Тез · AI-ассистент');
  expect(markup).toMatch(/<h3 class="[^"]*break-words[^"]*" lang="ru">Заголовок решения<\/h3>/);
  expect(markup).toContain('data-testid="tez-steps"');
  expect(markup).toContain('rounded-card bg-card-soft');
  expect(markup).not.toContain('tez-actions');
  // Решение снято с публикации: одна строка без заголовка и шагов.
  const withdrawn = html(<TezMessageView kind="answer" when="" labels={labels} body={{ kind: 'answer', solution: null }} actions={null} />);
  expect(withdrawn).toContain('data-testid="tez-withdrawn"');
  // Передача: срок и вопросы из идентификаторов, без подписи "Ответ подготовлен AI".
  const handoff = html(<TezMessageView kind="handoff" when="" labels={labels} body={{ kind: 'handoff', due: 'Сотрудник ответит до 12:00.', questions: ['Какая версия?'] }} actions={null} />);
  expect(handoff).toContain('data-testid="tez-due"');
  expect(handoff).toContain('<li>Какая версия?</li>');
  expect(handoff).not.toContain('Ответ подготовлен AI');
});

test('Д9: портал и виджет рисуют сообщение Теза общим компонентом; в виджете отправка видна только у нажатой кнопки', () => {
  const portal = readFileSync('src/app/[locale]/(portal)/tickets/[number]/AiMessage.tsx', 'utf8');
  const widget = readFileSync('src/ui/widget/TezMessage.tsx', 'utf8');
  for (const source of [portal, widget]) {
    expect(source).toContain('<TezMessageView');
    // Своей разметки подписи и знака Теза больше нет.
    expect(source).not.toContain('<TezMark');
  }
  expect(widget).not.toMatch(/disabled=\{busy\}/);
  expect(widget).toMatch(/aria-busy/);
});
