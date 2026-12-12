import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { storedClientTimeZone } from '@/i18n/dates';
import { signOutAction } from '@/app/[locale]/session-actions';
import { getPolicyVersion } from '@/modules/hdc/api';
import { shownSupportAddress } from '@/modules/hdn/api/mail-settings';
import { unreadCount } from '@/modules/hdn/api/notifications';
import { whatsappSupportNumber } from '@/modules/hdh/api/whatsapp-link';
import { clientChatEnabled, listMyOrganizations, needsPolicyNotice, policyNoticePath, requireClientActor, telegramEnabled } from '@/modules/hdu/api';
import { ChatLink } from '@/ui/shell/client/ChatLink';
import { ClientShell } from '@/ui/shell/client/ClientShell';
import { clientMenuLinks } from '@/ui/shell/client/nav-config';
import { OrgSwitcher } from '@/ui/shell/client/OrgSwitcher';
import { NotificationBell } from '@/ui/shell/NotificationBell';
import { TimeZoneCookie } from '@/ui/shell/TimeZoneCookie';
import { UserMenu } from '@/ui/shell/UserMenu';
import { bellLabels } from '../notifications-view';
import { clientUnreadAction } from './notifications/actions';
import { switchOrganizationAction } from './actions';
import { AnnouncementBanners } from './announcements-view';

// Все страницы кабинета клиента идут в общей оболочке и только для участника организации (FR-ID-05).
// Раскладка при переходе между страницами не перерисовывается, поэтому каждая страница
// тоже вызывает requireClientActor: проверка на каждом запросе (ТЗ 9.4, правило 7).
export default async function PortalLayout({ children }: LayoutProps<'/[locale]'>) {
  const client = await requireClientActor();
  // Вышла новая редакция политики обработки данных: сначала короткий шаг о ней (решение 0017).
  // Адрес страницы сохраняется: после шага человек попадает туда, куда шёл.
  const policyVersion = await getPolicyVersion();
  if (needsPolicyNotice(client.user, policyVersion)) redirect(await policyNoticePath());
  // Независимые чтения оболочки параллельно (аудит удобства 06.12.2026, П9; решение 0319): раньше они шли друг за
  // другом прямо в разметке.
  const [t, orgs, whatsapp, support, chatEnabled, unread, bell, storedTimeZone] = await Promise.all([
    getTranslations(),
    client.orgCount > 1 ? listMyOrganizations(client.user.id) : [],
    telegramEnabled() ? null : whatsappSupportNumber(),
    shownSupportAddress(),
    clientChatEnabled(client.actor),
    unreadCount(client.actor),
    bellLabels(),
    storedClientTimeZone(),
  ]);
  // Меню под аватаром (план U1, решение 4; решение 0302): имя и организация, профиль, каналы связи, организация
  // администратору клиента (FR-ID-08), выход. Справка теперь пункт основного меню, чат значком в шапке.
  const menuLinks = clientMenuLinks({
    orgAdmin: client.actor.orgRole === 'client_admin',
    channels: telegramEnabled() || whatsapp !== null,
  });
  const menuLabels = { profile: t('client.nav.profile'), channels: t('client.menu.channels'), organization: t('common.userMenu.organization') };
  return (
    <ClientShell
      support={support}
      policy={policyVersion !== null}
      // Чат с поддержкой (веха C3; решение 0292): значок только организации, которой чат включён (решение 0304).
      chat={<ChatLink label={t('client.chat.title')} enabled={chatEnabled} />}
      bell={<NotificationBell href="/notifications" initialCount={unread} labels={bell} refresh={clientUnreadAction} />}
      org={
        <OrgSwitcher
          current={{ id: client.org.id, name: client.org.name }}
          orgs={orgs.map((org) => ({ id: org.orgId, name: org.name }))}
          label={t('client.org.switch')}
          switchAction={switchOrganizationAction}
        />
      }
      userMenu={
        <UserMenu
          name={client.user.name}
          detail={client.org.name}
          label={t('common.userMenu.label')}
          links={menuLinks.map(({ key, href }) => ({ href, label: menuLabels[key] }))}
          signOutLabel={t('common.userMenu.signOut')}
          signOut={signOutAction}
          nameFrom="desktop"
        />
      }
    >
      {/* Пояс устройства в куку hub_tz: даты кабинета по нему (веха CA, FR-I18N-08; решение 0313). */}
      <TimeZoneCookie stored={storedTimeZone} />
      {/* Объявления для всех и для сервера клиента (FR-ANN-02): над каждой страницей кабинета. */}
      <AnnouncementBanners client={client} only="general" />
      {children}
    </ClientShell>
  );
}
