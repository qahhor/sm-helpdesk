import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// Решение 0244, U-I10: отказ "Создать с Claude" возвращает форму с тем, что автор выбрал и ввёл: язык, пространство,
// раздел, вид, источник, номер статьи и номера обращений. Повторная отправка без ручного ввода создаёт ту же статью.

vi.mock('@/app/[locale]/(agent)/agent/kb/new/actions', () => ({ createKbArticleAction: async () => {} }));
const { refusalQuery, refusalInitial } = await import('@/app/[locale]/(agent)/agent/kb/new/refusal');
const { NewArticleForm } = await import('@/app/[locale]/(agent)/agent/kb/new/NewArticleForm');

const SECTION = '0190f000-0000-7000-8000-0000000000a1';

test('версия опубликованного релиза сохраняется при возврате на форму', () => {
  const params = Object.fromEntries(new URLSearchParams(refusalQuery({ spaceCode: 'clients', type: 'faq', locale: 'ru', sectionId: '', aiSource: 'release', aiArticle: '', aiTickets: '', aiRelease: '2.16', reason: 'disabled' })));
  expect(refusalInitial(params)).toMatchObject({ aiSource: 'release', aiRelease: '2.16' });
  expect(refusalInitial({ ...params, release: 'no version' })).not.toHaveProperty('aiRelease');
});

test('U-I10: адрес отказа несёт выбор автора, только проверенные значения', () => {
  const query = refusalQuery({ spaceCode: 'clients', type: 'solution', locale: 'uz', sectionId: SECTION, aiSource: 'tickets', aiArticle: '', aiTickets: 'SUP-120, SUP-131; <script>', reason: 'not_resolved', numbers: [120] });
  const params = Object.fromEntries(new URLSearchParams(query));
  expect(params).toMatchObject({ space: 'clients', type: 'solution', lang: 'uz', section: SECTION, source: 'tickets', tickets: '120,131', ai_error: 'not_resolved', numbers: '120' });
  expect(query).not.toContain('script');
  const initial = refusalInitial(params);
  expect(initial).toEqual({ locale: 'uz', sectionId: SECTION, aiSource: 'tickets', aiArticle: '', aiTickets: 'SUP-120, SUP-131' });
  expect(refusalInitial({ lang: 'xx', section: 'bad', source: 'evil', article: '1e9', tickets: 'a,b' })).toEqual({ locale: null, sectionId: null, aiSource: null, aiArticle: '', aiTickets: '' });
});

test('U-I10: форма открывается с выбором из отказа: язык, раздел, источник и номера', () => {
  const html = renderToStaticMarkup(
    <NewArticleForm
      spaces={[{ code: 'clients', name: 'Для клиентов', internalOnly: false, sections: [{ sectionId: SECTION, path: 'Склад' }] }]}
      templates={[]}
      types={[{ value: 'solution', label: 'Решение' }]}
      locales={[
        { value: 'ru', label: 'Русский' },
        { value: 'uz', label: 'Oʻzbekcha' },
      ]}
      initial={{ spaceCode: 'clients', type: 'solution', locale: 'uz', sectionId: SECTION, aiSource: 'tickets', aiArticle: '', aiTickets: 'SUP-120, SUP-131' }}
      titleMax={200}
      releases={[{ version: '2.16', internal: false }, { version: '7.999', internal: true }]}
      labels={{ title: 'Заголовок', locale: 'Язык', space: 'Пространство', spaceHint: '', section: 'Раздел', noSection: 'Без раздела', type: 'Вид', typeHint: '', template: 'Шаблон', templateHint: '', noTemplate: 'Нет', internal: 'Внутренняя', internalHint: '', internalForced: '', submit: 'Создать' }}
      ai={{ title: 'Создать с Claude', intro: '', source: 'Источник', sources: { none: 'Без Claude', article: 'Статья', release: 'Выпуск', release_note: 'Заметка', tickets: 'Обращения' }, releaseVersion: 'Версия', selectRelease: 'Выберите', articleNumber: 'Номер', articleHint: '', releaseHint: '', tickets: 'Номера', ticketsHint: '', submit: 'Создать с Claude' }}
    />,
  );
  expect(html).toMatch(/<option value="uz" selected="">/);
  expect(html).toMatch(new RegExp(`<option value="${SECTION}" selected="">`));
  expect(/<input type="radio"[^>]*value="tickets"[^>]*>/.exec(html)?.[0]).toContain('checked=""');
  expect(html).toContain('value="SUP-120, SUP-131"');
  expect(html).toContain('value="2.16"');
  expect(html).not.toContain('7.999');
  expect(html).toContain('>Создать с Claude<');
});
