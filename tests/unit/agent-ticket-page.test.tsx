import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, test, vi } from 'vitest';

// Страница обращения сотрудника, шаг U1-3 (план U1, решение 5; решение 0300): основная кнопка шапки по статусу и
// правам, состав трёх разделов правой колонки, поля без "Применить" с запасной кнопкой без скриптов, одно действие
// сохранения поля с проверкой данных схемой.

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, ...props }: ComponentProps<'a'> & { href: string }) => <a href={href} {...props} />,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock('@/modules/hdu/api', () => ({ requireStaffActor: vi.fn(async () => ({ actor: { type: 'staff' } })) }));
vi.mock('@/modules/hdt/api', () => {
  class HdtError extends Error {
    constructor(public code: string) {
      super(code);
    }
  }
  return {
    assignTicket: vi.fn(),
    setTicketType: vi.fn(),
    setTicketModule: vi.fn(),
    setPriority: vi.fn(),
    isHdtError: (error: unknown) => error instanceof HdtError,
    HdtError,
  };
});

const { assigneeChoice, canTakeTicket, primaryTicketAction, statusMenuTransitions, SIDE_SECTIONS, SIDE_BLOCKS, ticketContextLines, sideSectionKey } = await import('@/app/[locale]/(agent)/agent/tickets/[number]/ticket-layout');
const { solutionInsertText } = await import('@/app/[locale]/(agent)/agent/tickets/[number]/insert-text');
const { saveTicketFieldAction } = await import('@/app/[locale]/(agent)/agent/tickets/[number]/field-actions');
const { AutoSaveSelect } = await import('@/app/[locale]/(agent)/agent/tickets/[number]/AutoSaveSelect');
const { PriorityField } = await import('@/app/[locale]/(agent)/agent/tickets/[number]/PriorityField');
const { SnoozeControl } = await import('@/app/[locale]/(agent)/agent/tickets/[number]/SnoozeControl');
const { CollapsibleSection } = await import('@/ui/components/CollapsibleSection');
const { DisclosureMenu } = await import('@/ui/components/DisclosureMenu');
const hdt = await import('@/modules/hdt/api');

const DEV = ['agent_l2', 'care', 'admin'] as const;
const take = (over: Partial<Parameters<typeof canTakeTicket>[0]> = {}) =>
  canTakeTicket({ canWrite: true, me: 'u1', assigneeId: null, line: 'l1', role: 'agent_l1', developmentRoles: DEV, ...over });

beforeEach(() => vi.clearAllMocks());

// --- Поле "Исполнитель" (MR1, пункт А) ---

test('обращение второй линии: первой линии поле только для чтения, в списке второй линии нет первой линии', () => {
  const staff = [
    { userId: 'a', name: 'Первая', role: 'agent_l1' as const },
    { userId: 'b', name: 'Вторая', role: 'agent_l2' as const },
    { userId: 'c', name: 'Забота', role: 'care' as const },
  ];
  const choice = (over: Partial<Parameters<typeof assigneeChoice>[0]> = {}) =>
    assigneeChoice({ canWrite: true, line: 'l1', role: 'agent_l1', assignable: staff, developmentRoles: DEV, ...over });
  expect(choice()).toEqual({ editable: true, options: staff });
  expect(choice({ line: 'l2' })).toEqual({ editable: false, options: [] });
  expect(choice({ line: 'l2', role: 'agent_l2' })).toEqual({ editable: true, options: [staff[1], staff[2]] });
  expect(choice({ canWrite: false })).toEqual({ editable: false, options: [] });
});

// --- Основная кнопка шапки ---

test('"Взять себе", когда обращение не у этого сотрудника и линия позволяет; product и своё обращение не берут', () => {
  expect(take()).toBe(true);
  expect(take({ assigneeId: 'u2' })).toBe(true);
  expect(take({ assigneeId: 'u1' })).toBe(false);
  // Обращение второй линии берёт вторая линия, care и admin (решение 0031, пункт 15).
  expect(take({ line: 'l2' })).toBe(false);
  expect(take({ line: 'l2', role: 'agent_l2' })).toBe(true);
  expect(take({ canWrite: false, role: 'product' })).toBe(false);
});

