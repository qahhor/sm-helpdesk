import type { PaletteGroup, PaletteKind, PaletteQuery, PaletteResult } from '@/lib/palette';
import { compileSearch, SOUND_RANK } from '@/lib/search';
import { formatTicketRef, ticketPath, ticketSearchNumber } from '@/lib/ticket-ref';
import type { Command } from '@/ui/hotkeys/bus';

/** Команды и быстрый переход работают без сети. Совпадение по подписи важнее названия раздела. */
export function localCommands(commands: Command[], query: string, openLabel: string, open: (number: number) => void) {
  const rank = compileSearch(query);
  const rows = commands.flatMap(command => {
    const score = rank(command.label) ?? rank(command.group + ' ' + command.label);
    return score === null ? [] : [{ ...command, rank: score }];
  }).sort((a, b) => a.rank - b.rank);
  const number = ticketSearchNumber(query, true);
  if (number && !/^\d{5,}$/.test(query.trim())) rows.unshift({
    id: 'open-' + number, group: '', label: openLabel.replace('{number}', formatTicketRef(number)), rank: -1,
    run: () => open(number),
  });
  return rows;
}

export type Option = {
  id: string; label: string; detail?: string; lang?: string; rank: number;
  run?: () => void; href?: string; expand?: PaletteKind; more?: boolean;
};
export type Section = { kind: PaletteKind | 'commands'; rows: Option[] };

export const corrected = (row: Option) => row.rank === 4 || row.rank === 5 || row.rank === SOUND_RANK;

/** Исправленная команда экрана требует выбора стрелкой или мышью. */
export function defaultOption(rows: Option[]) {
  return rows.filter(row => !row.more && (!row.run || row.rank < 3 || row.id.startsWith('section-')))
    .sort((a, b) => a.rank - b.rank)[0];
}

export function paletteSections(commands: ReturnType<typeof localCommands>, groups: PaletteGroup[], query: string, more: string) {
  const number = ticketSearchNumber(query, true);
  const direct = number && commands.some(c => c.id === 'open-' + number) ? ticketPath(number) : null;
  const ticket = groups.find(g => g.kind === 'tickets')?.items.find(row => row.href === direct);
  const sections: Section[] = [];
  if (commands.length) sections.push({
    kind: 'commands',
    rows: commands.map(c => ({
      ...c, detail: c.id === 'open-' + number && ticket ? [ticket.label, ticket.detail].filter(Boolean).join(' · ') : c.group,
    })),
  });
  for (const group of groups) {
    const rows: Option[] = group.items.filter(row => row.href !== direct).map(row => ({ ...row, id: group.kind + row.href }));
    if (group.more) rows.push({
      id: 'all-' + group.kind, label: more, rank: 100, more: true,
      ...(group.href ? { href: group.href } : { expand: group.kind }),
    });
    if (rows.length) sections.push({ kind: group.kind, rows });
  }
  return sections;
}

/** Отмена во время паузы и после отправки. Даже если ответ уже читается, старый результат не принимаем. */
export function schedulePalette(search: PaletteQuery, done: (result: PaletteResult) => void) {
  const controller = new AbortController();
  const { signal } = controller;
  const delay = setTimeout(async () => {
    const timeout = setTimeout(() => {
      if (signal.aborted) return;
      controller.abort();
      done({ error: 'failed' });
    }, 5000);
    try {
      const response = await fetch('/api/agent/palette', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', signal,
        headers: { 'content-type': 'application/json' }, body: JSON.stringify(search),
      });
      const result: PaletteResult = response.ok ? await response.json() : {
        error: response.status === 429 ? 'rate' : response.status === 401 || response.status === 403 ? 'denied' : 'failed',
      };
      if (!signal.aborted) done(result);
    } catch {
      if (!signal.aborted) done({ error: 'failed' });
    } finally {
      clearTimeout(timeout);
    }
  }, search.page ? 0 : 200);
  return () => { clearTimeout(delay); controller.abort(); };
}
