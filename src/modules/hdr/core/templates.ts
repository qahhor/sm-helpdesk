import 'server-only';
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm';
import { containsText } from '@/db/contains';
import { searchText } from '@/db/search';
import type { Tx } from '@/db/client';
import { type StaffActor, withActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import { HdrError, isUniqueViolation } from '../error';
import { type LocalizedText, replyTemplates } from '../schema';

// Модуль hdr, слой core: шаблоны ответов (FR-AG-06, 10.5; план M3, задача 10). Читают сотрудники, ведёт
// администратор: права держит политика RLS, код проверяет роль раньше, чтобы ответить кодом.

export type ReplyTemplate = {
  templateId: string;
  shortcut: string;
  title: string;
  body: LocalizedText;
  moduleId: string | null;
  isEnabled: boolean;
};

const columns = {
  templateId: replyTemplates.templateId,
  shortcut: replyTemplates.shortcut,
  title: replyTemplates.title,
  body: replyTemplates.body,
  moduleId: replyTemplates.moduleId,
  isEnabled: replyTemplates.isEnabled,
};

/** Одинаковый отбор для отдельного списка и справочников карточки. */
export function templateWhere({ q, moduleId }: { q?: string; moduleId?: string | null }) {
  return and(
    eq(replyTemplates.isEnabled, true),
    moduleId ? or(isNull(replyTemplates.moduleId), eq(replyTemplates.moduleId, moduleId)) : isNull(replyTemplates.moduleId),
    q ? or(containsText(replyTemplates.shortcut, q), searchText(replyTemplates.title, q)) : undefined,
  );
}

/** Включённые шаблоны для поля ответа: общие и шаблоны модуля обращения, с поиском по коду и названию. */
export async function listTemplatesTx(actor: StaffActor, opts: { q?: string; moduleId?: string | null }): Promise<ReplyTemplate[]> {
  return withActor(actor, (tx) =>
    tx
      .select(columns)
      .from(replyTemplates)
      .where(templateWhere(opts))
      .orderBy(asc(replyTemplates.shortcut)),
  );
}

/** Шаблоны по идентификаторам в транзакции вызывающего, включая выключенные: ответ правила автоматизации по шаблону. */
export async function templatesByIdTx(tx: Tx, templateIds: readonly string[]): Promise<Map<string, ReplyTemplate>> {
  if (templateIds.length === 0) return new Map();
  const rows = await tx.select(columns).from(replyTemplates).where(inArray(replyTemplates.templateId, [...new Set(templateIds)]));
  return new Map(rows.map((row) => [row.templateId, row]));
}

/** Все шаблоны для экрана настроек, включая выключенные. */
export async function listAllTemplatesTx(actor: StaffActor): Promise<ReplyTemplate[]> {
  return withActor(actor, (tx) => tx.select(columns).from(replyTemplates).orderBy(asc(replyTemplates.shortcut)));
}

/** Один шаблон для страницы правки (план HDR1, Е): только администратор, нет: null. */
export async function readTemplateTx(actor: StaffActor, templateId: string): Promise<ReplyTemplate | null> {
  if (actor.staffRole !== 'admin') throw new HdrError('forbidden');
  const [row] = await withActor(actor, (tx) => tx.select(columns).from(replyTemplates).where(eq(replyTemplates.templateId, templateId)));
  return row ?? null;
}

type TemplateFields = Pick<ReplyTemplate, 'title' | 'body' | 'moduleId' | 'isEnabled'>;
const FIELDS = ['title', 'body', 'moduleId', 'isEnabled'] as const;

/** Ключи объекта по порядку: jsonb из базы хранит ключи в своём порядке, а форма в своём. */
const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) => (item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item));

/** Изменённые поля шаблона с "было/стало": журнал говорит, что поменяли в тексте, который уходит клиентам (HDR1, Б2). */
function changedFields(before: TemplateFields, after: TemplateFields): Record<string, { from: unknown; to: unknown }> {
  const changed: Record<string, { from: unknown; to: unknown }> = {};
  for (const field of FIELDS) if (stable(before[field]) !== stable(after[field])) changed[field] = { from: before[field], to: after[field] };
  return changed;
}

/**
 * Новый шаблон или правка существующего. Код занят другим шаблоном: shortcut_taken (и при одновременном создании,
 * по уникальному ограничению). Нет шаблона: not_found. Правка без изменений ничего не пишет. Журнал `template.saved`
 * с признаком created, у правки изменённые поля с "было/стало" (план HDR1, А).
 */
export async function saveTemplateTx(actor: StaffActor, template: Omit<ReplyTemplate, 'templateId'> & { templateId?: string }): Promise<void> {
  if (actor.staffRole !== 'admin') throw new HdrError('forbidden');
  try {
    await withActor(actor, async (tx) => {
      const [taken] = await tx.select({ templateId: replyTemplates.templateId }).from(replyTemplates).where(eq(replyTemplates.shortcut, template.shortcut));
      if (taken && taken.templateId !== template.templateId) throw new HdrError('shortcut_taken');
      const values = { shortcut: template.shortcut, title: template.title, body: template.body, moduleId: template.moduleId, isEnabled: template.isEnabled };
      const summary = { shortcut: template.shortcut, moduleId: template.moduleId, isEnabled: template.isEnabled };
      if (!template.templateId) {
        const [created] = await tx.insert(replyTemplates).values(values).returning({ templateId: replyTemplates.templateId });
        if (!created) throw new Error('hdr: шаблон не добавлен');
        await writeAudit(tx, { action: 'template.saved', objectType: 'reply_template', objectId: created.templateId, diff: { created: true, ...summary } });
        return;
      }
      const [before] = await tx.select(columns).from(replyTemplates).where(eq(replyTemplates.templateId, template.templateId)).for('update');
      if (!before) throw new HdrError('not_found');
      const changed = changedFields(before, values);
      if (before.shortcut !== template.shortcut) changed.shortcut = { from: before.shortcut, to: template.shortcut };
      if (Object.keys(changed).length === 0) return;
      await tx.update(replyTemplates).set(values).where(eq(replyTemplates.templateId, template.templateId));
      await writeAudit(tx, { action: 'template.saved', objectType: 'reply_template', objectId: template.templateId, diff: { created: false, ...summary, changed } });
    });
  } catch (error) {
    if (isUniqueViolation(error, 'hdr_reply_templates_u1')) throw new HdrError('shortcut_taken');
    throw error;
  }
}
