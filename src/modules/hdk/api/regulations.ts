import 'server-only';
import { randomBytes } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { createTranslator } from 'next-intl';
import * as z from 'zod';
import type { StaffActor, SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { stripInvisible } from '@/modules/hdc/pref';
import { getPlaybook, listPlaybooks, moduleCatalog, type Playbook, playbooksForTransfer } from '@/modules/hdr/api';
import { TICKET_TYPES } from '@/modules/hdt/pref';
import ru from '../../../../messages/ru.json';
import { createDraftTx } from '../core/articles';
import { articleByNumberTx } from '../core/editor';
import { requireLevel } from '../core/levels';
import { type Block, safeParseSolutionDoc, type SolutionDoc } from '../doc-schema';
import { HdkError, parseOrThrow } from '../error';
import { ARTICLE_NUMBER_MAX, KB_LEVELS, TITLE_MAX } from '../pref';
import { kbPublished, kbRegulationBindings } from '../schema';

// Модуль hdk, слой api: регламенты поддержки вместо памяток первой линии (веха K4, поток Г, задача 11; ТЗ KB-54,
// 18.8 строка 4429; решение 17 плана K4, решение владельца 0229; решение 0237).
//
// Регламент это внутренняя статья вида regulation, привязанная к модулю и типу обращения (hdk_regulation_bindings).
// Перенос памяток (hub kb:playbooks-transfer) создаёт из каждой памятки черновик регламента во "Внутреннем" с автором,
// равным владельцу памятки, и привязку; "Коротко" пишет и публикует человек (решения 0209 и 0221). Пока регламент не
// опубликован, обращение показывает прежнюю памятку; таблица памяток в этом выпуске остаётся (решение 0228).
// Обращение читает регламент от имени сотрудника: опубликованная копия видна ему по уровню 1 во "Внутреннем".

export type TicketRegulation =
  | {
      kind: 'regulation';
      number: number;
      slug: string;
      title: string;
      locale: Locale;
      /** Модуль привязки; пусто: общий регламент типа. */
      moduleId: string | null;
      /** Пункты для флажков окна передачи: элементы списков и шаги документа копии, до 50. */
      items: string[];
      doc: SolutionDoc;
    }
  | { kind: 'playbook'; playbookId: string; moduleId: string | null; items: string[] };

/** Пунктов флажков не больше, чем принимает передача на вторую линию (hdt, transferInput.checklist). */
const ITEMS_MAX = 50;
const ITEM_MAX = 300;

const ticketType = z.enum(TICKET_TYPES);
const ticketInput = z.strictObject({ moduleId: z.uuid().nullable(), type: ticketType, locale: z.enum(LOCALES).optional() });
const bindInput = z.strictObject({ number: z.int().positive().max(ARTICLE_NUMBER_MAX), moduleId: z.uuid().nullable(), type: ticketType });

type Node = { type?: string; text?: string; content?: Node[] };
const textOf = (node: Node): string => (node.type === 'text' ? (node.text ?? '') : (node.content ?? []).map(textOf).join(''));

/** Пункты регламента: элементы списков верхнего уровня и шаги документа, по порядку. */
export function regulationItems(doc: SolutionDoc): string[] {
  const items: string[] = [];
  for (const block of doc.blocks as Node[]) {
    if (block.type === 'bulletList' || block.type === 'orderedList') for (const item of block.content ?? []) items.push(textOf(item.content?.[0] ?? {}));
    else if (block.type === 'step') items.push((block.content ?? []).map(textOf).join(' '));
  }
  return items.map((item) => item.replace(/\s+/g, ' ').trim().slice(0, ITEM_MAX)).filter(Boolean).slice(0, ITEMS_MAX);
}

/** Опубликованный регламент привязки модуля (или общий, moduleId null) и типа на языке страницы или по цепочке. */
async function publishedRegulation(actor: StaffActor, moduleId: string | null, type: string, locale: Locale): Promise<Extract<TicketRegulation, { kind: 'regulation' }> | null> {
  const locales = [locale, ...(['ru', 'uz', 'en'] as const).filter((l) => l !== locale)];
  const [row] = await withActor(actor, (tx) =>
    tx
      .select({ number: kbPublished.articleNumber, slug: kbPublished.slug, title: kbPublished.title, locale: kbPublished.locale, doc: kbPublished.doc })
      .from(kbRegulationBindings)
      .innerJoin(kbPublished, eq(kbPublished.articleId, kbRegulationBindings.articleId))
      .where(
        and(
          moduleId ? eq(kbRegulationBindings.moduleId, moduleId) : isNull(kbRegulationBindings.moduleId),
          eq(kbRegulationBindings.ticketType, type as (typeof TICKET_TYPES)[number]),
          eq(kbPublished.type, 'regulation'),
          sql`${kbPublished.locale} = any(${sql.param(locales)}::text[])`,
        ),
      )
      .orderBy(sql`array_position(${sql.param(locales)}::text[], ${kbPublished.locale})`)
      .limit(1),
  );
  if (!row) return null;
  const doc = safeParseSolutionDoc(row.doc);
  if (!doc.success) return null;
  return { kind: 'regulation', number: row.number, slug: row.slug, title: row.title, locale: row.locale, moduleId, items: regulationItems(doc.data), doc: doc.data };
}

const playbookView = (p: Playbook): TicketRegulation => ({ kind: 'playbook', playbookId: p.playbookId, moduleId: p.moduleId, items: p.items });

/**
 * Что показать в обращении при передаче на вторую линию (FR-LINE-10, KB-54). Порядок: опубликованный регламент модуля,
 * памятка модуля, опубликованный общий регламент типа, общая памятка типа. Так памятка модуля по-прежнему важнее
 * общей (решение 0031), а памятка уступает место регламенту только того же охвата и только после публикации.
 */
export async function regulationForTicket(ctx: StaffContext, input: { moduleId: string | null; type: string; locale?: Locale }): Promise<TicketRegulation | null> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const data = parseOrThrow(ticketInput, { moduleId: input.moduleId, type: input.type, ...(input.locale ? { locale: input.locale } : {}) });
  const locale = data.locale ?? 'ru';
  const playbook = await getPlaybook(ctx.actor, { moduleId: data.moduleId, type: data.type });
  if (data.moduleId) {
    const own = await publishedRegulation(ctx.actor, data.moduleId, data.type, locale);
    if (own) return own;
    if (playbook && playbook.moduleId === data.moduleId) return playbookView(playbook);
  }
  const general = await publishedRegulation(ctx.actor, null, data.type, locale);
  if (general) return general;
  return playbook && playbook.moduleId === null ? playbookView(playbook) : null;
}

