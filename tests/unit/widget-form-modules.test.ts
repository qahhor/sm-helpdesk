import { expect, test, vi } from 'vitest';
import { formModulesLoader } from '@/ui/widget/session';

// Справочник модулей формы "Сообщить" виджета один раз на сессию (аудит удобства 06.12.2026, П10; план UX7,
// решение 12): повторное открытие формы и одновременные вызовы не спрашивают сервер снова.

const modules = [{ id: 'm1', code: 'sales', name: 'Продажи' }];
const ok = () => new Response(JSON.stringify({ modules }), { status: 200, headers: { 'Content-Type': 'application/json' } });

test('справочник запрашивается один раз, сколько бы раз и как бы одновременно форма его ни просила', async () => {
  const request = vi.fn(async () => ok());
  const load = formModulesLoader(request, 'ru');
  const [a, b] = await Promise.all([load(), load()]);
  expect(await load()).toEqual(modules);
  expect(a).toEqual(modules);
  expect(b).toEqual(modules);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith('/api/embed/form?locale=ru');
});

test('сбой не запоминается: форма получает пустой список, следующее открытие спрашивает снова', async () => {
  const request = vi.fn<(path: string) => Promise<Response>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValue(ok());
  const load = formModulesLoader(request, 'uz');
  expect(await load()).toEqual([]);
  expect(await load()).toEqual([]);
  expect(await load()).toEqual(modules);
  expect(await load()).toEqual(modules);
  expect(request).toHaveBeenCalledTimes(3);
});
