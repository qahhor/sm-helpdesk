import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { ContextBindingsForm } from '@/app/[locale]/(agent)/agent/solutions/[number]/ContextBindingsForm';
import { saveContextBindingsAction } from '@/app/[locale]/(agent)/agent/solutions/[number]/actions/context-bindings';
import { setContextLinks } from '@/modules/hdk/api/context-help';
import { HdkError } from '@/modules/hdk/api/errors';
import ru from '../../messages/ru.json';

vi.mock('@/modules/hdu/api', () => ({ requireStaffActor: async () => ({ actor: { type: 'staff' } }) }));
vi.mock('@/modules/hdk/api/context-help', () => ({ setContextLinks: vi.fn() }));

const modules = [
  { code: 'orders', name: 'Заказы', screens: [{ code: 'new', name: 'Новый заказ' }] },
  { code: 'stock', name: 'Склад', screens: [{ code: 'balances', name: 'Остатки' }] },
];
const props = { modules, labels: ru.KbBindings, saveAction: async () => 'saved' as const };

test('a stale form receives a conflict it can explain to the editor', async () => {
  vi.mocked(setContextLinks).mockRejectedValueOnce(new HdkError('conflict'));
  expect(await saveContextBindingsAction(1, [], [])).toBe('conflict');
});

test('the editor opens with the saved screen and position and offers screens of its module', () => {
  const html = renderToStaticMarkup(<ContextBindingsForm {...props} links={[{ moduleCode: 'orders', screenCode: 'new', position: 7 }]} />);
  expect(html).toMatch(/<option value="orders" selected="">Заказы<\/option>/);
  expect(html).toMatch(/<option value="new" selected="">Новый заказ<\/option>/);
  expect(html).not.toContain('Остатки');
  expect(html).toMatch(/<input[^>]+type="number"[^>]+value="7"/);
});

test('a saved module-wide link stays module-wide even when the module has screens', () => {
  const html = renderToStaticMarkup(<ContextBindingsForm {...props} links={[{ moduleCode: 'stock', screenCode: null, position: 0 }]} />);
  expect(html).toMatch(/<option value="" selected="">Весь модуль<\/option>/);
  expect(html).toContain('Остатки');
  expect(html).not.toContain('Новый заказ');
});

test('an obsolete screen remains visible by code so the editor can replace or remove it', () => {
  const html = renderToStaticMarkup(<ContextBindingsForm {...props} links={[{ moduleCode: 'orders', screenCode: 'old-order', position: 0 }]} />);
  expect(html).toMatch(/<option[^>]+value="old-order"[^>]*selected=""[^>]*>[^<]*old-order/);
});
