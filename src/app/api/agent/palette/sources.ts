import 'server-only';
import { formatDateTime } from '@/i18n/format';
import { FALLBACKS, type Locale } from '@/i18n/locales';
import { paletteKinds, type PaletteItem, type PaletteKind, type PaletteQuery } from '@/lib/palette';
import { compileSearch } from '@/lib/search';
import { searchFeatures } from '@/lib/search-features';
import { formatTicketRef, ticketPath, ticketSearchNumber } from '@/lib/ticket-ref';
import { ideaRef } from '@/modules/hdi/api/constants';
import { staffIdeaCard, staffIdeaList } from '@/modules/hdi/api/staff';
import { listKbArticlesPage } from '@/modules/hdk/api/kb-list';
import { parseProblemRef, problemRef } from '@/modules/hdp/api';
import { listProblemsPage } from '@/modules/hdp/api/problems';
import { listQueue } from '@/modules/hdt/api';
import { contactBoard, isHdtError } from '@/modules/hdt/api/contacts';
import type { StaffContext } from '@/modules/hdu/api';
import { paletteOrganizations, paletteOrgScope, palettePeople } from '@/modules/hdu/api/palette';
import { listDevTasks } from '@/modules/hdw/api/dev-tasks';
import type { PaletteSource } from './collect';

// «Показать все» ведёт в обычный список. Почту, телефон, ссылку и длинный цифровой
// реквизит в адрес не подставляем: такие списки листаются в самом окне через POST.
function listLink(path: string, q: string, filter: Record<string, string> = {}) {
  if (/[@/]|\d(?:[\s().-]*\d){4}/.test(q)) return undefined;
  return '/agent/' + path + '?' + new URLSearchParams({ ...filter, [path === 'contacts' ? 'search' : 'q']: q });
}

// Только номер без префикса может одновременно входить в текст чужого заголовка.
// Первая страница уже показала точное совпадение, даже если оно было далеко за курсором.
async function withExactNumber<T extends { number: number }>(
  rows: T[], number: number | null, after: string | undefined, hasNext: boolean, read: (number: number) => Promise<T[]>,
) {
  if (!number) return rows;
  if (after) return rows.filter(row => row.number !== number);
  if (!hasNext || rows.some(row => row.number === number)) return rows;
  const exact = (await read(number)).find(row => row.number === number);
  return exact ? [exact, ...rows] : rows;
}

