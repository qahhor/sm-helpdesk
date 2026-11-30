import 'server-only';
import { and, asc, desc, eq, type SQL } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import type { TemplateType } from '../pref';
import { kbTemplates } from '../schema';

// Модуль hdk, слой core: шаблоны статей внутри withActor (веха K1, задача 5; KB-31; решение 0205). Что актору видно и
// что он может менять, решают политики миграции 0151; слой api проверяет уровень ещё раз до записи, чтобы ответить
// "нет прав", а не "не найдено".

export type TemplateRow = {
  templateId: string;
  type: TemplateType;
  locale: Locale;
  name: string;
  position: number;
  isDefault: boolean;
  modifiedOn: Date;
};

const columns = {
  templateId: kbTemplates.templateId,
  type: kbTemplates.type,
  locale: kbTemplates.locale,
  name: kbTemplates.name,
  position: kbTemplates.position,
  isDefault: kbTemplates.isDefault,
  modifiedOn: kbTemplates.modifiedOn,
};

/** Видимые актору шаблоны: вид, язык, по умолчанию первым, затем порядок и название. */
export async function templatesTx(tx: Tx, filter: { type?: TemplateType; locale?: Locale } = {}): Promise<TemplateRow[]> {
  const where: SQL[] = [];
  if (filter.type) where.push(eq(kbTemplates.type, filter.type));
  if (filter.locale) where.push(eq(kbTemplates.locale, filter.locale));
  return tx
    .select(columns)
    .from(kbTemplates)
    .where(where.length > 0 ? and(...where) : undefined)
    .orderBy(asc(kbTemplates.type), asc(kbTemplates.locale), desc(kbTemplates.isDefault), asc(kbTemplates.position), asc(kbTemplates.name));
}

export type TemplateWithDoc = TemplateRow & { doc: unknown };

export async function templateByIdTx(tx: Tx, templateId: string): Promise<TemplateWithDoc | null> {
  const [row] = await tx
    .select({ ...columns, doc: kbTemplates.doc })
    .from(kbTemplates)
    .where(eq(kbTemplates.templateId, templateId))
    .limit(1);
  return row ?? null;
}

/** Шаблон по умолчанию вида и языка; нет строки: null (тогда заготовка из подписей, template.ts). */
export async function defaultTemplateTx(tx: Tx, type: TemplateType, locale: Locale): Promise<TemplateWithDoc | null> {
  const [row] = await tx
    .select({ ...columns, doc: kbTemplates.doc })
    .from(kbTemplates)
    .where(and(eq(kbTemplates.type, type), eq(kbTemplates.locale, locale), eq(kbTemplates.isDefault, true)))
    .limit(1);
  return row ?? null;
}

export type TemplateInput = { name: string; doc: { version: 1; blocks: unknown[] }; position?: number };

export async function insertTemplateTx(tx: Tx, input: TemplateInput & { type: TemplateType; locale: Locale }): Promise<string> {
  const [row] = await tx
    .insert(kbTemplates)
    .values({ type: input.type, locale: input.locale, name: input.name, doc: input.doc, ...(input.position !== undefined ? { position: input.position } : {}) })
    .returning({ templateId: kbTemplates.templateId });
  return row!.templateId;
}

/** Ложь: строку не изменила политика (нет прав) или её нет. */
export async function updateTemplateTx(tx: Tx, templateId: string, input: TemplateInput): Promise<boolean> {
  const rows = await tx
    .update(kbTemplates)
    .set({ name: input.name, doc: input.doc, ...(input.position !== undefined ? { position: input.position } : {}) })
    .where(eq(kbTemplates.templateId, templateId))
    .returning({ templateId: kbTemplates.templateId });
  return rows.length > 0;
}

export async function deleteTemplateTx(tx: Tx, templateId: string): Promise<boolean> {
  const rows = await tx.delete(kbTemplates).where(eq(kbTemplates.templateId, templateId)).returning({ templateId: kbTemplates.templateId });
  return rows.length > 0;
}