test('основная кнопка: "Взять себе" важнее "Решено"; "Решено" только если переход разрешён; иначе кнопки нет', () => {
  expect(primaryTicketAction({ canTake: true, transitions: ['waiting_customer', 'in_development', 'resolved'] })).toBe('take');
  expect(primaryTicketAction({ canTake: false, transitions: ['waiting_customer', 'in_development', 'resolved'] })).toBe('resolve');
  // Новое обращение решить сразу нельзя (таблица 7.2), закрытое тоже.
  expect(primaryTicketAction({ canTake: false, transitions: ['in_progress', 'waiting_customer'] })).toBeNull();
  expect(primaryTicketAction({ canTake: false, transitions: [] })).toBeNull();
});

test('меню "Статус" не повторяет "Решено", когда оно стоит основной кнопкой: форма итога на странице одна', () => {
  expect(statusMenuTransitions(['waiting_customer', 'in_development', 'resolved'], 'resolve')).toEqual(['waiting_customer', 'in_development']);
  expect(statusMenuTransitions(['waiting_customer', 'in_development', 'resolved'], 'take')).toEqual(['waiting_customer', 'in_development', 'resolved']);
  expect(statusMenuTransitions(['closed', 'in_progress'], null)).toEqual(['closed', 'in_progress']);
});

test('у обновления по потоку и поля ответа разные ключи: иначе обновление пересоздаётся на каждом перечитывании', () => {
  // Два одинаковых ключа в одной колонке: React сопоставлял обновление с полем ответа, создавал его заново после
  // каждого перечитывания, и оно снова спрашивало "изменилось ли": страница перечитывалась без конца (U1-3).
  const source = readFileSync(join(process.cwd(), 'src/app/[locale]/(agent)/agent/tickets/[number]/page.tsx'), 'utf8');
  const keys = [...source.matchAll(/\bkey=\{([^}]*\})?[^}]*\}/g)].map((m) => m[0]).filter((key) => key.includes('version'));
  expect(keys.length).toBeGreaterThanOrEqual(2);
  expect(new Set(keys).size).toBe(keys.length);
});

// --- Правая колонка ---

test('правая колонка по макету 8.4 (UX8, Р-2): "Сведения", "Подсказки", "Связи", "Разработка", все открыты, каждый блок один раз', () => {
  expect(SIDE_SECTIONS.map((s: { id: string }) => s.id)).toEqual(['details', 'hints', 'links', 'development']);
  // Клиент, сроки и контекст первыми: первая линия смотрит на них до остального (макет 8.4).
  expect(SIDE_SECTIONS[0].blocks).toEqual(['client', 'sla', 'context', 'work', 'summary']);
  // Похожие и связанные решения первыми, затем подсказка Теза и известная проблема.
  expect(SIDE_SECTIONS[1].blocks).toEqual(['similar', 'relatedSolutions', 'ai', 'knownProblem']);
  expect(SIDE_SECTIONS[2].blocks).toEqual(['tags', 'solution', 'knowledgeMark']);
  // "Разработка" в конце: задача разработки и знания из кода.
  expect(SIDE_SECTIONS[3].blocks).toEqual(['devTask', 'codeKnowledge']);
  // Раскрытие по умолчанию не меняется (решение 0300): все разделы открыты.
  expect(SIDE_SECTIONS.every((s: { defaultOpen: boolean }) => s.defaultOpen)).toBe(true);
  const all = SIDE_SECTIONS.flatMap((s: { blocks: readonly string[] }) => s.blocks);
  // 12 прежних блоков, "Контекст" и "Сводка переписки" (CMP1-1): ни один не потерян и не повторён.
  expect([...all].sort()).toEqual([...SIDE_BLOCKS].sort());
  expect(new Set(all).size).toBe(14);
  expect(sideSectionKey('development')).toBe('hub:ticket-side:development');
});

