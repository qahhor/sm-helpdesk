'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { connectSiteChat, connectTelegram, connectWhatsApp, createTestChannel, isHdhError, setChannelStatus, setPrimaryChannel } from '@/modules/hdh/api/accounts';
import { saveWhatsAppBilling, WA_CATEGORIES } from '@/modules/hdh/api/whatsapp-admin';
import { saveChannelProfile, saveWidgetOrigins } from '@/modules/hdh/api/widgets';
import { syncWhatsAppTemplatesNow } from '@/modules/hdh/api/whatsapp-templates';
import { bindGroup, setGroupLang, unbindGroup } from '@/modules/hdh/api/groups';
import { connectPbx, savePbxSettings, setStaffExtension } from '@/modules/hdh/api/calls';
import { saveRecordingSettings } from '@/modules/hdh/api/recordings';
import { requireStaffActor } from '@/modules/hdu/api';
import { groupErrorOutcome } from './group-outcome';

// Действия раздела "Каналы" (ТЗ 19.14, CH-20; веха C0). Права, свежесть входа и данные проверяет модуль hdh, роль ещё
// раз проверяют политики базы. Адрес вебхука заглушки возвращается только в ответе на создание и показывается один раз.

const KNOWN_ERRORS = new Set(['forbidden', 'stale_session', 'invalid_input', 'not_found', 'test_channel_off', 'telegram_off', 'telegram_unavailable', 'group_unavailable', 'pbx_off', 'extension_taken', 'warning_required', 'telegram_privacy_off', 'group_bot_admin', 'telegram_duplicate', 'origin_taken']);

export type CreateChannelState = { error?: string; created?: { webhookPath: string } };

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
};

/** Необязательное поле формы: пустое не передаётся (секрет не меняется, берётся основная АТС). */
const optional = (form: FormData, name: string): string | undefined => {
  const value = text(form, name).trim();
  return value === '' ? undefined : value;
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

/** Группы проектов (веха C2, CH-24): привязка, отвязка и язык бота; care и admin. */
async function groupAction(done: string, run: (staff: Awaited<ReturnType<typeof requireStaffActor>>) => Promise<void>): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin', 'care'] });
  const locale = await getLocale();
  let outcome = `done=${done}`;
  try {
    await run(staff);
  } catch (error) {
    // Права администратора у бота в группе (веха CA, CH-55): своё объяснение, как их снять; Telegram не ответил: повторить.
    outcome = `error=${groupErrorOutcome(codeOf(error))}`;
  }
  redirect(`/${locale}/agent/settings/channels?${outcome}#groups`);
}

export async function bindGroupAction(form: FormData): Promise<void> {
  await groupAction('groupLinked', (staff) => bindGroup(staff, { threadId: text(form, 'threadId'), orgId: text(form, 'orgId') }));
}

export async function unbindGroupAction(form: FormData): Promise<void> {
  await groupAction('groupUnlinked', (staff) => unbindGroup(staff, { threadId: text(form, 'threadId') }));
}

export async function setGroupLangAction(form: FormData): Promise<void> {
  await groupAction('groupLang', (staff) => setGroupLang(staff, { threadId: text(form, 'threadId'), lang: text(form, 'lang') }));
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

/** "Добавить бота" по токену от BotFather (решение 0340): ещё один бот портала со своим секретом вебхука. */
export async function connectTelegramTokenAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const locale = await getLocale();
  let outcome = 'done=telegram';
  try {
    await connectTelegram(staff, { token: text(form, 'token').trim() });
  } catch (error) {
    outcome = `error=${codeOf(error)}`;
  }
  redirect(`/${locale}/agent/settings/channels?${outcome}`);
}

/** "Сделать основным" (решение 0340): основной аккаунт вида. */
export async function setPrimaryChannelAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const locale = await getLocale();
  let outcome = 'done=primary';
  try {
    await setPrimaryChannel(staff, { accountId: text(form, 'accountId') });
  } catch (error) {
    outcome = `error=${codeOf(error)}`;
  }
  redirect(`/${locale}/agent/settings/channels?${outcome}`);
}

/** "Подключить чат на сайте" (веха C4, CH-20): аккаунт канала с названием из текстов страницы. */
export async function connectSiteChatAction(): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const locale = await getLocale();
  const c = await getTranslations('agent.settings.channels');
  let outcome = 'done=site';
  try {
    await connectSiteChat(staff, { name: c('site.defaultName') });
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

/** Подключение номера WhatsApp (веха C5): адрес вебхука показывается один раз из состояния формы. */
export async function connectWhatsAppAction(_previous: CreateChannelState, form: FormData): Promise<CreateChannelState> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  try {
    const secrets = { accessToken: optional(form, 'accessToken'), appSecret: optional(form, 'appSecret'), verifyToken: optional(form, 'verifyToken') };
    const created = await connectWhatsApp(staff, {
      name: text(form, 'name'),
      phoneNumberId: text(form, 'phoneNumberId'),
      wabaId: text(form, 'wabaId'),
      displayPhone: text(form, 'displayPhone'),
      ...Object.fromEntries(Object.entries(secrets).filter(([, v]) => v !== undefined)),
    });
    // Без обновления страницы: иначе раздел сразу покажет подключённый номер, и адрес вебхука (виден один раз) пропадёт.
    // Администратор переходит дальше ссылкой "Продолжить", когда перенёс адрес в кабинет Meta.
    return { created: { webhookPath: created.webhookPath } };
  } catch (error) {
    return { error: codeOf(error) };
  }
}