/** Только данные карточки для перехода. Права, область, маски и условия поиска остаются в предметных API. */
export function paletteSources(ctx: StaffContext, { q, locale, page, original }: PaletteQuery & { locale: Locale }): PaletteSource[] {
  const after = page?.after;
  // Адрес не отправляем в индекс даже в обычном режиме. Из списка с исправлениями
  // нельзя продолжить прямой поиск: для него листаем внутри палитры через POST.
  const direct = original || q.includes('@');
  const bareNumber = /^\d{1,12}$/.test(q) && Number(q) > 0;
  const inOrgScope = paletteOrgScope(ctx.actor, q);
  const rankText = compileSearch(q, direct ? 'literal' : 'text');
  const rankName = direct ? rankText : compileSearch(q, 'name');
  // Совпадение в другом разрешённом поле (например, сообщении) не требует передачи текста поля.
  const item = (href: string, title: string, detail?: string, options: {
    ref?: string; exact?: boolean; name?: boolean; lang?: string;
  } = {}): PaletteItem => ({
    href, label: [options.ref, title].filter(Boolean).join(' · ').slice(0, 240),
    detail: detail?.slice(0, 160), lang: options.lang,
    rank: options.exact ? -1 : (options.name ? rankName : rankText)(title) ?? 6,
  });
  const load: Record<PaletteKind, PaletteSource['load']> = {
    async tickets() {
      const list = await inOrgScope(() => listQueue(ctx, { queue: 'all', sort: 'updated', q, after }, { original: direct, lookahead: bareNumber }));
      const number = ticketSearchNumber(q, true);
      const rows = await withExactNumber(list.items, bareNumber ? number : null, after, !!list.nextCursor,
        async n => (await listQueue(ctx, { queue: 'all', sort: 'updated', q: formatTicketRef(n) }, { original: direct })).items);
      return {
        items: rows.map(row => item(ticketPath(row.number), row.title, row.orgName, {
          ref: formatTicketRef(row.number), exact: number === row.number,
        })),
        href: listLink('queues', q, { queue: 'all' }),
        next: list.onlyRemainingNumber === number ? undefined : list.nextCursor ?? undefined,
        partial: list.searchTruncated || list.searchBasic,
      };
    },
    async organizations() {
      const { rows, next } = await inOrgScope(() => paletteOrganizations(ctx, { q, after, original: direct }));
      return {
        items: rows.map(row => item('/agent/organizations/' + row.orgId, row.name,
          [row.serverName, row.companyId].filter(Boolean).join(' · '),
          { name: true, exact: q === row.inn || q === row.companyId })),
        next, href: listLink('organizations', q),
      };
    },
    async people() {
      const { rows, next } = await palettePeople(ctx, { q, after, original: direct });
      return {
        items: rows.map(row => item('/agent/organizations/' + row.orgId + '/members/' + row.userId,
          row.name, rows.some(other => other.userId !== row.userId && other.name === row.name && other.orgId === row.orgId) ? row.orgName + ' · …' + row.userId.slice(-6) : row.orgName, { name: true })),
        next,
      };
    },
    async contacts() {
      const offset = Number(after ?? 0);
      try {
        const board = await contactBoard(ctx, { search: q, offset, original: direct });
        const names = new Map(board.orgs.map(row => [row.orgId, row.name]));
        return {
          items: board.contacts.map(row => item('/agent/contacts?id=' + row.contactId,
            names.get(row.orgId) ?? '', formatDateTime(row.startedOn, locale), {
              ref: row.number ? formatTicketRef(row.number) : undefined, name: true,
            })),
          href: listLink('contacts', q),
          next: board.more && board.contacts.length === 50 ? String(offset + 50) : undefined,
        };
      } catch (error) {
        if (isHdtError(error) && error.code === 'forbidden') return null;
        throw error;
      }
    },
    async articles() {
      const { rows: batch, next, onlyRemainingNumber } = await listKbArticlesPage(ctx, { q, after, original: direct }, { lookahead: bareNumber });
      const number = Number(/^(?:#|№)?\s*(\d+)$/.exec(q)?.[1]);
      const rows = await withExactNumber(batch, bareNumber ? number : null, after, !!next,
        async n => (await listKbArticlesPage(ctx, { q: '#' + n, original: direct })).rows);
      return {
        items: rows.map(row => {
          const space = [locale, ...FALLBACKS[locale]].map(key => row.space.names[key]).find(Boolean);
          return item('/agent/solutions/' + row.number, row.title, space ?? row.space.code, {
            ref: '#' + row.number, exact: number === row.number, lang: row.originalLocale,
          });
        }),
        href: listLink('kb', q), next: onlyRemainingNumber === number ? undefined : next ?? undefined,
      };
    },
    async ideas() {
      if (/^I-[1-9]\d{0,9}$/i.test(q)) {
        const card = await staffIdeaCard(ctx, { number: q });
        const text = card?.texts.find(t => t.status === 'original');
        return { items: card ? [item('/agent/ideas/' + card.number, text?.title ?? '', card.orgName,
          { ref: ideaRef(card.number), exact: true, lang: text?.locale })] : [] };
      }
      const list = await staffIdeaList(ctx, { tab: 'all', q, original: direct, after: after ? Number(after) : undefined });
      return {
        items: list.items.map(row => item('/agent/ideas/' + row.number, row.title, row.orgName,
          { ref: ideaRef(row.number), lang: row.locale })),
        href: listLink('ideas', q, { tab: 'all' }), next: list.next?.toString(),
      };
    },
    async problems() {
      const list = await listProblemsPage(ctx, { q, after, original: direct });
      const number = parseProblemRef(q);
      return {
        items: list.items.map(row => item('/agent/problems/' + row.number, row.internalTitle, undefined,
          { ref: problemRef(row.number), exact: number === row.number })),
        href: listLink('problems', q), next: list.next ?? undefined,
      };
    },
    async tasks() {
      const list = await listDevTasks(ctx, { query: q, cursor: after, original: direct });
      return {
        items: list.items.map(row => item('/agent/dev-tasks?task=' + row.devTaskId, row.title, row.version ?? undefined,
          { ref: row.externalId, exact: q.toLowerCase() === row.externalId.toLowerCase() })),
        href: listLink('dev-tasks', q), next: list.nextCursor ?? undefined,
      };
    },
  };
  return paletteKinds
    .filter(kind => !searchFeatures.disabledGroups.includes(kind))
    .filter(kind => (!page || page.kind === kind) && ([...q].length >= 3 || kind === 'articles' || (kind === 'tickets' && /^\d+$/.test(q))))
    .filter(kind => kind !== 'contacts' || ctx.actor.staffRole !== 'product')
    .map(kind => ({ kind, load: async () => {
      const result = await load[kind]();
      if (result && direct) result.href = undefined;
      return result;
    } }));
}