test('блок "Контекст": поля Smartup в порядке показа и сигнатура ошибки, пустые и не строки не показываются', () => {
  const lines = ticketContextLines({
    context: { errorText: 'ORA-20001: нет остатка', platform: 'Web', version: '5.12', moduleCode: 'anor.warehouse', screen: 'Накладная', errorCode: 'ORA-20001', extra: 'не показывается' },
    errorSignature: 'warehouse:ora-20001',
  });
  expect(lines).toEqual([
    ['moduleCode', 'anor.warehouse'],
    ['screen', 'Накладная'],
    ['version', '5.12'],
    ['platform', 'Web'],
    ['errorCode', 'ORA-20001'],
    ['errorText', 'ORA-20001: нет остатка'],
    ['errorSignature', 'warehouse:ora-20001'],
  ]);
  expect(ticketContextLines({ context: { version: '  ', platform: 7, screen: null }, errorSignature: null })).toEqual([]);
  expect(ticketContextLines({ context: null, errorSignature: null })).toEqual([]);
  expect(ticketContextLines({ context: 'строка', errorSignature: ' ' })).toEqual([]);
  // Сигнатура, совпавшая с кодом ошибки, не повторяется второй строкой.
  expect(ticketContextLines({ context: { errorCode: 'ORA-20001' }, errorSignature: 'ORA-20001' })).toEqual([['errorCode', 'ORA-20001']]);
  expect(ticketContextLines({ context: {}, errorSignature: 'sig-1' })).toEqual([['errorSignature', 'sig-1']]);
});

test('страница: поля контекста только в блоке "Контекст", в "Работе" их больше нет', () => {
  const source = readFileSync(join(process.cwd(), 'src/app/[locale]/(agent)/agent/tickets/[number]/TicketSidebar.tsx'), 'utf8');
  const work = source.slice(source.indexOf('work: ('), source.indexOf('// Боковые блоки берут'));
  expect(work).not.toContain('contextLabels');
  expect(work).not.toContain('data-context');
  const context = source.slice(source.indexOf('context: ('), source.indexOf('work: ('));
  expect(context).toContain('ticketContextLines(');
  expect(context).toContain('data-context=');
});

// --- Вставка решения в ответ (UX8, Р-14) ---

test('вставка решения: заголовок опубликованной версии и ссылка отдельной строкой, без шагов', () => {
  expect(solutionInsertText('Накладная не проводится', 'https://hub.example/ru/help/a/12-nakladnaya')).toBe('Накладная не проводится\nhttps://hub.example/ru/help/a/12-nakladnaya');
  // Пробелы по краям заголовка не попадают в ответ; пустой заголовок даёт только ссылку.
  expect(solutionInsertText('  Касса  ', 'https://hub.example/ru/help/a/3-kassa')).toBe('Касса\nhttps://hub.example/ru/help/a/3-kassa');
  expect(solutionInsertText('', 'https://hub.example/ru/help/a/3-kassa')).toBe('https://hub.example/ru/help/a/3-kassa');
});

