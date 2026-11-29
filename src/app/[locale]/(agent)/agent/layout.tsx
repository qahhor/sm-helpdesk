import { getLocale, getTranslations } from 'next-intl/server';
import { signOutStaffAction, staffActivityAction } from '@/app/[locale]/session-actions';
import { myLevels } from '@/modules/hdk/api/spaces';
import { KB_LEVEL_MAX } from '@/modules/hdk/api/constants';
import { unreadCount } from '@/modules/hdn/api/notifications';
import { requireStaffActor } from '@/modules/hdu/api';
import { ErrorTextsProvider } from '@/ui/errors/ErrorScreen';
import { AgentShell } from '@/ui/shell/agent/AgentShell';
import { StaffActivity } from '@/ui/shell/agent/StaffActivity';
import { NotificationBell } from '@/ui/shell/NotificationBell';
import { UserMenu } from '@/ui/shell/UserMenu';
import { bellLabels } from '../../notifications-view';
import { staffUnreadAction } from './notifications/actions';

// Все страницы рабочего места идут в общей оболочке и только для сотрудников (FR-ID-09).
// Раскладка при переходе между страницами не перерисовывается, поэтому каждая страница
// тоже вызывает requireStaffActor: проверка на каждом запросе (ТЗ 9.4, правило 7).
export default async function AgentLayout({ children }: LayoutProps<'/[locale]/agent'>) {
  const staff = await requireStaffActor();
  const t = await getTranslations('common.userMenu');
  const e = await getTranslations('common.error');
  const locale = await getLocale();
  // Пункт "Пространства базы знаний" (веха K0): уровень "Управляющий" хотя бы в одном пространстве.
  const kbManager = Object.values(await myLevels(staff)).some((level) => level >= KB_LEVEL_MAX);
  return (
    <AgentShell
      role={staff.actor.staffRole}
      kbManager={kbManager}
      bell={<NotificationBell href="/agent/notifications" initialCount={await unreadCount(staff.actor)} labels={await bellLabels()} refresh={staffUnreadAction} />}
      userMenu={
        <UserMenu
          name={staff.user.name}
          label={t('label')}
          links={[{ href: '/agent/account', label: t('sessions') }]}
          signOutLabel={t('signOut')}
          signOut={signOutStaffAction}
        />
      }
    >
      {/* Срок бездействия 30 минут: отметку шлют только действия человека (план M9, решение 8). */}
      <StaffActivity touch={staffActivityAction} />
      {/* Экран ошибки рабочего места ведёт сотрудника в рабочее место, а не в кабинет клиента (проверка интерфейса, U6). */}
      <ErrorTextsProvider value={{ title: e('title'), text: e('text'), retry: e('retry'), home: e('agentHome'), homeHref: `/${locale}/agent` }}>{children}</ErrorTextsProvider>
    </AgentShell>
  );
}
