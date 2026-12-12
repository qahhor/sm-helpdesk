'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { isHdnError, readPrefs, saveIdeaMailPref, savePrefs } from '@/modules/hdn/api/notifications';
import { forgetOwnVoiceTranscripts } from '@/modules/hdh/api/recordings';
import { startWhatsAppLink, unlinkOwnWhatsAppEverywhere } from '@/modules/hdh/api/whatsapp-link';
import { removeOwnPhone } from '@/modules/hdu/api/phones';
import {
  isHduError,
  nextRequest,
  requestEmailConfirmation,
  requireClientActor,
  revokeMySessionOfRequest,
  revokeOtherSessionsOfRequest,
  safeReturnPath,
  signOut,
  unlinkTelegram,
} from '@/modules/hdu/api';

/** Раздел "Email для входа": письмо со ссылкой подтверждения адреса (FR-ID-07). */
export async function requestEmailConfirmationAction(formData: FormData): Promise<void> {
  const locale = await getLocale();
  const client = await requireClientActor();
  const result = await requestEmailConfirmation(client, { email: formData.get('email'), locale });
  redirect(`/${locale}/settings?email=${result.ok ? 'sent' : result.code}`);
}

/** Завершение сессии на другом устройстве. Завершение текущей сессии это выход. */
export async function revokeSessionAction(formData: FormData): Promise<void> {
  const locale = await getLocale();
  let signedOut = false;
  try {
    ({ signedOut } = await revokeMySessionOfRequest(formData.get('sessionId')));
  } catch (error) {
    if (!isHduError(error)) throw error;
    redirect(`/${locale}/settings?session=${error.code === 'stale_session' ? 'stale' : 'not_found'}`);
  }
  if (signedOut) {
    await signOut(await nextRequest());
    redirect(`/${locale}/login`);
  }
  redirect(`/${locale}/settings?session=revoked`);
}

/** Завершить все другие сессии: текущая остаётся. Вход старше 15 минут: страница просит войти заново. */
export async function revokeOtherSessionsAction(): Promise<void> {
  const locale = await getLocale();
  await requireClientActor();
  try {
    await revokeOtherSessionsOfRequest();
  } catch (error) {
    if (!isHduError(error) || error.code !== 'stale_session') throw error;
    redirect(`/${locale}/settings?session=stale`);
  }
  redirect(`/${locale}/settings?session=others`);
}

/**
 * "Войти заново" (ASVS 7.5, решение 0067): выход из этой сессии и страница входа с возвратом в профиль.
 * Новая сессия даёт недавний вход для смены адреса и завершения сессий.
 */
export async function reauthAction(formData: FormData): Promise<void> {
  const locale = await getLocale();
  const next = safeReturnPath(formData.get('next'), `/${locale}/settings`);
  await signOut(await nextRequest());
  redirect(`/${locale}/login?reauth=1&next=${encodeURIComponent(next)}`);
}

/** "Удалить номер" в профиле (веха C1, CH-16). */
export async function removePhoneAction(): Promise<void> {
  const client = await requireClientActor();
  await removeOwnPhone(client);
  redirect(`/${await getLocale()}/settings?telegram=phone_removed`);
}

/** Отвязка Telegram кнопкой в профиле. Бот подтверждает отвязку в диалоге. */
export async function unlinkTelegramAction(): Promise<void> {
  const client = await requireClientActor();
  await unlinkTelegram(client);
  // Расшифровки его голосовых сообщений из Telegram удаляются вместе с привязкой (веха C7, решение 0273).
  await forgetOwnVoiceTranscripts(client, 'telegram');
  redirect(`/${await getLocale()}/settings?telegram=unlinked`);
}

/**
 * Каналы уведомлений (FR-NT-04, FR-NT-14; решение 3 вехи M4b). Почту о своих обращениях сервер выключает,
 * только если Telegram привязан и включён: иначе форма показывает, что нужно сделать.
 */
export async function saveClientPrefsAction(formData: FormData): Promise<void> {
  const locale = await getLocale();
  const client = await requireClientActor();
  const on = (name: string) => formData.get(name) === 'on';
  try {
    // Согласие на WhatsApp (веха C5) меняется своей формой: эта форма его сохраняет как было.
    const current = await readPrefs(client.actor);
    const whatsapp = 'own' in current ? current.own.whatsapp : false;
    await savePrefs(client.actor, {
      own: { email: on('ownEmail'), telegram: on('ownTelegram'), whatsapp, app: on('ownApp') },
      watched: { email: on('watchedEmail'), telegram: on('watchedTelegram'), whatsapp: false, app: on('watchedApp') },
    });
  } catch (error) {
    if (!isHdnError(error)) throw error;
    redirect(`/${locale}/settings?prefs=need_telegram`);
  }
  redirect(`/${locale}/settings?prefs=saved`);
}

/** Письма об идеях (план M7, задача 8, FR-NT-04): отключаются всегда, колокольчик остаётся. */
export async function saveClientIdeaPrefAction(formData: FormData): Promise<void> {
  const client = await requireClientActor();
  await saveIdeaMailPref(client.actor, { email: formData.get('ideasEmail') === 'on' });
  redirect(`/${await getLocale()}/settings?prefs=ideas`);
}

/** "Привязать WhatsApp" (веха C5, CH-16): новый код и переход по ссылке wa.me с готовым текстом. */
export async function startWhatsAppLinkAction(): Promise<void> {
  const locale = await getLocale();
  const client = await requireClientActor();
  const result = await startWhatsAppLink(client);
  if ('error' in result) redirect(`/${locale}/settings?whatsapp=${result.error}#whatsapp`);
  redirect(result.url);
}

/** Отвязать свой WhatsApp (CH-16): одним нажатием, запись в журнале аудита. */
export async function unlinkWhatsAppAction(): Promise<void> {
  const locale = await getLocale();
  const client = await requireClientActor();
  if (await unlinkOwnWhatsAppEverywhere(client)) {
    const current = await readPrefs(client.actor);
    if ('own' in current && current.own.whatsapp) await savePrefs(client.actor, { own: { ...current.own, whatsapp: false }, watched: { ...current.watched, whatsapp: false } });
  }
  redirect(`/${locale}/settings?whatsapp=unlinked#whatsapp`);
}

/** Согласие на уведомления в WhatsApp (CH-35): остальные каналы как были, изменение в журнале аудита. */
export async function saveWhatsAppConsentAction(formData: FormData): Promise<void> {
  const locale = await getLocale();
  const client = await requireClientActor();
  const current = await readPrefs(client.actor);
  if ('own' in current) await savePrefs(client.actor, { own: { ...current.own, whatsapp: formData.get('consent') === 'on' }, watched: { ...current.watched, whatsapp: false } });
  redirect(`/${locale}/settings?whatsapp=consent#whatsapp`);
}
