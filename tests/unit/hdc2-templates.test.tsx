import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// Образцы "панель отбора" и "форма настроек" (HDC2, У5): разметка, которую экран получает без своей сборки.
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, ...props }: ComponentProps<'a'> & { href: string }) => <a href={href} {...props} />,
  useLocale: () => 'ru',
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({}), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));

const { SearchInput } = await import('@/ui/components/SearchInput');
const { FilterBar } = await import('@/ui/components/FilterBar');
const { CheckField, FormField } = await import('@/ui/components/form-field');
const { SettingsForm } = await import('@/ui/components/SettingsForm');

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);

test('поле поиска: имя для чтения с экрана, предел длины и отметка живого поиска', () => {
  const out = html(<SearchInput id="list-q" name="find" label="Найти вебхук" defaultValue="crm" live />);
  expect(out).toMatch(/<input[^>]*type="search"/);
  for (const part of ['aria-label="Найти вебхук"', 'placeholder="Найти вебхук"', 'maxLength="100"', 'autoComplete="off"', 'data-live-search=""', 'value="crm"'])
    expect(out).toContain(part);
  expect(out).toMatch(/<svg[^>]*aria-hidden/);
  expect(html(<SearchInput id="x" name="find" label="Найти" />)).not.toContain('data-live-search');
});

const bar = {
  label: 'Найти вебхук',
  query: '',
  submitLabel: 'Найти',
};

test('панель отбора: форма GET работает без скриптов и держит остальные параметры адреса', () => {
  const out = html(<FilterBar {...bar} query="crm" keep={{ view: 'failing', sort: undefined, empty: '' }} />);
  expect(out).toMatch(/<form[^>]*role="search"[^>]*method="get"|<form[^>]*method="get"[^>]*role="search"/);
  expect(out).toContain('<input type="hidden" name="view" value="failing"/>');
  expect(out).not.toContain('name="sort"');
  expect(out).not.toContain('name="empty"');
  expect(out).toContain('name="find"');
  expect(out).toContain('id="list-q"');
});

test('панель отбора: сброс и число найденного видны только при включённом отборе', () => {
  const plain = html(<FilterBar {...bar} />);
  expect(plain).not.toContain('role="status"');
  expect(plain).not.toContain('Сбросить');
  const active = html(<FilterBar {...bar} query="crm" reset={{ href: '/agent/settings/webhooks', label: 'Сбросить' }} result="Найдено 3" />);
  expect(active).toMatch(/<a[^>]*href="\/agent\/settings\/webhooks"[^>]*>Сбросить<\/a>/);
  expect(active).toMatch(/role="status"[^>]*>Найдено 3</);
});

test('панель отбора: виды списка ссылками со счётом, открытый вид отмечен, тревожный счёт выделен', () => {
  const out = html(
    <FilterBar
      {...bar}
      views={{
        label: 'Состояние',
        current: 'all',
        items: [
          { key: 'all', href: '/a', label: 'Все', count: 4 },
          { key: 'failing', href: '/a?view=failing', label: 'С ошибкой', count: 1, alert: true },
        ],
      }}
      filters={<select name="kind" />}
    />,
  );
  expect(out).toMatch(/<nav[^>]*aria-label="Состояние"/);
  expect(out).toMatch(/data-view="all"[^>]*aria-current="page"|aria-current="page"[^>]*data-view="all"/);
  expect(out.match(/aria-current/g)).toHaveLength(1);
  expect(out).toMatch(/text-destructive-on-bg[^>]*>1</);
  // Поля отбора стоят внутри той же формы: одна отправка на поиск и отборы.
  expect(out.indexOf('<select')).toBeGreaterThan(out.indexOf('<form'));
  expect(out.indexOf('<select')).toBeLessThan(out.indexOf('</form>'));
});

test('флажок настройки: пояснение и ошибка связаны с флажком', () => {
  const out = html(<CheckField name="recording" label="Хранить записи" hint="Клиент слышит предупреждение" error="Отметьте предупреждение" defaultChecked />);
  const ids = out.match(/aria-describedby="([^"]+)"/)?.[1].split(' ') ?? [];
  expect(ids).toHaveLength(2);
  for (const id of ids) expect(out).toContain(`id="${id}"`);
  expect(out).toContain('aria-invalid="true"');
  expect(out).toMatch(/<label[^>]*>.*Хранить записи.*<\/label>/);
});

test('поле формы: ширина ввода задаётся отдельно от ширины блока', () => {
  const out = html(<FormField name="keepDays" label="Срок" className="col-span-2" inputClassName="w-32" />);
  expect(out).toMatch(/<div class="[^"]*col-span-2/);
  expect(out).toMatch(/<input[^>]*class="[^"]*w-32/);
});

const saveBar = { unsaved: 'Есть несохранённые изменения', undo: 'Отменить', key: 'сохранить' };

test('форма настроек: одна кнопка "Сохранить" в полосе и итог над полями', () => {
  const out = html(
    <SettingsForm action={() => {}} saveLabel="Сохранить" saveBar={saveBar} outcome={{ tone: 'danger', text: 'Проверьте данные' }} data-recording-settings="">
      <FormField name="days" label="Срок" />
    </SettingsForm>,
  );
  expect(out).toContain('data-recording-settings=""');
  expect(out.match(/type="submit"/g)).toHaveLength(1);
  expect(out).toContain('data-save-bar=""');
  expect(out).toMatch(/role="alert"/);
  expect(out.indexOf('Проверьте данные')).toBeLessThan(out.indexOf('name="days"'));
  expect(html(<SettingsForm action={() => {}} saveLabel="Сохранить" saveBar={saveBar} outcome={null}><i /></SettingsForm>)).not.toContain('role="alert"');
});
