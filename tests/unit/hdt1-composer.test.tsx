import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// Поле ответа сотрудника, план HDT1: видимая подпись по режиму (И5), список шаблонов по "/" как combobox (И4),
// отметка "Черновик не сохранён" при сбое сохранения черновика (К11).

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock('@/app/[locale]/(agent)/agent/tickets/[number]/actions', () => ({
  saveDraftAction: vi.fn(async () => ({ ok: true })),
  staffMessageAction: vi.fn(async () => ({ status: 'idle' })),
}));

const { Composer } = await import('@/app/[locale]/(agent)/agent/tickets/[number]/Composer');
const { TemplatePicker } = await import('@/app/[locale]/(agent)/agent/tickets/[number]/TemplatePicker');
const { DraftMark } = await import('@/app/[locale]/(agent)/agent/tickets/[number]/DraftMark');
const { saveDraftOutcome, templateFieldProps } = await import('@/app/[locale]/(agent)/agent/tickets/[number]/composer-field');

const dir = join(process.cwd(), 'src/app/[locale]/(agent)/agent/tickets/[number]');
const messages = (locale: string) => JSON.parse(readFileSync(join(process.cwd(), `messages/${locale}.json`), 'utf8')).agent.ticket.composer;

const labels = {
  form: 'Ответ по обращению',
  mode: 'Режим',
  review: { title: 'Перенести в ответ?', text: 'Проверьте текст и файлы', accept: 'Перенести', cancel: 'Отмена', close: 'Закрыть', files: 'Вложения', recipient: 'Алишер' },
  modeReply: 'Ответ клиенту',
  modeNote: 'Внутренняя заметка',
  sendOptions: 'Варианты отправки',
  noteOptions: 'Варианты сохранения',
  replyPlaceholder: 'Напишите ответ клиенту…',
  notePlaceholder: 'Добавьте заметку для коллег…',
  replyField: 'Текст ответа',
  noteField: 'Текст заметки',
  noteHint: 'Клиент заметку не увидит',
  waitForClient: 'Ждём ответа клиента',
  send: 'Отправить',
  saveNote: 'Сохранить заметку',
  sendNext: 'Отправить и к следующему',
  saveNoteNext: 'Сохранить и к следующему',
  busy: 'Файлы загружаются',
  draftSaved: 'Черновик сохранён',
  draftFailed: 'Черновик не сохранён',
  keySend: 'отправить',
  keyNote: 'сохранить',
  more: 'Ещё',
  confirm: null,
  errors: { other: 'Ошибка' },
  changed: { title: 't', messages: 'm', status: 's', assignee: 'a', show: 'sh', sendAnyway: 'sa' },
  files: { add: 'Добавить', hint: 'Подсказка', remove: 'Убрать {name}', uploading: '{name}', ready: 'Готово', failed: 'Сбой', errors: {} },
  templates: { open: 'Шаблон', list: 'Шаблоны ответов', empty: 'Нет', fallback: 'Запасной язык', untranslated: 'нет перевода' },
  channel: { field: 'Канал', portalOnly: 'Только портал', portalAlways: 'Портал всегда' },
  size: { expand: 'Развернуть поле', collapse: 'Свернуть поле' },
} satisfies ComponentProps<typeof Composer>['labels'];

const render = (draft: { body: string; internal: boolean } | null) =>
  renderToStaticMarkup(<Composer number={7} version="v1" draft={draft} accept="" maxFiles={5} templates={[]} queue="all" sort="sla" labels={labels} />);

// --- И5: видимая подпись поля по режиму ---

test('UX9: подсказка, основная кнопка и варианты действия соответствуют адресату', () => {
  const reply = render(null);
  const note = render({ body: 'Для коллег', internal: true });
  expect(reply).toContain('placeholder="Напишите ответ клиенту…"');
  expect(note).toContain('placeholder="Добавьте заметку для коллег…"');
  expect(reply).toContain('aria-label="Варианты отправки"');
  expect(note).toContain('aria-label="Варианты сохранения"');
  expect(reply).toMatch(/Отправить<\/button>[\s\S]*name="next"/);
  expect(note).not.toContain('Отправить и к следующему');
  expect(note).not.toContain('name="waitForClient"');
  expect(note).toContain('aria-describedby="composer-note-hint"');
});

test('И5: над полем видна подпись режима "Ответ клиенту", имя поля для экранного доступа прежнее', () => {
  const html = render(null);
  const visible = html.match(/<label[^>]*for="composer-body"[^>]*>([^<]*)<\/label>/g) ?? [];
  // Две подписи одного поля: видимая с режимом и скрытая с прежним именем (браузерные тесты ищут поле по нему).
  expect(visible.find((tag) => tag.includes('Ответ клиенту'))).toBeDefined();
  expect(visible.find((tag) => tag.includes('Ответ клиенту'))).not.toContain('sr-only');
  expect(visible.find((tag) => tag.includes('Текст ответа'))).toContain('sr-only');
});