/**
 * Привязать регламент к модулю и типу обращения (KB-54): статья вида regulation, уровень 4 в её пространстве. Пара
 * модуля и типа уже привязана: привязка переходит на новую статью. Журнал kb.regulation_bound той же транзакцией.
 */
export async function bindRegulation(ctx: StaffContext, input: unknown): Promise<void> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const data = parseOrThrow(bindInput, input);
  try {
    await withActor(ctx.actor, async (tx) => {
      const article = await articleByNumberTx(tx, data.number);
      if (!article) throw new HdkError('not_found');
      if (article.type !== 'regulation') throw new HdkError('invalid_input');
      await requireLevel(tx, article.spaceId, KB_LEVELS.publisher);
      await tx
        .insert(kbRegulationBindings)
        .values({ articleId: article.articleId, moduleId: data.moduleId, ticketType: data.type })
        .onConflictDoUpdate({ target: [kbRegulationBindings.moduleId, kbRegulationBindings.ticketType], set: { articleId: article.articleId } });
      await writeAudit(tx, { action: 'kb.regulation_bound', objectType: 'article', objectId: article.articleId, diff: { number: article.number, moduleId: data.moduleId, type: data.type } });
    });
  } catch (error) {
    if (error instanceof HdkError) throw error;
    // Прежняя статья пары в пространстве без уровня 4 (политика изменения строки).
    if (error && typeof error === 'object' && 'code' in error && (error as { code: unknown }).code === '42501') throw new HdkError('forbidden');
    throw error;
  }
}

