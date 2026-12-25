import type { Metadata, Viewport } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { signOutStaffAction } from '@/app/[locale]/session-actions';
import { canSeeCare } from '@/modules/hdt/api/client-care';
import { knowledgeNavRights } from '@/modules/hdk/api/levels';
import { unreadCount } from '@/modules/hdn/api/notifications';
import { mediaAccess } from '@/modules/hdh/api/recordings';
import { WORKSPACE_API } from '@/ui/agent/workspace-requests';
import { requireStaffActor, type StaffContext } from '@/modules/hdu/api';
import { ErrorTextsProvider } from '@/ui/errors/ErrorScreen';
import { AgentShell } from '@/ui/shell/agent/AgentShell';
import { StaffActivity } from '@/ui/shell/agent/StaffActivity';
import { AppInstall } from '@/ui/shell/agent/AppInstall';
import { APP_COLORS } from '@/ui/brand/app-manifest';
import { NotificationBell } from '@/ui/shell/NotificationBell';
import { UserMenu } from '@/ui/shell/UserMenu';
import { bellLabels } from '../../notifications-view';
import { CallCard } from './calls/CallCardStream';

// Рабочее место ставится на телефон как приложение (план CMP1-2, решение 0351): манифест на языке страницы, значок
// для iPhone и цвет полосы состояния. Экранная клавиатура уменьшает область страницы: поле ответа, прилипшее к низу
// экрана, остаётся над клавиатурой.
export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const t = await getTranslations('common');
  return {
    manifest: `/${locale}/agent/app.webmanifest`,
    appleWebApp: { capable: true, title: t('appName'), statusBarStyle: 'black-translucent' },
    icons: { apple: [{ url: '/brand/app-icons/app-icon-180.png', sizes: '180x180', type: 'image/png' }] },
  };
}

export const viewport: Viewport = { themeColor: APP_COLORS.theme, interactiveWidget: 'resizes-content' };

// Все страницы рабочего места идут в общей оболочке и только для сотрудников (FR-ID-09).
// Раскладка при переходе между страницами не перерисовывается, поэтому каждая страница
// тоже вызывает requireStaffActor: проверка на каждом запросе (ТЗ 9.4, правило 7).
const LINE_ROLES = new Set(['agent_l1', 'agent_l2', 'care', 'admin', 'sales']);

async function callCardLabels() {
  const t = await getTranslations('agent.calls.card');
  const journal = await getTranslations('agent.calls.journal');
  return {
    select: journal('select'),
    wrong: journal('wrong'),
    confirm: journal('confirm'),
    cancel: journal('cancel'),
    close: journal('close'),
    region: t('region'),
    incoming: t('incoming'),
    outgoing: t('outgoing'),
    ended: t('ended'),
    hidden: t('hidden'),
    maybe: t.raw('maybe') as string,
    unconfirmed: t('unconfirmed'),
    openTickets: t('openTickets'),
    open: t('open'),
    openTicket: t.raw('openTicket') as string,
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
  const lines = LINE_ROLES.has(staff.actor.staffRole);
  // Независимые чтения оболочки параллельно (аудит удобства 06.12.2026, П9; решение 0319).
  // Пункт "Пространства базы знаний" (веха K0): уровень "Управляющий" хотя бы в одном пространстве. Пункт "Кандидаты":
  // право на очередь по уровню во "Внутреннем", а не по роли (волна W15, решения 0221 и 0224).
  const [t, e, account, locale, nav, clientCare, unread, bell, callLabels, callMedia] = await Promise.all([
    getTranslations('common.userMenu'),
    getTranslations('common.error'),
    getTranslations('agent.account'),
    getLocale(),
    knowledgeNavRights(staff),
    canSeeCare(staff),
    unreadCount(staff.actor),
    bellLabels(),
    lines ? callCardLabels() : null,
    lines ? callCardMedia(staff) : null,
  ]);
  return (
    <AgentShell
      role={staff.actor.staffRole}
      clientCare={clientCare}
      kbManager={nav.manager}
      kbCandidates={nav.candidates}
      bell={<NotificationBell href="/agent/notifications" initialCount={unread} labels={bell} refresh={WORKSPACE_API.unread} />}
      userMenu={
        <UserMenu
          nameFrom="desktop"
          name={staff.user.name}
          label={t('label')}
          links={[{ href: '/agent/account', label: account('title') }]}
          signOutLabel={t('signOut')}
          signOut={signOutStaffAction}
        />
      }
    >
      {/* Срок бездействия 30 минут: отметку шлют только действия человека (план M9, решение 8). Служебные запросы
          оболочки (активность, непрочитанные, карточка звонка) идут обычными запросами к /api/agent/*, а не действиями
          сервера: не стоят в очереди действий сотрудника (план IMP2, решение 3). */}
      <StaffActivity />
      <AppInstall locale={locale} />
      {/* Карточка звонка (веха C6, CH-46): у сотрудников линий, чей внутренний номер звонит. */}
      {lines && callLabels && <CallCard labels={{ ...callLabels, ...callMedia }} />}
      {/* Экран ошибки рабочего места ведёт сотрудника в рабочее место, а не в кабинет клиента (проверка интерфейса, U6). */}
      <ErrorTextsProvider value={{ title: e('title'), text: e('text'), retry: e('retry'), home: e('agentHome'), homeHref: `/${locale}/agent` }}>{children}</ErrorTextsProvider>
    </AgentShell>
  );
}
