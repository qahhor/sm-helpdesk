import 'server-only';
import { getTranslations } from 'next-intl/server';
import type { Dates } from '@/i18n/dates';
import type { SessionView } from '@/modules/hdu/api';
import type { SessionItem, SessionsListLabels } from '@/ui/components/SessionsList';

/**
 * Сессии для общего компонента списка: подписи устройства и даты по правилам языка. d: даты зоны страницы: в
 * кабинете по поясу клиента (решение 0313), на рабочем месте по Ташкенту.
 */
export async function sessionItems(sessions: { items: SessionView[]; hidden: number }, d: Dates): Promise<{ items: SessionItem[]; labels: SessionsListLabels }> {
  const t = await getTranslations('common.sessions');
  return {
    items: sessions.items.map((s) => ({
      sessionId: s.sessionId,
      device: t('device', { browser: t(`browsers.${s.browser}`), os: t(`os.${s.os}`) }),
      ip: s.ip,
      createdOn: d.dateTime(s.createdOn),
      lastSeenOn: d.dateTime(s.lastSeenOn),
      isCurrent: s.isCurrent,
    })),
    labels: {
      current: t('current'),
      ip: t('ip'),
      unknownIp: t('unknownIp'),
      signedIn: t('signedIn'),
      lastSeen: t('lastSeen'),
      revoke: t('revoke'),
      revokeOthers: t('revokeOthers'),
      hiddenNote: sessions.hidden > 0 ? t('hiddenNote', { count: sessions.hidden }) : null,
    },
  };
}