/** Привязка на экране памяток: регламент, его охват, опубликован ли он и из какой памятки перенесён. */
export type RegulationBinding = { number: number; title: string; published: boolean; moduleId: string | null; type: (typeof TICKET_TYPES)[number]; sourcePlaybookId: string | null };

/**
 * Привязки регламентов, видимые сотруднику (экран "Памятки первой линии"). Заголовок из копии, иначе из последней
 * версии; статья, которую сотрудник не видит, в список не попадает (политики привязок и статей).
 */
export async function listRegulations(ctx: StaffContext): Promise<RegulationBinding[]> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const rows = await withActor(ctx.actor, (tx) =>
    tx.execute<{ number: string; title: string | null; published: boolean; module_id: string | null; ticket_type: (typeof TICKET_TYPES)[number]; source_playbook_id: string | null }>(sql`
      select a.number, b.module_id, b.ticket_type, b.source_playbook_id,
             exists (select 1 from hdk_published p where p.article_id = a.article_id) as published,
             coalesce((select p.title from hdk_published p where p.article_id = a.article_id order by p.locale = a.original_locale desc limit 1),
                      (select v.title from hdk_article_versions v where v.article_id = a.article_id order by v.locale = a.original_locale desc, v.created_on desc limit 1)) as title
        from hdk_regulation_bindings b
        join hdk_articles a on a.article_id = b.article_id
       order by b.ticket_type, b.module_id nulls first`),
  );
  return rows.rows.map((r) => ({ number: Number(r.number), title: r.title ?? '', published: r.published, moduleId: r.module_id, type: r.ticket_type, sourcePlaybookId: r.source_playbook_id }));
}

// --- Перенос памяток (hub kb:playbooks-transfer) ---

const newBlockId = () => randomBytes(12).toString('base64url');
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F]/g;
const clean = (text: string) => stripInvisible(text).replace(CONTROL, '').replace(/\s+/g, ' ').trim();

/** Документ черновика регламента: пункты памятки списком. */
function playbookDoc(items: readonly string[]): SolutionDoc {
  const paragraph = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newBlockId() }, content: [{ type: 'text' as const, text }] });
  const lines = items.map(clean).filter(Boolean);
  if (lines.length === 0) return { version: 1, blocks: [] };
  const list = { type: 'bulletList', attrs: { id: newBlockId() }, content: lines.map((text) => ({ type: 'listItem', content: [paragraph(text)] })) } as unknown as Block;
  return { version: 1, blocks: [list] };
}

/**
 * Черновики регламентов из памяток первой линии: по черновику на памятку во "Внутреннем" на русском, автор и владелец
 * статьи это владелец памятки, привязка к тем же модулю и типу с памяткой-источником. Памятка, у которой привязка уже
 * есть (перенесена раньше или пару привязал сотрудник), пропускается: повтор безвреден. Памятки не удаляются.
 */
export async function transferPlaybooks(system: SystemActor): Promise<{ created: number; skipped: number }> {
  if (system.type !== 'system') throw new HdkError('forbidden');
  const playbooks = await playbooksForTransfer(system);
  const modules = new Map((await moduleCatalog(system)).map((m) => [m.moduleId, m.name.ru ?? Object.values(m.name)[0] ?? m.code]));
  const t = createTranslator({ locale: 'ru', messages: ru, namespace: 'agent' });
  let created = 0;
  let skipped = 0;
  for (const playbook of playbooks) {
    const done = await withActor(system, async (tx) => {
      const [bound] = await tx
        .select({ bindingId: kbRegulationBindings.bindingId })
        .from(kbRegulationBindings)
        .where(
          sql`${kbRegulationBindings.sourcePlaybookId} = ${playbook.playbookId}::uuid
              or (${kbRegulationBindings.moduleId} is not distinct from ${playbook.moduleId}::uuid and ${kbRegulationBindings.ticketType} = ${playbook.type})`,
        )
        .limit(1)
        .for('update');
      if (bound) return false;
      const scope = playbook.moduleId ? (modules.get(playbook.moduleId) ?? t('playbooks.anyModule')) : t('playbooks.anyModule');
      const title = t('ticket.regulation.draftTitle', { module: scope, type: t(`ticket.types.${playbook.type}`) }).slice(0, TITLE_MAX);
      const article = await createDraftTx(tx, { locale: 'ru', title, audience: 'internal', type: 'regulation', moduleId: playbook.moduleId, ownerId: playbook.ownerId, doc: playbookDoc(playbook.items) });
      await tx.insert(kbRegulationBindings).values({ articleId: article.articleId, moduleId: playbook.moduleId, ticketType: playbook.type, sourcePlaybookId: playbook.playbookId });
      await writeAudit(tx, {
        action: 'kb.regulation_bound',
        objectType: 'article',
        objectId: article.articleId,
        diff: { number: article.number, moduleId: playbook.moduleId, type: playbook.type, playbookId: playbook.playbookId },
      });
      return true;
    });
    if (done) created++;
    else skipped++;
  }
  return { created, skipped };
}

