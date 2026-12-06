'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { connectTelegram, createTestChannel, isHdhError, setChannelStatus } from '@/modules/hdh/api/accounts';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия раздела "Каналы" (ТЗ 19.14, CH-20; веха C0). Права, свежесть входа и данные проверяет модуль hdh, роль ещё
// раз проверяют политики базы. Адрес вебхука заглушки возвращается только в ответе на создание и показывается один раз.

const KNOWN_ERRORS = new Set(['forbidden', 'stale_session', 'invalid_input', 'not_found', 'test_channel_off', 'telegram_off', 'telegram_unavailable']);

export type CreateChannelState = { error?: string; created?: { webhookPath: string } };

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
};

const codeOf = (error: unknown): string => {
  if (!isHdhError(error)) throw error;
  return KNOWN_ERRORS.has(error.code) ? error.code : 'invalid_input';
};

export async function createTestChannelAction(_previous: CreateChannelState, form: FormData): Promise<CreateChannelState> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  try {
    const created = await createTestChannel(staff, { name: text(form, 'name') });
    // Таблица каналов перерисовывается с новым аккаунтом (проверка C0).
    refresh();
    return { created: { webhookPath: created.webhookPath } };
  } catch (error) {
    return { error: codeOf(error) };
  }
}

/** "Подключить Telegram" и "Переподключить" (веха C1, план C1, решение 1). */
export async function connectTelegramAction(): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const locale = await getLocale();
  let outcome = 'done=telegram';
  try {
    await connectTelegram(staff);
  } catch (error) {
    outcome = `error=${codeOf(error)}`;
  }
  redirect(`/${locale}/agent/settings/channels?${outcome}`);
}

export async function setChannelStatusAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const locale = await getLocale();
  let outcome = 'done=status';
  try {
    await setChannelStatus(staff, { accountId: text(form, 'accountId'), status: text(form, 'status') });
  } catch (error) {
    outcome = `error=${codeOf(error)}`;
  }
  redirect(`/${locale}/agent/settings/channels?${outcome}`);
}
