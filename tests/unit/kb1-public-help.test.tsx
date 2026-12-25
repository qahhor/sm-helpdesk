import { readFileSync } from 'node:fs';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { TEZ_POSES } from '@/ui/brand/tez-assets';
import { TezMark } from '@/ui/brand/TezMark';
import { EmptyState } from '@/ui/components/EmptyState';
import { SectionLabel } from '@/ui/components/typography';
import { AnswerCard, type AnswerCardLabels } from '@/ui/kb/AnswerCard';
import { type AnswerState, type ResultsState, SearchResultsView, type SearchResultsLabels } from '@/ui/kb/SearchResults';
import { type KbCard, signInTicketPath } from '@/ui/kb/search-client';
import { TezThinking } from '@/ui/kb/TezThinking';
import { ArticleActions } from '@/ui/reader/ArticleActions';
import { FeedbackDone } from '@/ui/reader/FeedbackForm';
import { PopularList, WhatsNew } from '@/ui/reader/HomeBlocks';
import { ReaderFooter } from '@/ui/reader/ReaderFooter';
import { VisitorAsk } from '@/ui/reader/VisitorAsk';

// Открытая справка, первая очередь исправлений (план KB1, части а, б, в и д; решение 0327). Тез по правилам 8.13
// (UX-B-01..UX-B-04), место ответа AI над списком, обращение посетителя через вход, главная по макету 18.9, ссылки
// статьи и подвал справки. Без браузера: разметка компонентов и страниц по состоянию.

// Ссылка портала читает язык из адреса через хуки Next.js: в модульных тестах она обычная ссылка.
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, ...props }: ComponentProps<'a'> & { href: string }) => <a href={href} {...props} />,
}));

const html = (node: React.ReactElement) => renderToStaticMarkup(node);
/** Все классы анимации в разметке: каждый должен стоять за вариантом motion-safe (UX-B-03). */
const animations = (markup: string) => [...markup.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1]!.split(/\s+/)).filter((c) => c.includes('animate-'));

// ---------------------------------------------------------------------------------------------------------------------
// KB1-а: Тез
// ---------------------------------------------------------------------------------------------------------------------

test('позы "крылья сложены" и "взмах" из пакета бренда, файл выбирает только TezMark', () => {
  expect(TEZ_POSES).toMatchObject({ virazh: 'pose-virazh.svg', krylyaSlozheny: 'pose-krylya-slozheny.svg', vzmah: 'pose-vzmah.svg' });
  const folded = html(<TezMark size={96} pose="krylyaSlozheny" />);
  expect(folded).toContain('src="/brand/tez/pose-krylya-slozheny.svg"');
  expect(folded).toContain('data-pose="krylyaSlozheny"');
  expect(html(<TezMark size={32} pose="vzmah" />)).toContain('src="/brand/tez/pose-vzmah.svg"');
});

test('движение Теза только с motion-safe: цикл "Думает" и один взмах "Помогло"', () => {
  // "Думает" собран из слоёв (план U2, шаг U2-1): Тез покачивается, крылья машут; всё только с motion-safe.
  const thinking = html(<TezMark size={32} pose="vzmah" motion="thinking" />);
  expect(animations(thinking).sort()).toEqual(['motion-safe:animate-tez-think', 'motion-safe:animate-tez-wing-left', 'motion-safe:animate-tez-wing-right'].sort());
  const once = html(<TezMark size={24} motion="once" />);
  expect(animations(once)).toEqual(['motion-safe:animate-tez-wave']);
  expect(animations(html(<TezMark size={24} />))).toEqual([]);
  // Токены движения в слое 3: один цикл "Думает" бесконечен, взмах после "Помогло" один раз.
  const tokens = readFileSync('src/ui/tokens.css', 'utf8');
  expect(tokens).toMatch(/--animate-tez-think: tez-flap [^;]* infinite;/);
  expect(tokens).toMatch(/--animate-tez-wave: tez-flap [^;]* 1;/);
  expect(tokens).toContain('@keyframes tez-flap');
  // Тез не поворачивается и не отражается (гид бренда).
  expect(/@keyframes tez-flap[^@]*(rotate|scaleX|scale\()/.test(tokens)).toBe(false);
});

test('"Тез думает": Тез 32 в позе взмах и три точки, движение только motion-safe, без своей живой области', () => {
  const markup = html(<TezThinking labels={{ title: 'Тез готовит ответ', hint: 'Читаю статьи справки.' }} />);
  expect(markup).toContain('data-testid="tez-thinking"');
  expect(markup).toContain('data-pose="vzmah"');
  // Тез 32 из слоёв (план U2, шаг U2-1): покачивание, два крыла и три точки.
  expect(markup).toMatch(/data-tez-layers="" class="[^"]*size-8/);
  expect(markup).toContain('Тез готовит ответ');
  expect((markup.match(/data-dot=""/g) ?? []).length).toBe(3);
  const used = animations(markup);
  expect(used.length).toBe(6);
  expect(used.every((c) => c.startsWith('motion-safe:'))).toBe(true);
  // На странице поиска одна живая область (находка U-I1): ожидание её не добавляет.
  expect(markup).not.toMatch(/role="status"|aria-live/);
});

