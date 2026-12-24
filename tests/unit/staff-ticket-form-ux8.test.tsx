import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// Обращение за клиента (аудит удобства 06.12.2026, Р-8; план UX8, решение 7): главное сверху (организация, автор,
// тема, описание, файлы), остальное под "Подробнее" со значениями по умолчанию; автор выбирается явно, без
// подстановки первого участника; поиск автора по имени, почте и телефону в уже загруженном списке.

vi.mock('@/app/[locale]/(agent)/agent/tickets/new/actions', () => ({ createForClientAction: async () => null, loadMoreAuthors: async () => null }));

const { StaffTicketForm } = await import('@/app/[locale]/(agent)/agent/tickets/new/StaffTicketForm');
const { filterAuthors } = await import('@/app/[locale]/(agent)/agent/tickets/new/author-filter');

const members = [
  { value: 'u1', name: 'Алишер Каримов', email: 'alisher@acme.test', phone: '+998901234517' },
  { value: 'u2', name: 'Дильноза', email: null, phone: '+998 93 *** ** 42' },
  { value: 'u3', name: 'Тимур', email: 'timur@acme.test', phone: null },
];

const option = (value: string) => ({ value, label: value });
const labels = {
  workspace: {
    assignee: 'Исполнитель', self: 'Назначить себе', unassigned: 'Без исполнителя', routing: 'Назначение',
    visibility: 'Доступ', attachments: 'Вложения', placeholder: 'Опишите проблему', authorHint: 'Имя, почта или телефон',
    noMatches: 'Нет совпадений', choose: 'Выбрать', failed: 'Удалите файл с ошибкой', saved: 'Черновик восстановлен',
    change: 'Изменить', defaultPriority: 'По влиянию', confirmed: 'Подтверждён', subject: 'Тема', leave: 'Сменить организацию?', personal: 'Личное', load: 'Ещё участники', loadError: 'Повторите загрузку',
  },
  author: 'От чьего имени',
  authorSearch: 'Поиск участника',
  authorChoose: 'Выберите участника',
  authorRequired: 'Выберите, от чьего имени обращение.',
  authorFound: 'Найдено: {count}',
  required: 'обязательно',
  more: 'Подробнее',
  intake: 'Откуда пришло',
  intakeChoose: 'Выберите канал',
  intakeHint: 'Отметка для сводки пилота.',
  type: 'Тип',
  impact: 'Влияние на работу',
  priority: 'Приоритет',
  priorityByImpact: 'По влиянию',
  title: 'Тема',
  titleHint: 'Можно не заполнять.',
  description: 'Что случилось',
  module: 'Модуль',
  moduleNone: 'Не указан',
  visibility: 'Кто видит',
  locale: 'Язык ответов клиенту',
  submit: 'Создать обращение',
  sending: 'Создаём...',
  busy: 'Файлы загружаются',
  files: { add: 'Добавить файл', hint: '', remove: 'Убрать {name}', uploading: '{name}', ready: 'Готово', failed: 'Ошибка', errors: {} },
};

const render = (extra: { callId?: string; defaultAuthor?: string; next?: string | null } = {}) =>
  renderToStaticMarkup(
    <StaffTicketForm
      organization={<h2>ACME</h2>}
      orgId="o1"
      userId="u1"
      members={members}
      next={null}
      assignees={[{ value: 'u1', label: 'Рустам' }, { value: 'u4', label: 'Камила' }]}
      priorityByImpact={{ minor: 'p3', blocker: 'p1' }}
      intakeChannels={['telegram', 'phone'].map(option)}
      types={['bug', 'question'].map(option)}
      impacts={['minor', 'blocker'].map(option)}
      priorities={['p1', 'p2'].map(option)}
      modules={[option('m1')]}
      visibilities={['org', 'private'].map(option)}
      locales={['ru', 'en'].map(option)}
      defaultLocale="ru"
      accept=".png"
      maxFiles={10}
      labels={labels}
      {...extra}
    />,
  );

const at = (html: string, needle: string) => {
  const index = html.indexOf(needle);
  expect(index, needle).toBeGreaterThan(-1);
  return index;
};

test('порядок: автор, тема, описание, файлы; канал, тип, влияние, приоритет, модуль, видимость и язык под "Подробнее"', () => {
  const html = render({ callId: 'c1' });
  const details = at(html, '<details');
  expect(at(html, 'name="authorId"')).toBeLessThan(at(html, 'name="title"'));
  expect(at(html, 'name="title"')).toBeLessThan(at(html, 'name="description"'));
  expect(at(html, 'name="description"')).toBeLessThan(at(html, 'Добавить файл'));
  expect(at(html, 'Добавить файл')).toBeLessThan(details);
  expect(html.slice(details)).toContain('<summary');
  expect(html.slice(details)).toContain('Подробнее');
  for (const name of ['intakeChannel', 'type', 'impact', 'priority', 'moduleId', 'visibility', 'locale']) expect(at(html, `name="${name}"`), name).toBeGreaterThan(details);
  // Раздел свёрнут: значения по умолчанию прежние, звонок даёт канал "телефон".
  expect(html).not.toMatch(/<details[^>]*open/);
  expect(html).toMatch(/<option value="phone" selected="">/);
  expect(html).toMatch(/<option value="bug" selected="">/);
  expect(html).toMatch(/<option value="minor" selected="">/);
  expect(html).toMatch(/<option value="org" selected="">/);
  expect(html).toMatch(/<option value="ru" selected="">/);
});

