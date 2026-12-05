import 'server-only';
import { and, desc, eq, inArray } from 'drizzle-orm';
import * as z from 'zod';
import { GAP_SOURCES } from '@/modules/hdk/pref';
import { anonymizeForAgent } from '../anonymize';
import { defineTool } from '../tool';
import { AGENT_NOTICE, moment, notice, str, UNTRUSTED_HINT } from '../util';
import { agentGapsView } from '../views';
import { cap, moduleCode, moduleCodes, moduleIdOf } from './common';

// Пробелы в знаниях для AI-сотрудника (веха K8, часть 2а, поток Б; ТЗ KB-56; план K8-2, решение 10; решение 0259):
// list_kb_gaps. Открытые и запланированные темы из представления hda_agent_gaps: тема, модуль, источник, число и дата
// последнего случая. Примеров запросов клиентов нет ни в представлении, ни в ответе (ответ владельца 2). Тема это
// текст запроса или заголовка обращения после маски данных: она ещё раз обезличивается общими правилами и лежит в
// untrusted_text. Номер статьи темы только из пространства, открытого агенту.

const GAPS_MAX = 50;
const AGENT_GAP_STATUSES = ['open', 'planned'] as const;
const clean = (text: string) => anonymizeForAgent(text, { people: [], orgTerms: [] }).text;

const gapItem = z.strictObject({
  id: z.uuid(),
  module: str(80).nullable(),
  source: z.enum(GAP_SOURCES),
  locale: str(5),
  count: z.number().int(),
  last_seen_on: moment,
  status: z.enum(AGENT_GAP_STATUSES),
  article_number: z.number().int().nullable(),
  untrusted_text: z.strictObject({ topic: str(201) }),
});

export const listKbGaps = defineTool({
  name: 'list_kb_gaps',
  kind: 'read',
  description: `Knowledge gaps: topics clients searched for or asked about without a matching article, by frequency over the last 90 days. Open and planned topics with module code, source (search, ticket, ai_handoff), count, last seen date and the article number if one exists in a space open to you. Client request examples are never returned. To draft an article for a gap, call draft_article with gap_ref. At most ${GAPS_MAX}. ${UNTRUSTED_HINT}`,
  input: z.strictObject({
    status: z.enum(AGENT_GAP_STATUSES).optional(),
    module: moduleCode.optional(),
    source: z.enum(GAP_SOURCES).optional(),
    limit: z.number().int().min(1).max(GAPS_MAX).default(20),
  }),
  output: z.strictObject({ notice, items: z.array(gapItem).max(GAPS_MAX) }),
  async run(tx, _actor, args) {
    const v = agentGapsView;
    const moduleId = await moduleIdOf(tx, args.module);
    const rows = await tx
      .select()
      .from(v)
      .where(
        and(
          args.status ? eq(v.status, args.status) : inArray(v.status, [...AGENT_GAP_STATUSES]),
          moduleId ? eq(v.moduleId, moduleId) : undefined,
          args.source ? eq(v.source, args.source) : undefined,
        ),
      )
      .orderBy(desc(v.count), desc(v.lastSeenOn), v.gapId)
      .limit(args.limit);
    const code = await moduleCodes(
      tx,
      rows.map((row) => row.moduleId),
    );
    const items = rows.map((row) => ({
      id: row.gapId,
      module: code(row.moduleId),
      source: row.source as (typeof GAP_SOURCES)[number],
      locale: row.locale,
      count: row.count,
      last_seen_on: row.lastSeenOn.toISOString(),
      status: row.status as (typeof AGENT_GAP_STATUSES)[number],
      article_number: row.articleNumber,
      untrusted_text: { topic: cap(clean(row.topic), 200) },
    }));
    return { result: { notice: AGENT_NOTICE, items }, objectRefs: items.map((item) => ({ kind: 'gap' as const, ref: item.id })) };
  },
});

export const gapTools = [listKbGaps];
