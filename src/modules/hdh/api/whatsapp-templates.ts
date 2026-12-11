import 'server-only';
import { and, asc, eq, notInArray, sql } from 'drizzle-orm';
import { type SystemActor, withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdu/api';
import { HdhError } from '../error';
import { waTemplates } from '../schema';
import type { ChannelAccount } from '../adapter';
import { accountsOfKind } from '../core/accounts';
import { whatsappFor } from '../core/whatsapp-clients';

// Модуль hdh, слой api: шаблоны сообщений WhatsApp (веха C5; ТЗ 19.13 "wa_templates", CH-33; план C5, решение 5).
// Синхронизация с кабинетом Meta: название, язык, категория, состояние утверждения, текст и число переменных. Раз в
// сутки задачей и кнопкой администратора. Шаблоны, которых в Meta больше нет, удаляются из списка.

const SYSTEM: SystemActor = { type: 'system', job: 'channel.whatsapp' };

export type WaTemplateRow = { name: string; locale: string; category: string; status: string; variables: number; syncedOn: Date };

/** Синхронизация шаблонов каждого номера WhatsApp (решение 0340). Номеров нет или клиенты выключены: 0. */
export async function syncWhatsAppTemplates(system: SystemActor = SYSTEM): Promise<number> {
  if (system?.type !== 'system') throw new HdhError('forbidden');
  let total = 0;
  for (const account of await accountsOfKind(system, 'whatsapp_number')) total += await syncOne(system, account);
  return total;
}

async function syncOne(system: SystemActor, account: ChannelAccount): Promise<number> {
  const api = await whatsappFor(account);
  if (!api.enabled) return 0;
  const wabaId = typeof account.config.wabaId === 'string' ? account.config.wabaId : null;
  if (!wabaId) return 0;
  const list = (await api.templates(wabaId)).filter((t) => /^[a-z0-9_]+$/.test(t.name) && t.name.length <= 512 && /^[a-z]{2,3}(_[A-Z]{2})?$/.test(t.language));
  await withActor(system, async (tx) => {
    for (const t of list)
      await tx
        .insert(waTemplates)
        .values({ accountId: account.accountId, name: t.name, locale: t.language, category: t.category.slice(0, 40) || 'UNKNOWN', status: t.status.slice(0, 40) || 'UNKNOWN', body: t.body.slice(0, 2048), variables: Math.min(t.variables, 20), syncedOn: sql`now()` })
        .onConflictDoUpdate({
          target: [waTemplates.accountId, waTemplates.name, waTemplates.locale],
          set: { category: t.category.slice(0, 40) || 'UNKNOWN', status: t.status.slice(0, 40) || 'UNKNOWN', body: t.body.slice(0, 2048), variables: Math.min(t.variables, 20), syncedOn: sql`now()` },
        });
    const keep = list.map((t) => `${t.name}|${t.language}`);
    await tx
      .delete(waTemplates)
      .where(and(eq(waTemplates.accountId, account.accountId), ...(keep.length > 0 ? [notInArray(sql<string>`${waTemplates.name} || '|' || ${waTemplates.locale}`, keep)] : [])));
  });
  return list.length;
}

/** Кнопка "Синхронизировать шаблоны" на экране "Каналы": только администратор. */
export async function syncWhatsAppTemplatesNow(ctx: StaffContext): Promise<number> {
  if (ctx?.actor?.type !== 'staff' || ctx.actor.staffRole !== 'admin') throw new HdhError('forbidden');
  return syncWhatsAppTemplates(SYSTEM);
}

/** Шаблоны для экрана "Каналы" (читают сотрудники). */
export async function whatsappTemplates(ctx: StaffContext): Promise<WaTemplateRow[]> {
  if (ctx?.actor?.type !== 'staff') throw new HdhError('forbidden');
  return withActor(ctx.actor, (tx) =>
    tx
      .select({ name: waTemplates.name, locale: waTemplates.locale, category: waTemplates.category, status: waTemplates.status, variables: waTemplates.variables, syncedOn: waTemplates.syncedOn })
      .from(waTemplates)
      .orderBy(asc(waTemplates.name), asc(waTemplates.locale))
      .limit(500),
  );
}