test('без звонка канал обязателен и значения по умолчанию нет: поле стоит в главной части, не под "Подробнее"', () => {
  const html = render();
  expect(at(html, 'name="intakeChannel"')).toBeLessThan(at(html, '<details'));
  expect(at(html, 'name="authorId"')).toBeLessThan(at(html, 'name="intakeChannel"'));
  expect(at(html, 'name="intakeChannel"')).toBeLessThan(at(html, 'name="description"'));
});

test('автор не подставляется молча: без подсказки выбрана пустая строка "Выберите участника", поле обязательное', () => {
  const html = render();
  const select = /<select[^>]*name="authorId"[^>]*>/.exec(html)?.[0] ?? '';
  expect(select).toContain('required');
  expect(html).toMatch(/<option value="" disabled="" selected="">Выберите участника<\/option>/);
  for (const value of ['u1', 'u2', 'u3']) expect(html).not.toMatch(new RegExp(`<option value="${value}" selected`));
  // Подсказка звонка выбирает своего участника, чужой идентификатор не подставляется.
  expect(render({ defaultAuthor: 'u2' })).toMatch(/<option value="u2" selected="">/);
  expect(render({ defaultAuthor: 'чужой' })).toMatch(/<option value="" disabled="" selected="">/);
});

test('поиск автора связан с полем, в подписи участника имя, почта и телефон', () => {
  const html = render();
  expect(html).toMatch(/<input[^>]*type="search"[^>]*aria-label="Поиск участника"[^>]*aria-controls="new-author"/);
  expect(html).toContain('Алишер Каримов (alisher@acme.test, +998901234517)');
  expect(html).toContain('Тимур (timur@acme.test)');
  expect(html).toContain('Дильноза (+998 93 *** ** 42)');
});

test('обязательные поля отмечены видимо: автор, канал без звонка и описание; тема и файлы нет', () => {
  const html = render();
  const label = (id: string) => new RegExp(`<label[^>]*for="${id}"[^>]*>(.*?)</label>`).exec(html)?.[1] ?? '';
  for (const id of ['new-author', 'new-intake', 'new-description']) expect(label(id), id).toContain('обязательно');
  expect(label('new-title')).not.toContain('обязательно');
});

test('фильтр автора: имя и почта без учёта регистра, телефон по цифрам, выбранный участник остаётся в списке', () => {
  expect(filterAuthors(members, '', '').map((m) => m.value)).toEqual(['u1', 'u2', 'u3']);
  expect(filterAuthors(members, 'алишер', '').map((m) => m.value)).toEqual(['u1']);
  expect(filterAuthors(members, 'TIMUR@', '').map((m) => m.value)).toEqual(['u3']);
  expect(filterAuthors(members, '90 123-45', '').map((m) => m.value)).toEqual(['u1']);
  expect(filterAuthors(members, '+998 (90) 1234517', '').map((m) => m.value)).toEqual(['u1']);
  // Маска номера (первая и вторая линия видят номер частично): ищутся видимые цифры.
  expect(filterAuthors(members, '42', '').map((m) => m.value)).toEqual(['u2']);
  expect(filterAuthors(members, '99893', '').map((m) => m.value)).toEqual(['u2']);
  // Скрытые цифры маски не угадываются.
  expect(filterAuthors(members, '9934', '').map((m) => m.value)).toEqual([]);
  expect(filterAuthors(members, 'нет такого', '').map((m) => m.value)).toEqual([]);
  expect(filterAuthors(members, 'нет такого', 'u3').map((m) => m.value)).toEqual(['u3']);
});

test('назначение доступно до раскрытия деталей и по умолчанию обращение остаётся в очереди', () => {
  const html = render();
  const select = /<select[^>]*name="assigneeId"[^>]*>(.*?)<\/select>/.exec(html)?.[0] ?? '';
  expect(select).toContain('<option value="" selected="">Без исполнителя</option>');
  expect(select).toContain('Камила');
  expect(select).not.toContain('required');
  expect(html).toContain('Назначить себе');
  expect(html).toContain('data-priority="p3"');
  expect(html).toContain('Вложения');
});

test('подгрузка участников доступна лишь при наличии следующей страницы', () => {
  expect(render()).not.toContain('Ещё участники');
  expect(render({ next: 'key' })).toContain('Ещё участники');
});

test('вторая страница дополняет список без дублей при изменении имени', async () => {
  const { appendAuthors } = await import('@/app/[locale]/(agent)/agent/tickets/new/author-filter');
  const updated = { ...members[1]!, name: 'Новое имя' };
  const additional = { ...members[0]!, value: 'u4' };
  expect(appendAuthors(members, [updated, additional])).toEqual([members[0], updated, members[2], additional]);
});