const answerLabels: AnswerCardLabels = {
  title: 'Ответ',
  assistant: 'Тез · AI-ассистент',
  badge: 'подготовлен по статьям',
  more: 'Показать полностью',
  leads: { direct_answer: 'Вот ответ.', steps: 'Вот что нужно сделать.', closest_match: 'Ближе всего.' },
  source: 'Источник',
  summary: 'Коротко',
  view: { warning: 'Внимание', info: 'Заметка', step: (n) => `Шаг ${n}` },
};

const card = (number: number, over: Partial<KbCard> = {}): KbCard => ({ number, slug: `a${number}`, title: `Статья ${number}`, summary: '', locale: 'ru', type: 'faq', section: null, updatedOn: null, ...over });
const paragraph = (id: string, text: string) => ({ type: 'paragraph', attrs: { id }, content: [{ type: 'text', text }] }) as never;

test('ответ AI подписан значком Теза 24 и "Тез · AI-ассистент" рядом с "подготовлен по статьям" (UX-B-02)', () => {
  const markup = html(
    <AnswerCard answer={{ leadId: 'steps', blocks: [{ article: 1, block: paragraph('p1', 'Откройте Кассу') }], sources: [card(1)] }} labels={answerLabels} articleHref={() => '/ru/kb/a/1-a1'} imageHref={() => ''} />,
  );
  const header = /<div[^>]*data-testid="kb-answer-head"[\s\S]*?<\/div><\/div>/.exec(markup)?.[0] ?? '';
  expect(header).toContain('data-tez="icon"');
  expect(header).toContain('width="24"');
  expect(header).toContain('Тез · AI-ассистент');
  expect(header).toContain('подготовлен по статьям');
  // Значок не крупный Тез (UX-B-04) и неподвижен, пока ответ показан (состояние "Отвечает").
  expect(animations(markup)).toEqual([]);
});

test('EmptyState показывает крупного Теза в позе под смысл экрана', () => {
  const markup = html(<EmptyState kind="no-results" withTez tezPose="krylyaSlozheny" title="Ничего не нашлось" text="Попробуйте другие слова." />);
  expect(markup).toContain('data-empty="no-results"');
  expect(markup).toContain('data-pose="krylyaSlozheny"');
  expect(markup).toContain('width="96"');
  // Без позы прежний основной Тез.
  expect(html(<EmptyState withTez title="Пусто" text="Нет." />)).not.toContain('data-pose');
});

test('после "Да" один взмах Теза 24, после "Нет" без движения и с предложением обращения', () => {
  const good = html(<FeedbackDone step="good" text="Спасибо за оценку." live />);
  expect(good).toContain('data-tez="icon"');
  expect(animations(good)).toEqual(['motion-safe:animate-tez-wave']);
  expect(good).toContain('role="status"');
  const already = html(<FeedbackDone step="already" text="Вы уже оценили эту статью." live={false} />);
  expect(animations(already)).toEqual([]);
  expect(already).not.toContain('role="status"');
  const bad = html(<FeedbackDone step="bad" text="Спасибо. Мы проверим статью." live={false} after={<button type="button">Создать обращение</button>} />);
  expect(animations(bad)).toEqual([]);
  expect(bad).toContain('Создать обращение');
});