/** "Синхронизировать шаблоны" (веха C5, CH-33). */
export async function syncWhatsAppTemplatesAction(): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const locale = await getLocale();
  let outcome = 'done=templates';
  try {
    await syncWhatsAppTemplatesNow(staff);
  } catch (error) {
    outcome = `error=${isHdhError(error) ? codeOf(error) : 'whatsapp_unavailable'}`;
  }
  redirect(`/${locale}/agent/settings/channels?${outcome}`);
}

/** Цены категорий и предел расходов WhatsApp (веха C5, CH-34). */
export async function saveWhatsAppBillingAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const locale = await getLocale();
  let outcome = 'done=billing';
  try {
    await saveWhatsAppBilling(staff, { limit: text(form, 'limit').trim(), ...Object.fromEntries(WA_CATEGORIES.map((c) => [c, text(form, c).trim() || '0'])) });
  } catch (error) {
    outcome = `error=${codeOf(error)}`;
  }
  redirect(`/${locale}/agent/settings/channels?${outcome}`);
}

/** Подключение АТС (веха C6): адрес вебхука показывается один раз из состояния формы, страница не обновляется. */
export async function connectPbxAction(_previous: CreateChannelState, form: FormData): Promise<CreateChannelState> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  try {
    const apiKey = optional(form, 'apiKey');
    const created = await connectPbx(staff, {
      name: text(form, 'name'),
      domain: text(form, 'domain'),
      allowedIps: text(form, 'allowedIps'),
      originate: form.get('originate') === 'on',
      ...(apiKey ? { apiKey } : {}),
    });
    return { created: { webhookPath: created.webhookPath } };
  } catch (error) {
    return { error: codeOf(error) };
  }
}

/** Адреса событий АТС и звонок из обращения (веха C6). */
export async function savePbxSettingsAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const locale = await getLocale();
  let outcome = 'done=pbx';
  const accountId = optional(form, 'accountId');
  const apiKey = optional(form, 'apiKey');
  try {
    await savePbxSettings(staff, { allowedIps: text(form, 'allowedIps'), originate: form.get('originate') === 'on', ...(accountId ? { accountId } : {}), ...(apiKey ? { apiKey } : {}) });
  } catch (error) {
    outcome = `error=${codeOf(error)}`;
  }
  redirect(`/${locale}/agent/settings/channels?${outcome}${pbxParam(accountId)}#telephony`);
}

/** Запись и расшифровка (веха C7): включение с основанием, срок хранения, узлы записей АТС. */
export async function saveRecordingSettingsAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const locale = await getLocale();
  let outcome = 'done=recording';
  try {
    await saveRecordingSettings(staff, {
      recording: form.get('recording') === 'on',
      transcription: form.get('transcription') === 'on',
      voiceAuto: form.get('voiceAuto') === 'on',
      reason: text(form, 'reason'),
      warningConfigured: form.get('recordingWarning') === 'on',
      keepDays: text(form, 'keepDays').trim(),
      hosts: text(form, 'hosts'),
    });
  } catch (error) {
    // at=recording: итог и ошибка выводятся внутри раздела "Запись и расшифровка", куда ведёт якорь (проверка C7, И5).
    if (isHdhError(error) && error.code === 'reason_required') outcome = 'error=reason_required&at=recording';
    else outcome = `error=${codeOf(error)}&at=recording`;
  }
  redirect(`/${locale}/agent/settings/channels?${outcome}#pbx-recording`);
}

/** Внутренний номер сотрудника (веха C6): пустое поле снимает номер. */
export async function setExtensionAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const locale = await getLocale();
  let outcome = 'done=extension';
  const accountId = optional(form, 'accountId');
  try {
    await setStaffExtension(staff, { userId: text(form, 'userId'), extension: text(form, 'extension').trim(), ...(accountId ? { accountId } : {}) });
  } catch (error) {
    outcome = `error=${codeOf(error)}`;
  }
  redirect(`/${locale}/agent/settings/channels?${outcome}${pbxParam(accountId)}#telephony`);
}

/** Выбранная АТС остаётся открытой после сохранения (решение 0340). Только идентификатор вида uuid. */
function pbxParam(accountId: string | undefined): string {
  return accountId && /^[0-9a-f-]{36}$/.test(accountId) ? `&pbx=${accountId}` : '';
}

/** Вкладка, на которую вернуться после сохранения профиля: профиль правят и в списке каналов, и в чате на сайте. */
const backTab = (form: FormData): string => (text(form, 'back') === 'site' ? 'site' : 'accounts');

/** Профиль канала (план EXT1-3): назначение, очередь новых обращений, ответ AI. */
export async function saveChannelProfileAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const locale = await getLocale();
  let outcome = 'done=profile';
  try {
    // Справка чата сайта (EXT1-4d): поле есть только у чата на сайте; пусто, общая справка.
    const site = form.has('helpSiteId') ? text(form, 'helpSiteId') : '';
    await saveChannelProfile(staff, { accountId: text(form, 'accountId'), purpose: text(form, 'purpose'), queue: text(form, 'queue'), aiEnabled: form.get('aiEnabled') === 'on', helpSiteId: site || null });
  } catch (error) {
    outcome = `error=${codeOf(error)}`;
  }
  redirect(`/${locale}/agent/settings/channels?tab=${backTab(form)}&${outcome}`);
}

/** Адреса сайтов чата на сайте (план EXT1-3): по одному на строку. */
export async function saveWidgetOriginsAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const locale = await getLocale();
  let outcome = 'done=origins';
  try {
    await saveWidgetOrigins(staff, { accountId: text(form, 'accountId'), origins: text(form, 'origins').split(/\r?\n/).slice(0, 50) });
  } catch (error) {
    outcome = `error=${codeOf(error)}`;
  }
  redirect(`/${locale}/agent/settings/channels?tab=site&${outcome}`);
}