test('связанные решения передают во вставку заголовок статьи из поиска, а не только адрес', () => {
  const source = readFileSync(join(process.cwd(), 'src/app/[locale]/(agent)/agent/tickets/[number]/RelatedSolutions.tsx'), 'utf8');
  expect(source).toMatch(/solutionInsertText\(item\.title,/);
});

test('"Ответ из решения" стоит рядом со вставкой ссылки и только там, где ссылку можно вставить (CMP1-1, часть А)', () => {
  const dir = join(process.cwd(), 'src/app/[locale]/(agent)/agent/tickets/[number]');
  const related = readFileSync(join(dir, 'RelatedSolutions.tsx'), 'utf8');
  const insert = related.indexOf('<InsertSolutionLink');
  const draft = related.indexOf('<ReplyFromSolution');
  expect(insert).toBeGreaterThan(0);
  expect(draft).toBeGreaterThan(insert);
  // Внутреннее и фрагмент для AI отсекаются раньше: обе кнопки в одной ветке после проверки аудитории и вида.
  expect(related.slice(insert, draft)).not.toMatch(/\) : |\? \(/);
  // Черновик не отправляется сам: кнопка только вставляет текст в поле ответа.
  const button = readFileSync(join(dir, 'ReplyFromSolution.tsx'), 'utf8');
  expect(button).toContain('COMPOSER_INSERT');
  expect(button).not.toMatch(/staffMessageAction|postStaffMessage/);
});

test('перевод ответа (CMP1-1, часть В): кнопки отправки заблокированы, пока перевод не проверен', () => {
  const dir = join(process.cwd(), 'src/app/[locale]/(agent)/agent/tickets/[number]');
  const composer = readFileSync(join(dir, 'Composer.tsx'), 'utf8');
  // В чате после гидратации обе кнопки используют canSend, до неё и в обращении проверяют blocked напрямую.
  expect(composer).toContain('(!internal && translationBlocked)');
  expect(composer.match(/<SubmitButton [^>]*disabled=\{chat && ready \? !canSend : pending \|\| uploading \|\| blocked\}/g)).toHaveLength(2);
  expect(composer).toMatch(/const canSend = [^;]*!blocked;/);
  const field = readFileSync(join(dir, 'ReplyTranslationField.tsx'), 'utf8');
  expect(field).toMatch(/const blocked = translation !== null && \(!reviewed \|\| stale \|\| translation\.text\.trim\(\) === ''\);/);
  expect(field).toContain('name="translationReviewed"');
});

// --- Кнопки отправки (UX8, Р-5) ---

test('на странице обращения нет обычных кнопок отправки: только SubmitButton (блокировка и aria-busy)', () => {
  const dir = join(process.cwd(), 'src/app/[locale]/(agent)/agent/tickets/[number]');
  const plain = readdirSync(dir)
    .filter((file) => file.endsWith('.tsx'))
    .flatMap((file) => [...readFileSync(join(dir, file), 'utf8').matchAll(/<(Button|button)\b[^>]*?type="submit"/g)].map(() => file));
  expect(plain).toEqual([]);
});

test('раздел сворачивается без скриптов (details), заголовок раздела h2 в строке сворачивания', () => {
  const open = renderToStaticMarkup(
    <CollapsibleSection id="details" title="Сведения" defaultOpen storageKey="t:details">
      <p>Клиент</p>
    </CollapsibleSection>,
  );
  expect(open).toMatch(/<details[^>]*open=""[^>]*data-section="details"|<details[^>]*data-section="details"[^>]*open=""/);
  expect(open).toMatch(/<summary[^>]*><h2[^>]*>Сведения<\/h2>/);
  const closed = renderToStaticMarkup(
    <CollapsibleSection id="links" title="Связи" defaultOpen={false} storageKey="t:links">
      <p>Теги</p>
    </CollapsibleSection>,
  );
  expect(closed).not.toContain('open=""');
});

test('меню шапки раскрывается без скриптов: details с кнопкой-сводкой', () => {
  const html = renderToStaticMarkup(
    <DisclosureMenu label="Ещё" name="more">
      <button type="button">Объединить</button>
    </DisclosureMenu>,
  );
  expect(html).toMatch(/<details[^>]*data-menu="more"/);
  expect(html).toMatch(/<summary[^>]*>Ещё/);
  expect(html).toContain('Объединить');
});

// --- Поля без "Применить" ---

const fieldLabels = { save: 'Сохранить', saving: 'Сохраняется', saved: 'Сохранено', errors: { other: 'Не получилось' } };

test('поле исполнителя: без скриптов видна кнопка отправки обычной формы, значение выбрано', () => {
  const html = renderToStaticMarkup(
    <AutoSaveSelect
      field="assignee"
      name="assigneeId"
      id="ctl-assignee"
      label="Исполнитель"
      number={7}
      seen="v1"
      value="u2"
      options={[
        { value: '', label: 'Не назначено' },
        { value: 'u2', label: 'Камила' },
      ]}
      fallbackAction={async () => undefined}
      labels={fieldLabels}
    />,
  );
  expect(html).toMatch(/<option value="u2" selected="">Камила<\/option>/);
  expect(html).toMatch(/<input type="hidden" name="number" value="7"\/>/);
  expect(html).toMatch(/<input type="hidden" name="seen" value="v1"\/>/);
  expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Сохранить<\/button>/);
  expect(html).toContain('role="status"');
});

test('приоритет: без скриптов видны причина и кнопка; неподтверждённый приоритет подтверждается без смены', () => {
  const props = {
    number: 7,
    seen: 'v1',
    current: 'p2',
    options: ['p1', 'p2', 'p3', 'p4'].map((p) => ({ value: p, label: p.toUpperCase() })),
    fallbackAction: async () => undefined,
    labels: { ...fieldLabels, priority: 'Приоритет', reason: 'Причина', reasonHint: 'Нужна при смене', change: 'Сменить приоритет', confirm: 'Подтвердить приоритет', cancel: 'Отмена' },
  };
  const unconfirmed = renderToStaticMarkup(<PriorityField {...props} confirmed={false} />);
  expect(unconfirmed).toContain('id="ctl-reason"');
  expect(unconfirmed).toMatch(/<button[^>]*type="submit"[^>]*>Подтвердить приоритет<\/button>/);
  const confirmed = renderToStaticMarkup(<PriorityField {...props} confirmed />);
  expect(confirmed).toMatch(/<button[^>]*type="submit"[^>]*>Сменить приоритет<\/button>/);
});

