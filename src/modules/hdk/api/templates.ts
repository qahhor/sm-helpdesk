import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { assertArticleLinksVisibleTx } from '../core/article-links';
import { hasLevelAnywhereTx } from '../core/tags';
import { deleteTemplateTx, insertTemplateTx, templateByIdTx, type TemplateRow, templatesTx, updateTemplateTx } from '../core/templates';
import { collectImageFileIds, safeParseSolutionDoc, solutionDocSchema, type SolutionDoc } from '../doc-schema';
import { HdkError } from '../error';
import { KB_LEVELS, TEMPLATE_NAME_MAX, TEMPLATE_POSITION_MAX, TEMPLATE_TYPES } from '../pref';

// Модуль hdk, слой api: шаблоны статей (веха K1, задача 5; KB-31, UX-W-12; решение 0205). Точки входа только для
// сотрудника. Шаблоны общие для всех пространств: читает сотрудник с уровнем 1 хотя бы в одном пространстве, создаёт,
// правит и удаляет управляющий (уровень 5 хотя бы в одном). Уровень проверяют и код (ответ "нет прав"), и база
// (политики миграции 0151). Шаблон по умолчанию не удаляется; его вид, язык и признак не меняются. Каждое изменение
// пишет журнал аудита той же транзакцией. Документ шаблона проходит ту же схему, что документ статьи, и не содержит
// изображений: снимок одного пространства в общем шаблоне не нужен.

export type { TemplateRow } from '../core/templates';
export type TemplateDetail = TemplateRow & { doc: SolutionDoc };

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}

/** Код ошибки PostgreSQL: withActor бросает ошибку драйвера с полем code. */
const pgCode = (error: unknown): string | undefined => (error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : undefined);

function mapDbError(error: unknown): never {
  if (error instanceof HdkError) throw error;
  const pg = pgCode(error);
  if (pg === '23505') throw new HdkError('conflict');
  if (pg === '23514' || pg === '23503' || pg === '22P02') throw new HdkError('invalid_input');
  if (pg === '42501') throw new HdkError('forbidden');
  throw error;
}

function requireStaff(ctx: StaffContext): void {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
}

const type = z.enum(TEMPLATE_TYPES);
const locale = z.enum(LOCALES);
const name = z.string().trim().min(1).max(TEMPLATE_NAME_MAX);
const position = z.int().min(0).max(TEMPLATE_POSITION_MAX).optional();
const doc = solutionDocSchema.refine((value) => collectImageFileIds(value).length === 0);
const listInput = z.strictObject({ type: type.optional(), locale: locale.optional() });
const idInput = z.strictObject({ templateId: z.uuid() });
const saveInput = z.union([z.strictObject({ templateId: z.uuid(), name, doc, position }), z.strictObject({ type, locale, name, doc, position })]);

/** Шаблоны, видимые сотруднику: вид, язык, по умолчанию первым (выбор "Новая статья", экран шаблонов). */
export async function listTemplates(ctx: StaffContext, input: unknown = {}): Promise<TemplateRow[]> {
  requireStaff(ctx);
  const filter = parse(listInput, input);
  return withActor(ctx.actor, (tx) => templatesTx(tx, filter));
}

/** Шаблон с документом; не виден или документ не проходит схему: null. */
export async function templateDetail(ctx: StaffContext, input: unknown): Promise<TemplateDetail | null> {
  requireStaff(ctx);
  const data = parse(idInput, input);
  const row = await withActor(ctx.actor, (tx) => templateByIdTx(tx, data.templateId));
  if (!row) return null;
  const parsed = safeParseSolutionDoc(row.doc);
  return parsed.success ? { ...row, doc: parsed.data } : null;
}

/** Новый шаблон вида и языка или новое название, документ и порядок шаблона. Только управляющий. */
export async function saveTemplate(ctx: StaffContext, input: unknown): Promise<{ templateId: string; created: boolean }> {
  requireStaff(ctx);
  const data = parse(saveInput, input);
  try {
    return await withActor(ctx.actor, async (tx) => {
      if ('templateId' in data) {
        const row = await templateByIdTx(tx, data.templateId);
        if (!row) throw new HdkError('not_found');
        if (!(await hasLevelAnywhereTx(tx, KB_LEVELS.manager))) throw new HdkError('forbidden');
        await assertArticleLinksVisibleTx(tx, data.doc);
        if (!(await updateTemplateTx(tx, row.templateId, data))) throw new HdkError('forbidden');
        await writeAudit(tx, { action: 'kb.template_saved', objectType: 'kb_template', objectId: row.templateId, diff: { type: row.type, locale: row.locale, name: data.name, from: row.name, created: false } });
        return { templateId: row.templateId, created: false };
      }
      if (!(await hasLevelAnywhereTx(tx, KB_LEVELS.manager))) throw new HdkError('forbidden');
      await assertArticleLinksVisibleTx(tx, data.doc);
      const templateId = await insertTemplateTx(tx, data);
      await writeAudit(tx, { action: 'kb.template_saved', objectType: 'kb_template', objectId: templateId, diff: { type: data.type, locale: data.locale as Locale, name: data.name, created: true } });
      return { templateId, created: true };
    });
  } catch (error) {
    mapDbError(error);
  }
}

/** Удаление шаблона управляющим; шаблон по умолчанию не удаляется (конфликт, в базе триггер). */
export async function deleteTemplate(ctx: StaffContext, input: unknown): Promise<void> {
  requireStaff(ctx);
  const data = parse(idInput, input);
  try {
    await withActor(ctx.actor, async (tx) => {
      const row = await templateByIdTx(tx, data.templateId);
      if (!row) throw new HdkError('not_found');
      if (!(await hasLevelAnywhereTx(tx, KB_LEVELS.manager))) throw new HdkError('forbidden');
      if (row.isDefault) throw new HdkError('conflict');
      if (!(await deleteTemplateTx(tx, row.templateId))) throw new HdkError('forbidden');
      await writeAudit(tx, { action: 'kb.template_deleted', objectType: 'kb_template', objectId: row.templateId, diff: { type: row.type, locale: row.locale, name: row.name } });
    });
  } catch (error) {
    mapDbError(error);
  }
}
