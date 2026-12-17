import 'server-only';
import { createTranslator } from 'next-intl';
import type { ClientActor } from '@/db/with-actor';
import type { Locale } from '@/i18n/locales';
import { isActiveProblem } from '@/modules/hdp/api';
import { listPublicProblems } from '@/modules/hdp/api/client';
import { listTickets } from '@/modules/hdt/api';
import { supportHours } from '@/modules/hdt/api/hours';
import en from '../../../../messages/en.json';
import ru from '../../../../messages/ru.json';
import uz from '../../../../messages/uz.json';
import { AI_ACTION_MAX_ITEMS, type AiActionOutcome, type AiReadAction } from '../pref';

// Модуль hda: действия чтения помощника из белого списка (решение 0450, FR-AI-20 в новой редакции; HG1-6, решение 0451).
//
// Модель только просит действие по имени из закрытого списка и, для статуса, номер обращения. Код выполняет его от
// имени автора обращения: те же функции и та же защита строк (RLS), что у страниц портала, поэтому чужого обращения
// или скрытой проблемы действие не найдёт. Результат собирается кодом из шаблонов messages (client.tez.lookup) и уходит
// модели вторым вызовом как источник: модель ничего не меняет и в базу не ходит. Изменений в этом списке нет: они идут
// по кнопке клиента (HG1-7).

const MESSAGES = { ru, uz, en } as const;
const OPEN_STATUSES = new Set(['new', 'in_progress', 'waiting_customer', 'in_development']);

export type ReadActionCall = { name: AiReadAction; ticketNumber: number | null };
export type ReadActionResult = {
  name: AiReadAction;
  /** Параметры без текста клиента: только номер обращения. */
  params: { ticketNumber?: number };
  outcome: AiActionOutcome;
  itemCount: number;
  /** Заголовок и текст источника для второго вызова; пусто у failed и у статуса без номера: тогда второго вызова нет. */
  title: string;
  text: string;
  /** В тексте есть темы обращений клиента: assemble очищает их как текст обращения. */
  clientText: boolean;
};

type Ctx = { locale: Locale; currentTicketNumber: number; now?: Date };

const ref = (n: number) => `SUP-${n}`;

/** Выполнить действие чтения от имени автора обращения. Исключение внутри: исход failed, текста нет. */
export async function runReadAction(author: ClientActor, call: ReadActionCall, ctx: Ctx): Promise<ReadActionResult> {
  const t = createTranslator({ locale: ctx.locale, messages: MESSAGES[ctx.locale], namespace: 'client' });
  const title = t(`tez.lookup.titles.${call.name}`);
  const params = call.name === 'ticket_status' && call.ticketNumber !== null ? { ticketNumber: call.ticketNumber } : {};
  const result = (outcome: AiActionOutcome, text: string, itemCount = 0, clientText = false): ReadActionResult => ({ name: call.name, params, outcome, itemCount, title, text, clientText });
  const status = (s: string) => t(`tickets.statuses.${s as 'new'}`);
  try {
    switch (call.name) {
      case 'ticket_status': {
        // Номера нет: искать нечего, источника нет, второй вызов не делается.
        if (call.ticketNumber === null) return result('not_found', '');
        // Только обращения самого клиента, не коллег (14.3: "его обращений"; HDA2, Б12, ответ владельца на вопрос 2).
        const found = (await listTickets({ actor: author }, { scope: 'mine', q: ref(call.ticketNumber) })).items.find((row) => row.number === call.ticketNumber);
        if (!found) return result('not_found', t('tez.lookup.ticketNotFound', { number: ref(call.ticketNumber) }));
        const date = found.modifiedOn.toISOString().slice(0, 10);
        return result('ok', t('tez.lookup.ticketStatus', { number: ref(found.number), title: found.title, status: status(found.status), date }), 1, true);
      }
      case 'open_tickets': {
        const rows = (await listTickets({ actor: author }, { scope: 'mine' })).items.filter((row) => OPEN_STATUSES.has(row.status) && row.number !== ctx.currentTicketNumber).slice(0, AI_ACTION_MAX_ITEMS);
        if (rows.length === 0) return result('empty', t('tez.lookup.openTicketsNone'));
        const lines = rows.map((row) => t('tez.lookup.ticketLine', { number: ref(row.number), title: row.title, status: status(row.status) }));
        return result('ok', [t('tez.lookup.openTickets'), ...lines].join('\n'), rows.length, true);
      }
      case 'known_problems': {
        const cards = (await listPublicProblems({ actor: author }, { locale: ctx.locale })).filter((card) => isActiveProblem(card.status)).slice(0, AI_ACTION_MAX_ITEMS);
        if (cards.length === 0) return result('empty', t('tez.lookup.problemsNone'));
        const lines = cards.flatMap((card) => [
          t('tez.lookup.problemLine', { number: ref(card.number), title: card.publicTitle, status: t(`problems.statuses.${card.status as 'fixing'}`) }),
          ...(card.workaround ? [t('tez.lookup.workaround', { title: card.workaround.title })] : []),
        ]);
        return result('ok', [t('tez.lookup.problems'), ...lines].join('\n'), cards.length);
      }
      case 'support_hours': {
        const groups = await supportHours({ actor: author });
        if (groups.length === 0) return result('empty', t('tez.lookup.hoursNone'));
        const day = (d: number) => t(`expect.weekdays.${String(d) as '0'}`);
        const ranges = groups.map((g) => `${g.days.length > 1 ? `${day(g.days[0]!)}-${day(g.days.at(-1)!)}` : day(g.days[0]!)} ${g.from}-${g.to}`).join(', ');
        return result('ok', t('expect.hours', { ranges }), groups.length);
      }
    }
  } catch {
    return result('failed', '');
  }
}
