import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { WorkspaceLabels } from '@/app/[locale]/(agent)/agent/solutions/[number]/SolutionWorkspace';
import { Header } from '@/app/[locale]/(agent)/agent/solutions/[number]/workspace/Header';

// Выбор пространства в редакторе решения (долг K0, решение 0193, пункт 12): если пространство статьи сотруднику не
// видно, его кода в списке нет. Раньше поле показывало первое пространство списка как текущее, хотя статья лежит не
// в нём. Теперь текущим стоит отдельная строка "недоступно вам", а пространства списка остаются для переноса.

const labels = {
  title: 'Заголовок',
  module: 'Модуль',
  noModule: 'Без модуля',
  internal: 'Только через сотрудника',
  internalHint: 'Клиент не увидит',
  place: {
    type: 'Вид',
    types: { solution: 'Решение', instruction: 'Инструкция', faq: 'Вопрос', regulation: 'Регламент', release_note: 'Что нового' },
    regulationHint: 'Регламент только для сотрудников',
    space: 'Пространство',
    spaceHint: 'Перенос по кнопке',
    spaceHidden: 'Пространство недоступно вам',
    section: 'Раздел',
    noSection: 'Без раздела',
    apply: 'Перенести',
    pending: 'Ещё не перенесено',
    moved: 'Перенесено',
    conflict: 'Не перенесено',
    cancel: 'Не переносить',
  },
} as unknown as WorkspaceLabels;

const spaces = [
  { code: 'clients', name: 'Для клиентов', maxAudience: 'clients' as const, sections: [{ sectionId: 's1', name: 'Заказы', path: 'Заказы', depth: 1 }] },
  { code: 'internal', name: 'Внутреннее', maxAudience: 'internal' as const, sections: [] },
];

const render = (spaceCode: string, saved: { savedSpaceCode?: string; placeChanged?: boolean; onCancelPlace?: () => void } = {}) =>
  renderToStaticMarkup(
    <Header
      labels={labels}
      canWrite
      editable
      modules={[]}
      spaces={spaces}
      title="Статья"
      moduleId=""
      internal={false}
      type="solution"
      spaceCode={spaceCode}
      savedSpaceCode={saved.savedSpaceCode ?? spaceCode}
      sectionId=""
      internalLocked={false}
      placeChanged={saved.placeChanged ?? false}
      moved={null}
      metaError={null}
      onTitle={() => {}}
      onModule={() => {}}
      onInternal={() => {}}
      onType={() => {}}
      onSpace={() => {}}
      onSection={() => {}}
      onApplyPlace={() => {}}
      onCancelPlace={saved.onCancelPlace ?? (() => {})}
    />,
  );

/** Варианты поля выбора пространства: значение, подпись, выбран ли и доступен ли. */
function spaceOptions(html: string) {
  const select = /<select[^>]*id="solution-space"[^>]*>([^]*?)<\/select>/.exec(html)?.[1] ?? '';
  return [...select.matchAll(/<option([^>]*)>([^<]*)<\/option>/g)].map((m) => ({
    value: /value="([^"]*)"/.exec(m[1]!)?.[1] ?? '',
    label: m[2],
    selected: /\sselected(=|\s|$)/.test(m[1]!),
    disabled: /\sdisabled(=|\s|$)/.test(m[1]!),
  }));
}

test('an article in a space the employee cannot see does not show the first space as current', () => {
  const options = spaceOptions(render(''));
  expect(options).toEqual([
    { value: '', label: 'Пространство недоступно вам', selected: true, disabled: true },
    { value: 'clients', label: 'Для клиентов', selected: false, disabled: false },
    { value: 'internal', label: 'Внутреннее', selected: false, disabled: false },
  ]);
});

test('a visible space is current and the list has no extra row', () => {
  expect(spaceOptions(render('internal'))).toEqual([
    { value: 'clients', label: 'Для клиентов', selected: false, disabled: false },
    { value: 'internal', label: 'Внутреннее', selected: true, disabled: false },
  ]);
});

// Проверка W15, M7 (решение 0228): сотрудник выбрал другое пространство и передумал. Строка скрытого пространства
// стоит по сохранённому месту статьи, а не по текущему выбору, и выбор отменяется кнопкой рядом с "Перенести".
test('the row of the hidden space stays after another space is chosen, and the choice can be cancelled', () => {
  const html = render('clients', { savedSpaceCode: '', placeChanged: true });
  expect(spaceOptions(html)).toEqual([
    { value: '', label: 'Пространство недоступно вам', selected: false, disabled: true },
    { value: 'clients', label: 'Для клиентов', selected: true, disabled: false },
    { value: 'internal', label: 'Внутреннее', selected: false, disabled: false },
  ]);
  expect(html).toContain('>Перенести</button>');
  expect(html).toContain('>Не переносить</button>');
  // Выбор не менялся: кнопок переноса и отмены нет.
  const idle = render('', { savedSpaceCode: '' });
  expect(idle).not.toContain('Не переносить');
  expect(idle).not.toContain('>Перенести</button>');
});