// ---------------------------------------------------------------------------------------------------------------------
// KB1-б: место ответа и обращение посетителя
// ---------------------------------------------------------------------------------------------------------------------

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
  status: { answerReady: 'Ответ готов.', noAnswer: 'Ответа нет, ниже статьи по запросу.', found: { one: 'Найдена {n} статья.', few: 'Найдено {n} статьи.', many: 'Найдено {n} статей.', other: 'Найдено {n} статьи.' } },
  rating: { question: 'Ответ помог?', yes: 'Да', no: 'Нет', thanks: 'Спасибо за оценку.', failed: 'Не получилось отправить.', limited: 'Слишком много оценок.' },
  answer: { ...answerLabels, view: { warning: 'Внимание', info: 'Заметка', step: 'Шаг {n}' } },
};

const done = (n: number): ResultsState => ({ state: 'done', articles: Array.from({ length: n }, (_, i) => card(i + 1)), logId: null });
const answered: AnswerState = {
  state: 'answered',
  answerId: '019ab8c0-0000-7000-8000-000000000001',
  pollToken: 'token',
  data: { leadId: 'steps', blocks: [{ article: 1, block: paragraph('p1', 'Откройте Кассу') }], sources: [card(1)] },
};
const view = (results: ResultsState | { state: 'loading' }, answer: AnswerState, zone: 'site' | 'portal' = 'site', q = 'как закрыть смену') =>
  html(<SearchResultsView q={q} zone={zone} locale="ru" labels={labels} results={results} answer={answer} rating="idle" botSlot={<div data-testid="kb-bot-check" />} />);
/** Класс элемента с этим data-testid. */
const classOf = (markup: string, id: string) => new RegExp(`<[a-z]+[^>]*data-testid="${id}"[^>]*>`).exec(markup)?.[0].match(/class="([^"]*)"/)?.[1];

test('место ответа над списком с первой отрисовки: Тез думает, пока ищутся статьи и готовится ответ', () => {
  for (const results of [{ state: 'loading' } as const, done(3)]) {
    const markup = view(results, results.state === 'loading' ? { state: 'none' } : { state: 'waiting' });
    expect(markup).toContain('data-testid="kb-answer-slot"');
    expect(markup).toContain('data-testid="tez-thinking"');
    // Проверка "не робот" стоит внутри места ответа: её появление не двигает список.
    expect(/data-testid="kb-answer-slot"[\s\S]*?<\/section>/.exec(markup)?.[0]).toContain('data-testid="kb-bot-check"');
  }
  // Запрос короче двух знаков: ничего не ищется, места нет.
  expect(view({ state: 'loading' }, { state: 'none' }, 'site', 'я')).not.toContain('kb-answer-slot');
});

test('ответ встаёт в место той же высоты: тело ответа и тело ожидания одного размера', () => {
  const waiting = view(done(3), { state: 'waiting' });
  const ready = view(done(3), answered);
  // Высота токеном слоя 3 (HDA2, Д6): h-answer-body.
  const height = (markup: string) => classOf(markup, 'kb-answer-body')?.match(/(?:^|\s)(h-[a-z0-9-]+)(?:\s|$)/)?.[1];
  expect(height(waiting)).toMatch(/^h-[a-z0-9-]+$/);
  expect(height(ready)).toBe(height(waiting));
  expect(classOf(ready, 'kb-answer-body')).toContain('overflow-hidden');
  // Подписи, источник и оценка на тех же строках: строка оценки в ожидании занята невидимым местом.
  expect(classOf(waiting, 'kb-answer-head')).toBe(classOf(ready, 'kb-answer-head'));
  expect(ready.indexOf('kb-answer')).toBeLessThan(ready.indexOf('kb-search-articles'));
});

