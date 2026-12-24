import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// Решение 0244, U-I5 и U-M10: "Подтвердить и опубликовать" машинного перевода идёт по тем же правилам, что
// "Опубликовать": выключена, пока не отмечены находки недоверенного текста и не подтверждены находки проверки, стоит
// рядом с "Опубликовать" после флажков, от которых зависит.

vi.mock('@/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/LazyComparisonView', () => ({ ComparisonView: () => null }));
const { ReviewPanel } = await import('@/app/[locale]/(agent)/agent/solutions/[number]/ReviewPanel');

const labels = {
  title: 'Готовность',
  items: { title: 'Заголовок', module: 'Модуль', steps: 'Шаги', checks: 'Проверка', textRead: 'Текст прочитан', translations: 'Переводы' },
  findingsTitle: 'Находки',
  noFindings: 'Находок нет',
  done: 'Готово: {count}',
  kinds: {} as never,
  inTitle: 'в заголовке',
  show: 'Показать',
  blocking: 'закрывает',
  filesNotClean: 'Файлы',
  machine: 'Машинный перевод',
  textRead: 'Подтвердить перевод',
  confirmAndPublish: 'Подтвердить и опубликовать',
  confirm: 'Я проверил находки',
  publish: 'Опубликовать',
  publishing: 'Публикуем',
  republish: 'Опубликовать снова',
  saveFirst: 'Сохраните',
  notReady: 'Не готово',
  conflict: 'Конфликт',
  failed: 'Ошибка',
  untrusted: { title: 'Недоверенный текст', hint: 'Отметьте', kinds: { phone: 'Телефон', email: 'Почта', command: 'Команда', code: 'Код' }, checked: 'проверено' },
  invariants: { title: 'Сверка', hint: 'Сверка', kinds: {} as never, original: 'Оригинал', translation: 'Перевод' },
};
const review = (over: Record<string, unknown> = {}) => ({
  findings: [],
  readiness: { items: { title: true, module: true, steps: true, checks: true, textRead: false }, ready: false, needsConfirm: false, blocked: false, extra: [] },
  filesNotClean: [],
  invariants: [],
  translationsCurrent: null,
  untrusted: null,
  ...over,
});
const render = (r: ReturnType<typeof review>) =>
  renderToStaticMarkup(
    <ReviewPanel
      review={r as never}
      isMachine
      canWrite
      canPublish
      archived={false}
      saved
      labels={labels}
      onShow={() => undefined}
      onPublish={async () => 'published'}
      onTextRead={async () => true}
      onConfirmAndPublish={async () => 'published'}
    />,
  );
const button = (html: string, text: string) => new RegExp(`<button[^>]*>${text}</button>`).exec(html)?.[0] ?? '';
const off = (tag: string) => /\sdisabled=""/.test(tag);

test('U-I5: находки недоверенного текста не отмечены: "Подтвердить и опубликовать" выключена', () => {
  const html = render(review({ untrusted: { findings: [{ kind: 'command', text: 'DROP TABLE x;', fingerprint: 'a'.repeat(32) }], confirmed: [] } }));
  expect(off(button(html, labels.confirmAndPublish))).toBe(true);
  expect(off(button(render(review()), labels.confirmAndPublish))).toBe(false);
});

test('U-M10: кнопка стоит после флажка подтверждения находок, рядом с "Опубликовать"', () => {
  const html = render(review({ readiness: { items: { title: true, module: true, steps: true, checks: true, textRead: false }, ready: false, needsConfirm: true, blocked: false, extra: [] } }));
  expect(html.indexOf(labels.confirm)).toBeGreaterThan(-1);
  expect(html.indexOf(`>${labels.confirmAndPublish}<`)).toBeGreaterThan(html.indexOf(labels.confirm));
  expect(off(button(html, labels.confirmAndPublish))).toBe(true);
});

// План HDK3, А3: до кнопки "Опубликовать" видно только то, что не выполнено; выполненное свёрнуто счётчиком, пустой
// раздел находок не показывается.
test('готовность: невыполненное сверху, выполненное свёрнуто, без находок нет раздела', () => {
  const html = render(review({ readiness: { items: { title: true, module: false, steps: true, checks: true, textRead: false }, ready: false, needsConfirm: false, blocked: false, extra: [] } }));
  const folded = /<details[^>]*data-testid="review-done"[^>]*>([\s\S]*?)<\/details>/.exec(html)?.[1] ?? '';
  for (const key of ['title', 'steps', 'checks']) expect(folded, key).toContain(`data-item="${key}"`);
  for (const key of ['module', 'textRead']) {
    expect(html, key).toContain(`data-item="${key}"`);
    expect(folded, key).not.toContain(`data-item="${key}"`);
  }
  expect(folded).toContain('Готово: 3');
  expect(html).not.toContain('Находок нет');
});