async function publishedRows(ctx: StaffContext, locale: Locale) {
  const locales = [locale, ...(['ru', 'uz', 'en'] as const).filter((l) => l !== locale)];
  return withActor(ctx.actor, (tx) => tx.execute<{
      module_id: string | null; ticket_type: (typeof TICKET_TYPES)[number]; article_number: string; title: string; locale: Locale;
      doc: unknown; is_outdated: boolean; verified_until: string | null; flagged: boolean;
    }>(sql`
      select distinct on (b.module_id, b.ticket_type) b.module_id, b.ticket_type, p.article_number,
        p.title, p.locale, p.doc, p.is_outdated, a.verified_until::text, a.needs_review_reason is not null flagged
      from hdk_regulation_bindings b join hdk_published p using (article_id)
      left join hdk_articles a on a.article_id = b.article_id and a.space_id = any((select app.kb_spaces(2))::uuid[])
      where p.type = 'regulation'
      order by b.module_id, b.ticket_type, array_position(${sql.param(locales)}::text[], p.locale)`));
}

/** Только доступные сотруднику опубликованные шаги для каталога, с тем же выбором перевода, что в карточке. */
export async function publishedChecklists(ctx: StaffContext, language: unknown) {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const locale = parseOrThrow(z.enum(LOCALES), language);
  const result = await publishedRows(ctx, locale);
  return result.rows.flatMap((row) => {
    const doc = safeParseSolutionDoc(row.doc);
    if (!doc.success) return [];
    return [{
      moduleId: row.module_id, type: row.ticket_type, number: Number(row.article_number), title: row.title,
      locale: row.locale, published: true, items: regulationItems(doc.data), flagged: row.is_outdated || row.flagged,
    }];
  });
}

/** Один набор данных для всех сочетаний. Правила выбора совпадают с карточкой обращения. */
export async function regulationMatrix(ctx: StaffContext, input: unknown) {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const { locale, pairs } = parseOrThrow(z.object({
    locale: z.enum(['ru','uz','en']),
    pairs: z.array(z.object({ moduleId: z.uuid().nullable(), type: z.enum(TICKET_TYPES) })),
  }), input);
  const [books, rows] = await Promise.all([listPlaybooks(ctx), publishedRows(ctx, locale)]);
  const key = (id: string | null, type: string) => [id, type].join('/');
  const byBook = new Map(books.map((b) => [key(b.moduleId, b.type), b]));
  const byDoc = new Map(rows.rows.map((r) => [key(r.module_id, r.ticket_type), r]));
  return pairs.map(({ moduleId, type }) => {
    for (const id of moduleId ? [moduleId, null] : [null]) {
      const row = byDoc.get(key(id, type));
      if (row) {
        const doc = safeParseSolutionDoc(row.doc);
        if (doc.success) return { kind: 'regulation' as const, general: id === null, number: Number(row.article_number),
          title: row.title, locale: row.locale, steps: regulationItems(doc.data).length, verified: row.verified_until,
          flagged: row.is_outdated || row.flagged };
      }
      const book = byBook.get(key(id, type));
      if (book) return { kind: 'playbook' as const, general: id === null, steps: book.items.length };
    }
    return null;
  });
}
