import 'server-only';
import type { PaletteGroup, PaletteItem, PaletteKind } from '@/lib/palette';

export type PaletteSource = {
  kind: PaletteKind;
  /** null означает, что группа сотруднику не разрешена. */
  load: () => Promise<{ items: PaletteItem[]; next?: string; href?: string; partial?: boolean } | null>;
  /** Внутреннее наблюдение за исходом группы до общей остановки. Данные и исключения не передаются. */
  onFailure?: (reason: 'timeout' | 'error') => void;
};

function groupOf(kind: PaletteKind, page: NonNullable<Awaited<ReturnType<PaletteSource['load']>>>, expanded: boolean): PaletteGroup {
  // Ссылка однозначно определяет карточку внутри группы, включая пару организация + участник.
  const best = new Map<string, PaletteItem>();
  for (const item of page.items) {
    const current = best.get(item.href);
    if (!current || item.rank < current.rank) best.set(item.href, item);
  }
  const rows = [...best.values()].sort((a, b) => a.rank - b.rank || a.href.localeCompare(b.href));
  if (expanded) return { kind, items: rows, next: page.next, partial: page.partial };
  const more = rows.length > 5 || !!page.next || !!(page.partial && page.href);
  return { kind, items: rows.slice(0, 5), more, href: more ? page.href : undefined, partial: page.partial };
}

const PARALLEL = 3;
const SOURCE_MS = 500;
const TOTAL_MS = 950;

/** Не освобождаем слот зависшего вызова досрочно. Остальные исполнители продолжают разбирать очередь. */
export async function collectPalette(sources: PaletteSource[], signal: AbortSignal, expanded = false): Promise<PaletteGroup[]> {
  const result: (PaletteGroup | null)[] = sources.map(({ kind }) => ({ kind, items: [], unavailable: true }));
  let next = 0;
  let stopped = signal.aborted;
  const end = Promise.withResolvers<void>();
  const finish = () => { stopped = true; end.resolve(); };
  const timer = setTimeout(finish, TOTAL_MS);
  signal.addEventListener('abort', finish, { once: true });
  async function work() {
    while (!stopped && next < sources.length) {
      const index = next++;
      const source = sources[index]!;
      const timeout = Promise.withResolvers<'timeout'>();
      const limit = setTimeout(() => timeout.resolve('timeout'), SOURCE_MS);
      try {
        const page = await Promise.race([source.load(), timeout.promise]);
        if (stopped) return;
        if (page === 'timeout') {
          source.onFailure?.('timeout');
          return;
        }
        if (!page) result[index] = null;
        else result[index] = groupOf(source.kind, page, expanded);
      } catch {
        // Оставляем только признак недоступности, без текста исключения и параметров запроса.
        if (!stopped) source.onFailure?.('error');
      } finally {
        clearTimeout(limit);
      }
    }
  }
  try {
    await Promise.race([Promise.all(Array.from({ length: PARALLEL }, work)), end.promise]);
    return result.filter((group): group is PaletteGroup => !!group)
      .sort((a, b) => (a.items[0]?.rank ?? Infinity) - (b.items[0]?.rank ?? Infinity));
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', finish);
  }
}
