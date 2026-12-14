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
    items: sessions.items.map((s) => {
      const device = t('device', { browser: t(`browsers.${s.browser}`), os: t(`os.${s.os}`) });
      return {
        sessionId: s.sessionId,
        device,
        isMobile: s.os === 'android' || s.os === 'ios',
        // Целые фразы с параметрами: порядок слов задаёт перевод (план HDU1, часть В).
        ipLine: t('ipLine', { ip: s.ip ?? t('unknownIp') }),
        timeLine: t('timeLine', { signedIn: d.dateTime(s.createdOn), lastSeen: d.dateTime(s.lastSeenOn) }),
        revokeLabel: s.isCurrent ? t('signOutLabel', { device }) : t('revokeLabel', { device }),
        isCurrent: s.isCurrent,
      };
    }),
    labels: {
      current: t('current'),
      revoke: t('revoke'),
      signOut: t('signOut'),
      revokeOthers: t('revokeOthers'),
      confirmOthers: { title: t('confirmOthers.title'), text: t('confirmOthers.text'), confirm: t('confirmOthers.confirm'), cancel: t('confirmOthers.cancel'), close: t('confirmOthers.close') },
      hiddenNote: sessions.hidden > 0 ? t('hiddenNote', { count: sessions.hidden }) : null,
    },
  };
}
