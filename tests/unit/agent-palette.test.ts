import { afterEach, expect, test, vi } from 'vitest';
import { collectPalette, type PaletteSource } from '@/app/api/agent/palette/collect';
import { paletteKinds, paletteSearchable } from '@/lib/palette';
import { localCommands, schedulePalette, defaultOption } from '@/ui/agent/palette';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('команды экрана доступны сразу, раскладка и порядок слов учитываются, номер первый', () => {
  const open = vi.fn();
  const commands = [
    { id: 'room', label: 'Касса филиала', group: 'Главная', run: vi.fn() },
    { id: 'cash', label: 'Касса', group: 'Настройки', run: vi.fn() },
  ];
  const search = (q: string) => localCommands(commands, q, 'Открыть {number}', open);
  expect(search('касса').map(c => c.id)).toEqual(['cash', 'room']);
  expect(search('rfccf').map(c => c.id)).toContain('cash');
  expect(search('касса настройки').map(c => c.id)).toEqual(['cash']);
  expect(search('SUP-012')[0]?.label).toBe('Открыть SUP-12');
  expect(open).not.toHaveBeenCalled();
  search('12')[0]?.run();
  expect(open).toHaveBeenCalledWith(12);
  expect(paletteSearchable('а ')).toBe(false);
  expect(paletteSearchable('12')).toBe(true);
  expect(paletteSearchable('кас')).toBe(true);
});

test('ошибка в имени не назначает обращение, телефон не становится номером обращения', () => {
  const command = {id:'assign',label:'Назначить на меня',group:'Действия',run:vi.fn()};
  const lookup = (q:string) => localCommands([command],q,'Открыть {number}',vi.fn());
  expect(defaultOption(lookup('Женя'))).toBeUndefined();
  expect(defaultOption([
    {id:'request', label:'Касса 7', rank:1},
    {id:'org', label:'Касса', rank:0},
  ])?.id).toBe('org');
  expect(defaultOption(lookup('998901234567'))).toBeUndefined();
  expect(defaultOption(lookup('SUP-123456'))?.id).toBe('open-123456');
});

test('пауза 200 мс, прежний поиск отменяется, ответ после отмены не попадает в палитру', async () => {
  vi.useFakeTimers();
  const done = vi.fn();
  const resolve = Promise.withResolvers<Response>();
  const fetch = vi.fn().mockReturnValueOnce(resolve.promise).mockResolvedValueOnce(new Response(null, { status: 429 }));
  vi.stubGlobal('fetch', fetch);
  schedulePalette({ q: 'каc', locale: 'ru' }, done)();
  const cancel = schedulePalette({ q: 'касс', locale: 'ru' }, done);
  await vi.advanceTimersByTimeAsync(199);
  expect(fetch).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]?.[0]).toBe('/api/agent/palette');
  const request = fetch.mock.calls[0]?.[1];
  expect(request.method).toBe('POST');
  expect(JSON.parse(request.body)).toEqual({ q: 'касс', locale: 'ru' });
  cancel();
  expect(request.signal.aborted).toBe(true);
  schedulePalette({ q: 'касса', locale: 'ru' }, done);
  await vi.advanceTimersByTimeAsync(200);
  resolve.resolve(Response.json({ groups: [] }));
  await vi.runAllTimersAsync();
  expect(done).toHaveBeenCalledExactlyOnceWith({ error: 'rate' });
});

test('отказ одной группы не раскрывает ошибку, запрет контактов скрывает группу, до пяти разных записей', async () => {
  const load = async (kind: string) => {
    if (kind === 'contacts') return null;
    if (kind === 'articles') throw new Error('закрытый текст');
    return {
      items: [4, 4, 3, 2, 1, 8, 9].map(i => ({ label: String(i), href: '/agent/' + kind + '/' + i, rank: i })),
      href: '/agent/' + kind + '?q=test',
    };
  };
  const groups = await collectPalette(paletteKinds.map(kind => ({ kind, load: () => load(kind) })), new AbortController().signal);
  expect(groups.map(group => group.kind)).not.toContain('contacts');
  expect(groups.find(group => group.kind === 'articles')).toMatchObject({ unavailable: true, items: [] });
  expect(groups.find(group => group.kind === 'tickets')?.items.map(row => row.label)).toEqual(['1', '2', '3', '4', '8']);
  expect(JSON.stringify(groups)).not.toContain('закрытый текст');
});

test('общий срок и три параллельных источника, запоздалый результат не меняет выдачу', async () => {
  vi.useFakeTimers();
  const wait = Promise.withResolvers<void>();
  let pending = 0;
  let high = 0;
  const sources: PaletteSource[] = paletteKinds.map(kind => ({
    kind, load: async () => {
      high = Math.max(high, ++pending);
      if (kind === 'tickets') await wait.promise;
      else await new Promise(resolve => setTimeout(resolve, 10));
      pending--;
      return { items: [{ label: kind, href: '/agent/' + kind, rank: 1 }] };
    },
  }));
  const result = collectPalette(sources, new AbortController().signal);
  await vi.advanceTimersByTimeAsync(1200);
  const groups = await result;
  expect(high).toBe(3);
  expect(groups.find(group => group.kind === 'tickets')?.unavailable).toBe(true);
  expect(groups.find(group => group.kind === 'ideas')?.items).toHaveLength(1);
  wait.resolve();
  await vi.runAllTimersAsync();
  expect(groups.find(group => group.kind === 'tickets')?.items).toEqual([]);
});