test('И5: в режиме заметки видна подпись "Внутренняя заметка"', () => {
  const html = render({ body: 'проверю логи', internal: true });
  const visible = html.match(/<label[^>]*for="composer-body"[^>]*>([^<]*)<\/label>/g) ?? [];
  expect(visible.find((tag) => tag.includes('Внутренняя заметка'))).toBeDefined();
  expect(visible.find((tag) => tag.includes('Внутренняя заметка'))).not.toContain('sr-only');
  expect(html).not.toMatch(/<label[^>]*for="composer-body"[^>]*>Ответ клиенту</);
});

// --- И4: список шаблонов по "/" озвучивается ---

test('И4: пока список открыт, поле combobox со связью со списком и активным пунктом', () => {
  expect(templateFieldProps({ internal: false, open: true, listId: 'composer-templates', activeId: 'composer-templates-hello' })).toEqual({
    role: 'combobox',
    'aria-expanded': true,
    'aria-controls': 'composer-templates',
    'aria-autocomplete': 'list',
    'aria-activedescendant': 'composer-templates-hello',
  });
});

test('И4: список закрыт: поле обычное многострочное, без роли и aria-expanded (ARIA не допускает их у textbox)', () => {
  const closed = templateFieldProps({ internal: false, open: false, listId: 'composer-templates', activeId: undefined });
  expect(closed).toEqual({ 'aria-autocomplete': 'list' });
  // В заметке шаблонов нет: никаких атрибутов подсказок.
  expect(templateFieldProps({ internal: true, open: false, listId: 'composer-templates', activeId: undefined })).toEqual({});
});

test('И4: список шаблонов listbox, пункты option с aria-selected и id для aria-activedescendant', () => {
  const items = [
    { shortcut: 'hello', title: 'Приветствие', text: 'Добрый день!', fallback: false, isEnabled: true as const },
    { shortcut: 'shot', title: 'Снимок экрана', text: 'Пришлите снимок', fallback: true, isEnabled: true as const },
  ];
  const html = renderToStaticMarkup(<TemplatePicker id="composer-templates" items={items} active={1} label="Шаблоны ответов" empty="Нет" untranslated="нет перевода" onPick={() => undefined} />);
  // Ш4 (план HDR2, 1.4): отметка стоит только у шаблона, который вставится на русском.
  expect(html.split('<li ').slice(1).map((item) => item.includes('нет перевода'))).toEqual([false, true]);
  expect(html).toMatch(/<ul id="composer-templates" role="listbox" aria-label="Шаблоны ответов"/);
  expect(html).toMatch(/<li id="composer-templates-hello" role="option" aria-selected="false"/);
  expect(html).toMatch(/<li id="composer-templates-shot" role="option" aria-selected="true"/);
});

test('И4: поле ответа берёт атрибуты подсказок из templateFieldProps', () => {
  const composer = readFileSync(join(dir, 'Composer.tsx'), 'utf8');
  expect(composer).toMatch(/\{\.\.\.templateFieldProps\(\{/);
  expect(composer).not.toMatch(/aria-autocomplete=\{/);
});

// --- К11: черновик не теряется молча ---

test('К11: итог сохранения черновика: сбой модуля и ошибка запроса дают failed', async () => {
  expect(await saveDraftOutcome(async () => ({ ok: true }))).toBe('saved');
  expect(await saveDraftOutcome(async () => ({ ok: false }))).toBe('failed');
  expect(await saveDraftOutcome(async () => Promise.reject(new Error('сеть')))).toBe('failed');
});

test('К11: отметка "Черновик не сохранён" видна и объявляется, "сохранён" как раньше, без итога ничего', () => {
  const failed = renderToStaticMarkup(<DraftMark state="failed" saved="Черновик сохранён" failed="Черновик не сохранён" />);
  expect(failed).toContain('Черновик не сохранён');
  expect(failed).toContain('role="status"');
  expect(failed).toContain('data-draft="failed"');
  expect(failed).not.toContain('sr-only');
  const saved = renderToStaticMarkup(<DraftMark state="saved" saved="Черновик сохранён" failed="Черновик не сохранён" />);
  expect(saved).toContain('Черновик сохранён');
  expect(saved).toContain('data-draft="saved"');
  expect(saved).toContain('max-tablet:sr-only');
  // Область объявлений на месте и до итога: программа экранного доступа слышит первое изменение.
  expect(renderToStaticMarkup(<DraftMark state="idle" saved="Черновик сохранён" failed="Черновик не сохранён" />)).toMatch(/^<span role="status"[^>]*><\/span>$/);
});

test('К11: поле ответа показывает отметку по итогу saveDraftOutcome', () => {
  const composer = readFileSync(join(dir, 'Composer.tsx'), 'utf8');
  expect(composer).toContain('saveDraftOutcome(');
  expect(composer).toMatch(/<DraftMark state=\{saved\}/);
  expect(composer).not.toMatch(/\.then\(\(result\) => result\.ok && setSaved\('saved'\)\)/);
});

test('К11: текст отметки на трёх языках', () => {
  expect(messages('ru').draftFailed).toBe('Черновик не сохранён');
  expect(messages('en').draftFailed).toBe('Draft not saved');
  expect(messages('uz').draftFailed).toBe('Qoralama saqlanmadi');
});
