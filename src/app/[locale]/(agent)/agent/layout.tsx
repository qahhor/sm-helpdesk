import { getLocale, getTranslations } from 'next-intl/server';
import { signOutStaffAction, staffActivityAction } from '@/app/[locale]/session-actions';
import { knowledgeNavRights } from '@/modules/hdk/api/levels';
import { unreadCount } from '@/modules/hdn/api/notifications';
import { mediaAccess } from '@/modules/hdh/api/recordings';
import { requireStaffActor, type StaffContext } from '@/modules/hdu/api';
import { ErrorTextsProvider } from '@/ui/errors/ErrorScreen';
import { AgentShell } from '@/ui/shell/agent/AgentShell';
import { StaffActivity } from '@/ui/shell/agent/StaffActivity';
import { NotificationBell } from '@/ui/shell/NotificationBell';
import { UserMenu } from '@/ui/shell/UserMenu';
import { bellLabels } from '../../notifications-view';
import { CallCard } from './calls/CallCard';
import { staffUnreadAction } from './notifications/actions';

// Все страницы рабочего места идут в общей оболочке и только для сотрудников (FR-ID-09).
// Раскладка при переходе между страницами не перерисовывается, поэтому каждая страница
// тоже вызывает requireStaffActor: проверка на каждом запросе (ТЗ 9.4, правило 7).
const LINE_ROLES = new Set(['agent_l1', 'agent_l2', 'care', 'admin']);

async function callCardLabels() {
  const t = await getTranslations('agent.calls.card');
  return {
    region: t('region'),
    incoming: t('incoming'),
    outgoing: t('outgoing'),
    ended: t('ended'),
    hidden: t('hidden'),
    maybe: t.raw('maybe') as string,
    unconfirmed: t('unconfirmed'),
    openTickets: t('openTickets'),
    open: t('open'),
    linkHere: t.raw('linkHere') as string,
    linkHereShort: t('linkHereShort'),
    ofTicket: t.raw('ofTicket') as string,
    newTicket: t('newTicket'),
    notClient: t('notClient'),
    summary: t('summary'),
    summaryFor: t('summaryFor'),
    afterTalk: t('afterTalk'),
    ticketNumber: t('ticketNumber'),
    ticketHint: t('ticketHint'),
    save: t('save'),
    collapse: t('collapse'),
    expand: t('expand'),
  };
}

/** Ссылка "Запись и расшифровка" в карточке звонка (веха C7): только при включённой записи или расшифровке. */
async function callCardMedia(staff: StaffContext): Promise<{ media?: string }> {
  const access = await mediaAccess(staff);
  return access.recording || access.transcription ? { media: (await getTranslations('agent.calls.card'))('media') } : {};
}

export default async function AgentLayout({ children }: LayoutProps<'/[locale]/agent'>) {
  const staff = await requireStaffActor();
  const t = await getTranslations('common.userMenu');
  const e = await getTranslations('common.error');
  const locale = await getLocale();
  // Пункт "Пространства базы знаний" (веха K0): уровень "Управляющий" хотя бы в одном пространстве. Пункт "Кандидаты":
  // право на очередь по уровню во "Внутреннем", а не по роли (волна W15, решения 0221 и 0224).
  const nav = await knowledgeNavRights(staff);
  return (
    <AgentShell
      role={staff.actor.staffRole}
      kbManager={nav.manager}
      kbCandidates={nav.candidates}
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
      <StaffActivity touch={staffActivityAction} passwordAccessUntil={staff.passwordAccessUntil} />
      {/* Карточка звонка (веха C6, CH-46): у сотрудников линий, чей внутренний номер звонит. */}
      {LINE_ROLES.has(staff.actor.staffRole) && <CallCard labels={{ ...(await callCardLabels()), ...(await callCardMedia(staff)) }} />}
      {/* Экран ошибки рабочего места ведёт сотрудника в рабочее место, а не в кабинет клиента (проверка интерфейса, U6). */}
      <ErrorTextsProvider value={{ title: e('title'), text: e('text'), retry: e('retry'), home: e('agentHome'), homeHref: `/${locale}/agent` }}>{children}</ErrorTextsProvider>
    </AgentShell>
  );
}
