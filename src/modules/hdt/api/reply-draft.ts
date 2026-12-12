import 'server-only';
import { eq } from 'drizzle-orm';
import * as z from 'zod';
import type { ClientActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { FALLBACKS, LOCALES, type Locale } from '@/i18n/locales';
import { assistantSolution } from '@/modules/hdk/api/assistant';
import { isListedType } from '@/modules/hdk/pref';
import { replyRole } from '@/modules/hdu/api/recipients';
import type { StaffContext } from '@/modules/hdu/api';
import { assertCanWrite } from '../core/agent-actions';
import { HdtError } from '../error';
import { numberInput, parseInput } from '../input';
import { tickets } from '../schema';

// Модуль hdt, слой api: источник черновика ответа из решения (веха CMP1-1, часть А; решение 0350, п. 1). Модель не
// вызывается. Сотрудник с правом ответа выбирает опубликованное решение, функция читает его копию hdk_published от
// имени автора обращения (как помощник первой линии, hdk/api/assistant.ts): внутреннее, фрагмент для AI и статью,
// которую клиент не откроет, сотрудник клиенту не вставит. Язык: язык обращения, затем запасные по FALLBACKS
// (FR-SOL-10); машинный перевод годится, только если совпал с оригиналом по инвариантам. Текст черновика собирает
// страница чистой функцией replyDraftText из шаблонов на языке обращения.

const input = z.strictObject({ number: numberInput, article: numberInput });

export type ReplyDraftSource = {
  /** Номер статьи: ссылка /{язык}/help/a/{номер}. */
  number: number;
  /** Язык копии, из которой взяты строки. */
  locale: Locale;
  /** Язык обращения: на нём страница берёт шаблоны черновика. */
  ticketLocale: Locale;
  title: string;
  lines: string[];
  /** Копии на языке обращения нет: строки на запасном языке. */
  otherLanguage: boolean;
};

const asLocale = (value: string): Locale => ((LOCALES as readonly string[]).includes(value) ? (value as Locale) : 'ru');

export async function replyDraftSource(ctx: StaffContext, raw: unknown): Promise<ReplyDraftSource> {
  assertCanWrite(ctx.actor);
  const data = parseInput(input, raw);
  const [ticket] = await withActor(ctx.actor, (tx) =>
    tx.select({ orgId: tickets.orgId, authorId: tickets.authorId, locale: tickets.locale }).from(tickets).where(eq(tickets.number, data.number)).limit(1),
  );
  if (!ticket) throw new HdtError('not_found');
  // Автор больше не участник организации: проверить, что он откроет статью, нельзя, черновика нет.
  const role = await replyRole(ticket.authorId, ticket.orgId);
  if (!role) throw new HdtError('not_found');
  const author: ClientActor = { type: 'client', userId: ticket.authorId, orgId: ticket.orgId, orgRole: role };
  const ticketLocale = asLocale(ticket.locale);
  for (const locale of [ticketLocale, ...FALLBACKS[ticketLocale]]) {
    const solution = await assistantSolution(author, { number: data.article, locale });
    if (!solution || !solution.invariantsOk) continue;
    // Фрагмент для AI страницы у клиента не имеет: вставлять его как решение со ссылкой нельзя.
    if (!isListedType(solution.type)) throw new HdtError('not_found');
    const lines = solution.fullText.split('\n').filter((line) => line.trim() !== '');
    if (lines.length === 0) continue;
    return { number: solution.number, locale: solution.locale, ticketLocale, title: solution.title, lines, otherLanguage: solution.locale !== ticketLocale };
  }
  throw new HdtError('not_found');
}
