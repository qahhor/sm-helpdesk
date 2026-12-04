import { scanText } from '@/modules/hdc/pref';
import type { DraftMessage, Redaction } from './assemble';
import { AI_INPUT_MAX_CHARS } from './pref';
import { clip, escapeData, messageTag, orgRedactions, REDACTED, redactTerms, replaceAddresses, sanitizeForAi } from './util';

// Модуль hda: вход модели для черновика статьи с Claude (веха K5, задача 11; KB-11, решение 17 плана K5; 14.3 ТЗ,
// решение владельца 0245). В типах только разрешённое:
//   - из статьи или заметки о релизе: заголовок, "Коротко" и текст блоков опубликованной копии с видом блока (без
//     адресов ссылок, изображений и их описаний, повторно используемых блоков, заметок для сотрудников, замечаний
//     рецензентов, комментариев читателей, автора и истории); блоков до 60, текста до 20 000 знаков;
//   - из опубликованного релиза: заголовок, вступление и тексты пунктов с видом; те же пределы и очистка адресов;
//   - из обращений: тема, описание и публичные сообщения 2-5 закрытых обращений организаций с включённой AI-обработкой,
//     в той же форме, что вход черновика решения (assembleDraftData): автор назван ролью, имена людей, название и ИНН
//     организации вырезаны; общий предел 8000 знаков, поровну на обращение.
// Перед отправкой текст очищается (невидимые знаки, почта, телефоны) и экранируется: модель получает его как данные.

/** Блок опубликованной статьи для модели: вид блока и его текст без разметки. */
export type DraftSourceBlock = { kind: string; text: string };
/** Одно обращение источника: публичная переписка и что из неё вырезать. */
export type DraftTicket = { title: string; description: string; messages: readonly DraftMessage[]; redaction: Redaction };
export type DraftSource =
  | { kind: 'article' | 'release_note' | 'release'; title: string; summary: string; blocks: readonly DraftSourceBlock[] }
  | { kind: 'tickets'; tickets: readonly DraftTicket[] };

/** Пределы статьи-источника: как у проверки качества (решение 8 плана K5). */
export const DRAFT_ARTICLE_LIMITS = { blocks: 60, chars: 20_000 } as const;
const KIND = /^[a-z_]{1,20}$/;

/** Текст статьи-источника в том же виде, что у проверки качества: очистка, адреса меткой, экранирование (0244, B-M3). */
const plain = (text: string) => escapeData(replaceAddresses(sanitizeForAi(scanText(text))));

// Обращения входят в один запрос модели. В каждом из них могут упомянуть участника или компанию другого источника.
function ticketTerms(tickets: readonly DraftTicket[]) {
  const split = (names: readonly string[]) => [...new Set(names.flatMap((n) => [n, ...n.split(/\s+/)]))];
  return [
    ...split(tickets.flatMap((t) => t.redaction.clientNames)).map((term) => ({ term, label: REDACTED.client })),
    ...split(tickets.flatMap((t) => t.redaction.staffNames)).map((term) => ({ term, label: REDACTED.staff })),
    ...orgRedactions([...new Set(tickets.flatMap((t) => t.redaction.orgTerms))], REDACTED.org),
  ];
}

/** Одно обращение в теге <ticket>: тема, описание, сообщения по ролям; budget знаков на текст обращения. */
function ticketData(ticket: DraftTicket, budget: number, terms: ReturnType<typeof ticketTerms>): string {
  let left = budget;
  const take = (text: string) => {
    const clean = escapeData(sanitizeForAi(redactTerms(scanText(text), terms)));
    const out = clip(clean, Math.max(0, left));
    left -= out.length;
    return out;
  };
  const lines = [messageTag('client', take(ticket.title), 'title'), messageTag('client', take(ticket.description), 'description')];
  for (const m of ticket.messages) {
    if (left <= 0) break;
    lines.push(messageTag(m.role, take(m.body)));
  }
  return `<ticket>\n${lines.join('\n')}\n</ticket>`;
}

export function assembleArticleDraftData(input: { type: string; locale: string; source: DraftSource }): string {
  const head = `Вид статьи: ${input.type}; Язык ответа: ${input.locale}`;
  const { source } = input;
  if (source.kind === 'tickets') {
    const share = Math.floor(AI_INPUT_MAX_CHARS / Math.max(1, source.tickets.length));
    const terms = ticketTerms(source.tickets);
    return `${head}\n<draft_source kind="tickets">\n${source.tickets.map((ticket) => ticketData(ticket, share, terms)).join('\n')}\n</draft_source>`;
  }
  let left = DRAFT_ARTICLE_LIMITS.chars;
  const take = (text: string) => {
    const out = clip(plain(text), Math.max(0, left));
    left -= out.length;
    return out;
  };
  const lines = [`<title>${take(source.title)}</title>`, `<summary>${take(source.summary)}</summary>`];
  for (const block of source.blocks.slice(0, DRAFT_ARTICLE_LIMITS.blocks)) {
    if (left <= 0) break;
    lines.push(`<block kind="${KIND.test(block.kind) ? block.kind : 'paragraph'}">${take(block.text)}</block>`);
  }
  return `${head}\n<draft_source kind="${source.kind}">\n${lines.join('\n')}\n</draft_source>`;
}
