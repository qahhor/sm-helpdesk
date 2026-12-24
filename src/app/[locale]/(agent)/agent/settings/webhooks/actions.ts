'use server';

import { revalidatePath } from 'next/cache';
import { fromParams, href, UUID, WEBHOOKS } from './directory';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireStaffActor, type StaffContext } from '@/modules/hdu/api';
import { createWebhook, deleteWebhook, isHdwError, retryFailedWebhookDeliveries, retryWebhookDelivery, rotateWebhookSecret, sendTestWebhook, updateWebhook } from '@/modules/hdw/api';

// Действия раздела "Вебхуки" (FR-AUTO-10, FR-ADM-11; план M8, задача 5). Права, свежесть входа, данные и адрес
// проверяет модуль hdw. Секрет подписи возвращается только в ответе на создание адреса и на смену секрета: страница
// показывает его из состояния формы, после перезагрузки его уже нет нигде.

const KNOWN_ERRORS = new Set(['forbidden', 'stale_session', 'invalid_input', 'invalid_url', 'not_found', 'endpoint_disabled', 'too_many']);
function selectionOf(form: FormData) {
  return fromParams({ find: form.get('find'), view: form.get('view'), status: form.get('status'), cursor: form.get('cursor'), tab: form.get('tab') });
}

export type WebhookFormValues = { name: string; url: string; events: string[]; isEnabled: boolean };
export type WebhookFormState = { error?: string; reauth?: boolean; values?: WebhookFormValues; created?: { endpointId: string; secret: string } };
export type SecretState = { error?: string; reauth?: boolean; secret?: string };

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
};

async function failure(error: unknown): Promise<{ error: string; reauth: boolean }> {
  if (!isHdwError(error)) throw error;
  const t = await getTranslations('agent.settings.webhooks');
  const code = KNOWN_ERRORS.has(error.code) ? error.code : 'invalid_input';
  return { error: t(`errors.${code}`), reauth: code === 'stale_session' };
}

/**
 * Добавить адрес или изменить существующий. Новый адрес: в состоянии формы возвращается секрет подписи, форма
 * показывает его один раз. Правка: переход на страницу адреса.
 */
export async function saveWebhookAction(_previous: WebhookFormState, form: FormData): Promise<WebhookFormState> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const locale = await getLocale();
  const endpointId = text(form, 'endpointId');
  const values: WebhookFormValues = {
    name: text(form, 'name'),
    url: text(form, 'url'),
    events: form.getAll('events').filter((value): value is string => typeof value === 'string'),
    isEnabled: form.get('isEnabled') === 'on',
  };
  try {
    if (endpointId === '') {
      const created = await createWebhook(staff, values);
      revalidatePath('/' + locale + WEBHOOKS);
      return { created };
    }
    await updateWebhook(staff, { endpointId, ...values });
  } catch (error) {
    return { ...(await failure(error)), values };
  }
  const selection = { ...selectionOf(form), tab: 'settings' as const };
  revalidatePath('/' + locale + WEBHOOKS);
  revalidatePath('/' + locale + WEBHOOKS + '/' + endpointId);
  redirect('/' + locale + href(selection, endpointId, { done: 'saved' }));
}

/** Сменить секрет подписи: новый секрет возвращается в состоянии и показывается один раз. */
export async function rotateSecretAction(_previous: SecretState, form: FormData): Promise<SecretState> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  try {
    return await rotateWebhookSecret(staff, { endpointId: text(form, 'endpointId') });
  } catch (error) {
    return failure(error);
  }
}

async function run<T>(form: FormData, action: (staff: StaffContext, endpointId: string) => Promise<T>,
  done: string | ((result: T) => { done: string; count?: string }), toList: boolean, notFound = 'not_found'): Promise<never> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const prefix = '/' + await getLocale();
  const endpointId = text(form, 'endpointId');
  const selection = selectionOf(form);
  let result: T;
  try {
    result = await action(staff, endpointId);
  } catch (error) {
    if (!isHdwError(error)) throw error;
    const code = error.code === 'not_found' ? notFound : KNOWN_ERRORS.has(error.code) ? error.code : 'invalid_input';
    redirect(prefix + href(selection, UUID.test(endpointId) ? endpointId : undefined, { error: code }));
  }
  revalidatePath(prefix + WEBHOOKS);
  revalidatePath(prefix + WEBHOOKS + '/' + endpointId);
  const feedback = typeof done === 'string' ? { done } : done(result);
  redirect(prefix + href(selection, toList ? undefined : endpointId, feedback));
}

/** Проверочная отправка: событие test с образцом тела. Итог виден в журнале доставок. */
export async function sendTestAction(form: FormData): Promise<void> {
  await run(form, (staff, endpointId) => sendTestWebhook(staff, { endpointId }), 'tested', false);
}

/** Повторить недоставленный запрос одной попыткой (GAP1, А8, решение 0528). Доставка уже не failed: not_retryable. */
export async function retryDeliveryAction(form: FormData): Promise<void> {
  await run(form, (staff, endpointId) => retryWebhookDelivery(staff, { endpointId, deliveryId: text(form, 'deliveryId') }), 'retried', false, 'not_retryable');
}

/** Повторить неуспешные доставки адреса за сутки (HDW1, У7): по одной попытке каждой, одна запись журнала. */
export async function retryFailedAction(form: FormData): Promise<void> {
  await run(form, (staff, endpointId) => retryFailedWebhookDeliveries(staff, { endpointId }), ({ queued }) => queued ? { done: 'retriedMany', count: String(queued) } : { done: 'retriedNone' }, false);
}

export async function deleteWebhookAction(form: FormData): Promise<void> {
  await run(form, (staff, endpointId) => deleteWebhook(staff, { endpointId }), 'deleted', true);
}