test('ответа нет: место сворачивается в одну строку над списком, Теза и проверки нет', () => {
  const markup = view(done(5), { state: 'missing' });
  expect(markup).toContain('data-testid="kb-answer-none"');
  expect(markup).toContain('Ответа нет, ниже статьи по запросу.');
  expect(markup).not.toContain('tez-thinking');
  expect(markup).not.toContain('kb-bot-check');
  expect(classOf(markup, 'kb-answer-none')).toContain('min-h-target');
});

test('пустой поиск: EmptyState "ничего не найдено" с крупным Тезом "крылья сложены", один крупный Тез', () => {
  const markup = view(done(0), { state: 'none' });
  expect(markup).toContain('data-testid="kb-search-empty"');
  expect(markup).toContain('data-empty="no-results"');
  expect(markup).toContain('data-pose="krylyaSlozheny"');
  expect((markup.match(/data-tez="main"/g) ?? []).length).toBe(1);
  expect(markup).not.toContain('kb-answer-slot');
});

test('посетитель: "Создать обращение" ведёт на вход с возвратом в форму с вопросом, под кнопкой строка о входе', () => {
  expect(signInTicketPath('ru', 'как закрыть смену')).toBe(`/ru/login?next=${encodeURIComponent('/ru/tickets/new?q=%D0%BA%D0%B0%D0%BA+%D0%B7%D0%B0%D0%BA%D1%80%D1%8B%D1%82%D1%8C+%D1%81%D0%BC%D0%B5%D0%BD%D1%83')}`);
  expect(signInTicketPath('uz')).toBe(`/uz/login?next=${encodeURIComponent('/uz/tickets/new')}`);
  const site = view(done(1), { state: 'missing' });
  const ask = /data-testid="kb-search-ask"[\s\S]*?<\/section>/.exec(site)?.[0] ?? '';
  expect(ask).toContain(`href="${signInTicketPath('ru', 'как закрыть смену').replaceAll('&', '&amp;')}"`);
  expect(ask).toContain('>Создать обращение<');
  expect(ask).toContain('Нужен вход в кабинет Smartup');
  // Кабинет: клиент уже вошёл, ссылка прямо в форму и без строки о входе.
  const portal = view(done(1), { state: 'missing' }, 'portal');
  expect(portal).toContain('href="/ru/tickets/new?q=');
  expect(portal).not.toContain('Нужен вход в кабинет Smartup');
});

test('VisitorAsk: прежняя подпись кнопки, строка о входе под ней', () => {
  const markup = html(<VisitorAsk href="/ru/login?next=%2Fru%2Ftickets%2Fnew" label="Создать обращение" note="Нужен вход в кабинет Smartup" />);
  expect(markup).toMatch(/<a [^>]*href="\/ru\/login\?next=%2Fru%2Ftickets%2Fnew"[^>]*>Создать обращение<\/a>/);
  expect(markup.indexOf('Нужен вход')).toBeGreaterThan(markup.indexOf('Создать обращение'));
});

// ---------------------------------------------------------------------------------------------------------------------
// KB1-в: главная по макету 18.9
// ---------------------------------------------------------------------------------------------------------------------

test('"Популярное": список статей открытой справки, без блока при пустом списке', () => {
  const markup = html(<PopularList title="Популярное" items={[{ href: '/ru/kb/a/7-zakaz', title: 'Как создать заказ', summary: 'Коротко' }]} />);
  expect(markup).toContain('data-testid="reader-popular"');
  expect(markup).toMatch(/<h2[^>]*>Популярное<\/h2>/);
  expect(markup).toContain('href="/ru/kb/a/7-zakaz"');
  expect(html(<PopularList title="Популярное" items={[]} />)).toBe('');
});

test('"Что нового": два последних выпуска и ссылка "Все релизы"', () => {
  const items = [
    { href: '/ru/releases/5.13', version: '5.13', date: '02.12.2026', title: 'Заказы с телефона' },
    { href: '/ru/releases/5.12', version: '5.12', date: '04.11.2026', title: 'Склад' },
  ];
  const markup = html(<WhatsNew title="Что нового" releaseLabel="Версия {version} от {date}" all={{ href: '/ru/releases', label: 'Все релизы' }} items={items} />);
  expect(markup).toContain('data-testid="reader-whats-new"');
  expect(markup).toMatch(/<h2[^>]*>Что нового<\/h2>/);
  expect((markup.match(/href="\/ru\/releases\/5\.1\d"/g) ?? []).length).toBe(2);
  expect(markup).toContain('href="/ru/releases"');
  expect(markup).toContain('Все релизы');
});