test('"Отложить" одним списком вариантов вместо четырёх кнопок; "Вернуть в очередь" только у отложенного', () => {
  const labels = {
    field: 'Отложить',
    presets: { hour: 'На час', tomorrow: 'До завтра', monday: 'До понедельника', custom: 'До даты и времени' },
    until: 'Отложить до даты и времени',
    submit: 'Отложить',
    clear: 'Вернуть в очередь',
  };
  const html = renderToStaticMarkup(<SnoozeControl number={7} seen="v1" snoozed={false} action={async () => undefined} labels={labels} />);
  expect(html.match(/<select/g)).toHaveLength(1);
  expect(html.match(/<option/g)).toHaveLength(4);
  expect(html.match(/type="submit"/g)).toHaveLength(1);
  expect(html).toContain('data-snooze-first');
  // Без скриптов поле даты видно всегда: вариант "до даты" работает обычной формой.
  expect(html).toContain('type="datetime-local"');
  expect(html).not.toContain('Вернуть в очередь');
  expect(renderToStaticMarkup(<SnoozeControl number={7} seen="v1" snoozed action={async () => undefined} labels={labels} />)).toContain('Вернуть в очередь');
});

// --- Действие сохранения поля ---

test('сохранение поля проверяет данные схемой: чужое поле и не число не доходят до модуля', async () => {
  expect(await saveTicketFieldAction({ field: 'status', number: 7, value: 'closed' } as never)).toEqual({ ok: false, code: 'invalid_input' });
  expect(await saveTicketFieldAction({ field: 'type', number: -1, value: 'bug' })).toEqual({ ok: false, code: 'invalid_input' });
  expect(await saveTicketFieldAction({ field: 'type', number: 7, value: 'x'.repeat(200) })).toEqual({ ok: false, code: 'invalid_input' });
  expect(hdt.setTicketType).not.toHaveBeenCalled();
});

test('сохранение поля идёт тем же действием модуля с версией страницы; пустой исполнитель и модуль снимают значение', async () => {
  expect(await saveTicketFieldAction({ field: 'assignee', number: 7, seen: 'v1', value: '' })).toEqual({ ok: true });
  expect(hdt.assignTicket).toHaveBeenCalledWith(expect.anything(), { number: 7, assigneeId: null, seenVersion: 'v1' });
  await saveTicketFieldAction({ field: 'module', number: 7, value: '' });
  expect(hdt.setTicketModule).toHaveBeenCalledWith(expect.anything(), { number: 7, moduleId: null, seenVersion: undefined });
  await saveTicketFieldAction({ field: 'type', number: 7, seen: 'v2', value: 'question' });
  expect(hdt.setTicketType).toHaveBeenCalledWith(expect.anything(), { number: 7, type: 'question', seenVersion: 'v2' });
  await saveTicketFieldAction({ field: 'priority', number: 7, value: 'p1', reason: ' Стоит склад ' });
  expect(hdt.setPriority).toHaveBeenCalledWith(expect.anything(), { number: 7, priority: 'p1', reason: 'Стоит склад', seenVersion: undefined });
});

test('отказ модуля возвращается кодом, а не исключением: поле вернёт прежнее значение и покажет причину', async () => {
  const { HdtError } = hdt as unknown as { HdtError: new (code: string) => Error };
  vi.mocked(hdt.setPriority).mockRejectedValueOnce(new HdtError('reason_required'));
  expect(await saveTicketFieldAction({ field: 'priority', number: 7, value: 'p3', reason: '' })).toEqual({ ok: false, code: 'reason_required' });
  vi.mocked(hdt.assignTicket).mockRejectedValueOnce(new HdtError('changed'));
  expect(await saveTicketFieldAction({ field: 'assignee', number: 7, seen: 'old', value: 'u2' })).toEqual({ ok: false, code: 'changed' });
  vi.mocked(hdt.setTicketType).mockRejectedValueOnce(new Error('db down'));
  await expect(saveTicketFieldAction({ field: 'type', number: 7, value: 'bug' })).rejects.toThrow('db down');
});