test('заголовок группы через общий компонент шкалы, а не вручную на страницах справки', () => {
  const markup = html(<SectionLabel id="x">Разделы</SectionLabel>);
  expect(markup).toMatch(/^<h2 [^>]*class="[^"]*text-label[^"]*uppercase/);
  for (const file of [
    'src/app/[locale]/(public)/kb/page.tsx',
    'src/app/[locale]/(public)/kb/a/[ref]/page.tsx',
    'src/app/[locale]/(public)/kb/s/[ref]/page.tsx',
    'src/ui/kb/SearchResults.tsx',
    'src/ui/kb/AnswerCard.tsx',
  ])
    expect(readFileSync(file, 'utf8'), file).not.toContain('font-semibold uppercase');
});

// ---------------------------------------------------------------------------------------------------------------------
// KB1-д: ссылки статьи и подвал
// ---------------------------------------------------------------------------------------------------------------------

test('открытая статья: версия для печати, Markdown только в <link rel="alternate">, без "Скачать через кабинет"', () => {
  const markup = html(<ArticleActions printHref="/ru/kb/a/7-zakaz/print" printLabel="Версия для печати" markdownHref="/ru/kb/a/7-zakaz.md" />);
  expect(markup).toContain('<link rel="alternate" type="text/markdown" href="/ru/kb/a/7-zakaz.md"/>');
  expect(markup).toMatch(/<a [^>]*href="\/ru\/kb\/a\/7-zakaz\/print"[^>]*>.*Версия для печати<\/a>/);
  expect((markup.match(/<a /g) ?? []).length).toBe(1);
  for (const file of ['src/app/[locale]/(public)/kb/a/[ref]/page.tsx', 'src/app/[locale]/(public)/kb/s/[ref]/page.tsx']) {
    const source = readFileSync(file, 'utf8');
    expect(source, file).not.toContain('export.inCabinet');
    expect(source, file).not.toContain("t('markdown')");
  }
});

test('подвал справки: "Не нашли ответ?" прячется там, где он в теле, контакты, политика и релизы всегда', () => {
  const footerLabels = {
    ask: { title: 'Не нашли ответ?', button: 'Создать обращение', note: 'Нужен вход в кабинет Smartup' },
    label: 'Контакты справки',
    phoneLabel: 'Телефон поддержки',
    phone: '+998 71 203-03-05',
    site: 'smartup24.com',
    privacy: 'Политика обработки данных',
    releases: 'Что нового',
  };
  const markup = html(<ReaderFooter locale="ru" policy labels={footerLabels} />);
  const ask = /<div[^>]*data-testid="reader-ask"[^>]*>/.exec(markup)?.[0] ?? '';
  expect(ask).toContain('group-has-[[data-own-ask]]/reader:hidden');
  expect(markup).toContain(`href="${signInTicketPath('ru')}"`);
  expect(markup).toContain('Нужен вход в кабинет Smartup');
  const contacts = /<nav[^>]*data-testid="reader-footer"[\s\S]*<\/nav>/.exec(markup)?.[0] ?? '';
  expect(contacts).not.toContain('hidden');
  expect(contacts).toContain('href="tel:+998712030305"');
  expect(contacts).toContain('+998 71 203-03-05');
  expect(contacts).toContain('href="https://smartup24.com"');
  expect(contacts).toContain('href="/ru/legal/privacy"');
  expect(contacts).toContain('href="/ru/releases"');
  // Политика не утверждена: ссылки нет (раздел 14.6 ТЗ, решение 0017).
  expect(html(<ReaderFooter locale="ru" policy={false} labels={footerLabels} />)).not.toContain('/legal/privacy');
});
